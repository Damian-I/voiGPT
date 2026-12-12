// The Commands module: prefix + slash dispatch, permissions, simple text responses and the panel schema.
// The commands themselves live one-per-file in src/commands/.
import { Events, PermissionFlagsBits, Routes } from 'discord.js';
import { getModuleConfig, setModuleConfig } from '../config.js';
import twitchLive from './twitchLive.js';
import variablesModule from './variables.js';
import { serverVars } from '../variables.js';
import { builtins } from '../commands/index.js';
import { loadMutes, expireMutes } from '../commands/muteStore.js';
import { num, parseAliases, slashName, reply } from '../commands/util.js';

let ctx = null;
let client = null;
let timer = null;
let syncTimer = null;
let lastRun = new Map();   // guildId:userId -> timestamp, for the per-user cooldown
let status = { running: false, error: null, commands: [] };
let slashStatus = { count: 0, guilds: 0, error: null };

const TICK_MS = 5000;

/* ------------------------------- permissions ------------------------------ */

const matchesTarget = (member, r) =>
  r?.targetType === 'user' ? String(r.userId) === member.id : !!r?.roleId && member.roles.cache.has(r.roleId);
const listOf = v => (Array.isArray(v) ? v : []);

function isAdmin(member, c) {
  if (member.permissions.has(PermissionFlagsBits.Administrator) || member.permissions.has(PermissionFlagsBits.ManageGuild)) return true;
  return listOf(c.admins).some(r => matchesTarget(member, r));
}
const isManager = (member, c) => isAdmin(member, c) || listOf(c.managers).some(r => matchesTarget(member, r));

// Admin-only and manager commands are never offered in / (Discord can't hide by role, so they simply aren't registered).
const hiddenFromSlash = e => e.adminOnly || e.manager;

function canUse(member, c, e) {
  if (isAdmin(member, c)) return true;
  if (e.manager) return isManager(member, c);
  if (e.adminOnly) return false;
  const own = listOf(e.targets);
  const rules = own.length ? own : listOf(c.allowed);
  return !rules.length || rules.some(r => matchesTarget(member, r));
}

/* ---------------------------- the command list ---------------------------- */

// Built-in commands (src/commands/*) and simple responses (config.responses) as one list of entries.
// Built-in settings are keyed by the file's name, so renaming a command never loses its settings.
function entries(c) {
  const out = [];
  const saved = listOf(c?.commands);
  for (const cmd of builtins) {
    const row = saved.find(x => String(x?.base || x?.name || '').toLowerCase() === cmd.name) || {};
    const d = { name: cmd.name, aliases: '', enabled: true, adminOnly: !!cmd.adminOnly, targets: [], description: cmd.description, ...row };
    out.push({
      kind: 'builtin', id: cmd.name, cmd, name: String(d.name ?? ''), aliases: parseAliases(d.aliases),
      enabled: d.enabled !== false, adminOnly: !!d.adminOnly, manager: !!cmd.manager,
      targets: listOf(d.targets), description: String(d.description || cmd.description || ''),
    });
  }
  for (const [i, row] of listOf(c?.responses).entries()) {
    out.push({
      kind: 'response', id: 'r:' + i, row, name: String(row?.name ?? ''), aliases: parseAliases(row?.aliases),
      enabled: row?.enabled !== false, adminOnly: !!row?.adminOnly, manager: false,
      targets: listOf(row?.targets), description: String(row?.description || 'Custom response'),
    });
  }
  for (const e of out) { e.main = slashName(e.name); e.alts = e.aliases.map(slashName).filter(Boolean); }
  return out;
}

// The configured name is the main trigger; aliases are extras. Main names beat aliases if two commands clash.
function resolve(c, typed) {
  const word = slashName(typed);
  if (!word) return null;
  let alias = null;
  for (const e of entries(c)) {
    if (e.main === word) return e;
    if (!alias && e.alts.includes(word)) alias = e;
  }
  return alias;
}

const prefix = () => String(ctx?.config.prefix || '?').trim() || '?';
const nameOf = id => entries(ctx?.config || {}).find(e => e.id === id)?.name || id;

function listFor(member, { slash = false } = {}) {
  const c = ctx.config;
  return entries(c)
    .filter(e => e.enabled && canUse(member, c, e) && !(slash && hiddenFromSlash(e)))
    .map(e => ({
      label: (slash ? '/' : prefix()) + e.name, description: e.description, usage: e.kind === 'builtin' ? e.cmd.usage || '' : '',
      restricted: hiddenFromSlash(e),
    }));
}

function twitchChannel() {
  const tl = getModuleConfig(twitchLive);
  const ch = String(tl.channels?.[0]?.name || tl.channel || '').trim();
  if (ch) return ch.replace(/^https?:\/\/(?:www\.)?twitch\.tv\//i, '').replace(/^\//, '');
  return String(ctx.config.twitchChannel || '').trim();
}

/* ------------------------- simple text responses -------------------------- */

const responseRows = () => (ctx.config.responses = listOf(ctx.config.responses));
const persist = () => { setModuleConfig('commands', ctx.config, ctx.guildId); scheduleSlashSync(); };
const nameTaken = n => entries(ctx.config).some(e => e.main === n || e.alts.includes(n));

function validName(raw) {
  const n = slashName(raw);
  if (!n || n !== String(raw).toLowerCase()) return 'Names can only use a–z, 0–9, - and _ (up to 32 characters).';
  if (nameTaken(n)) return 'That name is already used by another command or alias.';
  return null;
}
const checkText = text => {
  const t = String(text || '').trim();
  return !t ? 'The response can’t be empty.' : t.length > 2000 ? 'Responses can be at most 2000 characters.' : null;
};
const findRow = raw => responseRows().find(r => slashName(r?.name) === slashName(raw));

// Used by ?cmd; each returns an error message, or null on success.
const responses = {
  names: () => responseRows().map(r => slashName(r?.name)).filter(Boolean),
  add(raw, text) {
    const err = validName(raw) || checkText(text);
    if (err) return err;
    responseRows().push({ name: slashName(raw), aliases: '', description: '', enabled: true, adminOnly: false, response: String(text).trim(), targets: [] });
    persist(); return null;
  },
  edit(raw, text) {
    const row = findRow(raw);
    if (!row) return `There’s no simple response called \`${slashName(raw)}\`.`;
    const err = checkText(text);
    if (err) return err;
    row.response = String(text).trim();
    persist(); return null;
  },
  remove(raw) {
    const rows = responseRows(), i = rows.findIndex(r => slashName(r?.name) === slashName(raw));
    if (i < 0) return `There’s no simple response called \`${slashName(raw)}\`.`;
    rows.splice(i, 1);
    persist(); return null;
  },
};

async function respond(e, msg, args) {
  const text = String(e.row.response || '').trim();
  if (!text) return;
  const custom = serverVars(ctx.guildId);   // this server's variables
  if (!custom.twitch) custom.twitch = twitchChannel();   // {twitch} falls back to the Twitch Live Indicator's first channel
  if (/\{twitch\}/.test(text) && !custom.twitch) return reply(msg, 'No Twitch channel is configured yet. Add a variable called twitch on the Variables page.');
  const vars = {
    ...custom,
    user: `<@${msg.author.id}>`, username: msg.author.username, displayname: msg.member?.displayName ?? msg.author.username,
    server: msg.guild.name, channel: msg.channel ? `<#${msg.channel.id}>` : '', args: String(args || '').trim(),
  };
  const out = text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)).slice(0, 2000);
  await reply(msg, out);
}

const execute = (e, msg, args) => (e.kind === 'builtin' ? e.cmd.run(msg, args, env) : respond(e, msg, args));

// What every command file receives as its third argument.
const env = {
  get client() { return client; },
  get config() { return ctx?.config ?? {}; },
  log: (...a) => ctx?.log(...a),
  prefix,
  isAdmin: member => isAdmin(member, env.config),
  isManager: member => isManager(member, env.config),
  usage(msg, id) {
    const cmd = builtins.find(b => b.name === id);
    return reply(msg, 'Usage: ' + prefix() + nameOf(id) + (cmd?.usage ? ' ' + cmd.usage : ''));
  },
  listFor,
  responses,
};

/* ----------------------------- slash commands ----------------------------- */

function slashDefinitions(c) {
  const defs = [], seen = new Set();
  for (const e of entries(c)) {
    if (!e.enabled || hiddenFromSlash(e)) continue;
    for (const name of [e.main, ...e.alts]) {
      if (!name || seen.has(name)) continue;
      seen.add(name);
      defs.push({
        name,
        description: e.description.trim().slice(0, 100) || 'Command',
        options: (e.kind === 'builtin' ? e.cmd.slash || [] : []).map(o => ({ ...o })),
      });
    }
  }
  return defs.slice(0, 100);
}

async function registerSlash() {
  const defs = slashDefinitions(ctx.config);
  const all = [...client.guilds.cache.values()];
  if (!all.length) return (slashStatus = { count: defs.length, guilds: 0, error: 'Not in any servers yet' });
  const appId = client.application?.id || client.user?.id;
  if (!appId) return (slashStatus = { count: defs.length, guilds: 0, error: 'Bot is not connected yet' });
  let guilds = 0, error = null;
  for (const g of all) {
    try {
      // PUT replaces the server's whole list, which also clears any admin-only commands registered by older versions.
      await client.rest.put(Routes.applicationGuildCommands(appId, g.id), { body: defs });
      guilds++;
    } catch (e) {
      error = /missing access|401|403|unknown application|invalid application/i.test(e.message)
        ? 'Re-invite the bot with the applications.commands scope (use the invite link on this page)' : e.message;
      ctx.log('commands: slash registration failed in', g.name + ':', e.message);
      break;
    }
  }
  return (slashStatus = { count: defs.length, guilds, error });
}

// Responses can change from Discord (?cmd) at any time; re-register shortly after, once.
function scheduleSlashSync() {
  if (!ctx?.config.slashCommands) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    if (!ctx) return;
    registerSlash().then(() => { if (ctx) status = { ...status, slash: { ...slashStatus } }; })
      .catch(e => ctx?.log('commands: slash registration error:', e.message));
  }, 2000);
}

function interactionArgs(e, i) {
  return (e.kind === 'builtin' ? e.cmd.slash || [] : []).map(o => {
    try {
      if (o.type === 6) { const u = i.options.getUser(o.name); return u ? `<@${u.id}>` : ''; }
      const v = i.options.get(o.name)?.value;
      return v == null ? '' : String(v);
    } catch { return ''; }
  }).filter(Boolean).join(' ');
}

const say = (i, content) => i.reply({ content, ephemeral: true }).catch(() => {});

async function onInteraction(i) {
  if (!ctx || !i.isChatInputCommand()) return;
  // Stale commands can linger if someone turns / off; answer instead of "interaction failed".
  if (!ctx.config.slashCommands) return say(i, 'Slash commands are turned off for this bot.');
  const e = resolve(ctx.config, i.commandName);
  if (!e) return;
  if (!e.enabled) return say(i, 'That command is disabled.');
  if (hiddenFromSlash(e)) return say(i, `That command is only available with the prefix (${prefix()}${e.name}).`);
  if (!i.guild || !i.member) return say(i, 'Use this in a server.');
  // Resolve a full GuildMember so role/user access checks work even when Discord sends a raw member.
  const member = (await i.guild.members.fetch(i.user.id).catch(() => null)) || i.member;
  if (!canUse(member, ctx.config, e)) return say(i, 'You don’t have permission to use that command.');
  try {
    await i.deferReply({ allowedMentions: { parse: [] } });
    let first = true;
    const shim = {
      guild: i.guild, channel: i.channel, member, author: i.user, slash: true,
      mentions: { members: new Map(), users: new Map() },
      reply: async p => { if (first) { first = false; return i.editReply(p); } return i.followUp(p); },
    };
    await execute(e, shim, interactionArgs(e, i));
  } catch (err) {
    ctx.log('commands slash error:', e.id, err.message);
    const p = { content: 'That command failed: ' + err.message.slice(0, 500) };
    if (i.deferred || i.replied) await i.followUp(p).catch(() => {});
    else await i.reply(p).catch(() => {});
  }
}

async function onGuildCreate(g) {
  if (!ctx?.config.slashCommands) return;
  const appId = client.application?.id || client.user?.id;
  if (!appId) return;
  try { await client.rest.put(Routes.applicationGuildCommands(appId, g.id), { body: slashDefinitions(ctx.config) }); }
  catch (e) { ctx.log('commands: slash registration failed in', g.name + ':', e.message); }
}

/* ------------------------------ prefix commands --------------------------- */

async function onMessage(msg) {
  if (!ctx || !msg.guild || !msg.member || msg.author.id === client.user.id) return;
  const c = ctx.config;
  if (c.ignoreBots && msg.author.bot) return;
  const p = prefix();
  if (!msg.content.startsWith(p)) return;
  const m = /^(\S+)\s*([\s\S]*)$/.exec(msg.content.slice(p.length).trim());   // keep line breaks in the arguments
  if (!m) return;
  const e = resolve(c, m[1]);
  if (!e || !e.enabled) return;
  if (!canUse(msg.member, c, e)) return reply(msg, 'You don’t have permission to use that command.');

  const cooldown = num(c.cooldownSeconds, 2, 0, 300) * 1000;
  const ck = `${msg.guild.id}:${msg.author.id}`;
  if (cooldown && Date.now() - (lastRun.get(ck) || 0) < cooldown) return;
  lastRun.set(ck, Date.now());

  try { await execute(e, msg, m[2]); }
  catch (err) { await reply(msg, 'That command failed: ' + err.message); ctx.log('commands error:', e.id, err.message); }
}

/* --------------------------------- module --------------------------------- */

const commandInfo = () => builtins.map(b => ({
  name: b.name, description: b.description || '', usage: b.usage || '', adminOnly: !!b.adminOnly, manager: !!b.manager,
}));

const TARGET_FIELDS = [
  { key: 'targetType', label: 'Type', type: 'select', options: ['role', 'user'], default: 'role' },
  { key: 'roleId', label: 'Role', type: 'role' },
  { key: 'userId', label: 'User (search by name or paste an ID)', type: 'user' },
];

const RESPONSE_VARS = [
  { key: 'user', label: 'User', sample: '@Someone' },
  { key: 'username', label: 'Username', sample: 'Someone' },
  { key: 'displayname', label: 'Display name', sample: 'Someone' },
  { key: 'server', label: 'Server', sample: '$server' },
  { key: 'channel', label: 'Channel', sample: '#general' },
  { key: 'twitch', label: 'Twitch channel', sample: 'yourchannel' },
  { key: 'args', label: 'Text after command', sample: 'whatever they typed' },
];

export default {
  id: 'commands',
  name: 'Commands',
  description: 'Prefix and slash (/) commands with configurable names, aliases and access, plus simple text responses. Use the Commands page from the panel header to edit them.',
  schema: [
    { key: 'prefix', label: 'Command prefix (e.g. ?, !, . or ./)', type: 'text', default: '?', placeholder: '?', help: 'Saved here and used immediately by the bot. Up to 5 characters, no spaces.' },
    { key: 'cooldownSeconds', label: 'Cooldown per person (seconds, 0 = off)', type: 'number', default: 2 },
    { key: 'ignoreBots', label: 'Ignore bots (recommended)', type: 'boolean', default: true },

    { key: 'hSlash', label: 'Slash commands (/)', type: 'heading' },
    { key: 'slashCommands', label: 'Enable slash commands (/)', type: 'boolean', default: true,
      help: 'Typing / in Discord shows every enabled command that is not admin-only. Admin-only commands are never registered as / commands; use them with the prefix. Once, re-invite the bot with the applications.commands scope using the invite link on this page.' },

    { key: 'hAccess', label: 'Access', type: 'heading' },
    { key: 'admins', label: 'Admins', type: 'list', default: [], addLabel: '+ Add admin', help: 'Roles or people who can use every command. People with Administrator or Manage Server are always admins.', fields: TARGET_FIELDS },
    { key: 'managers', label: 'Response managers', type: 'list', default: [], addLabel: '+ Add manager', help: 'Besides admins, who can create, edit and remove simple responses from Discord with the cmd command.', fields: TARGET_FIELDS },
    { key: 'allowed', label: 'Default allowed roles and people', type: 'list', default: [], addLabel: '+ Add someone',
      help: 'Who can use any command that has no list of its own. Blank means everyone. Admins always can.', fields: TARGET_FIELDS },

    { key: 'commands', label: 'Commands', type: 'list', default: [], addLabel: '+ Add command', help: 'Rename a command, add aliases, choose who can use it, and edit its help text.',
      fields: [
        { key: 'base', label: 'Original name', type: 'text' },
        { key: 'name', label: 'Command name', type: 'text', placeholder: 'avatar' },
        { key: 'aliases', label: 'Aliases (comma separated)', type: 'text', placeholder: 'av, pic' },
        { key: 'enabled', label: 'Enabled', type: 'boolean', default: true },
        { key: 'adminOnly', label: 'Admins only', type: 'boolean', default: false },
        { key: 'targets', label: 'Who can use (roles/users)', type: 'list', default: [], addLabel: '+ Add role/user', fields: TARGET_FIELDS },
        { key: 'description', label: 'Help text', type: 'text' },
      ] },
    { key: 'responses', label: 'Simple responses', type: 'list', addLabel: '+ Add response',
      help: 'A command that just sends a message. Edit them here or from Discord with the cmd command.',
      default: [{ name: 'live', aliases: '', description: 'Link the Twitch channel', enabled: true, adminOnly: false, response: '📺 Watch **{twitch}** live on Twitch: https://twitch.tv/{twitch}', targets: [] }],
      fields: [
        { key: 'name', label: 'Command name', type: 'text', placeholder: 'rules' },
        { key: 'aliases', label: 'Aliases (comma separated)', type: 'text' },
        { key: 'description', label: 'Help text (shown in ?help and the / menu)', type: 'text', placeholder: 'Show the server rules' },
        { key: 'enabled', label: 'Enabled', type: 'boolean', default: true },
        { key: 'adminOnly', label: 'Admins only', type: 'boolean', default: false },
        { key: 'response', label: 'Response', type: 'markdown', variables: RESPONSE_VARS, channels: true, placeholder: 'What the bot replies with' },
        { key: 'targets', label: 'Who can use (roles/users)', type: 'list', default: [], addLabel: '+ Add role/user', fields: TARGET_FIELDS },
      ] },

    { key: 'hMod', label: 'Moderation', type: 'heading' },
    { key: 'muteMode', label: 'Mute method', type: 'select', options: ['timeout', 'role'], default: 'timeout',
      help: 'timeout = Discord’s built-in timeout (max 28 days). role = assign a mute role you create with Send Messages disabled.' },
    { key: 'muteRole', label: 'Mute role (only used in role mode)', type: 'role' },
    { key: 'defaultMuteMinutes', label: 'Default mute length (minutes)', type: 'number', default: 10 },
    { key: 'maxMuteMinutes', label: 'Longest allowed mute (minutes)', type: 'number', default: 40320 },
    { key: 'banDeleteSeconds', label: 'Delete messages when banning (seconds)', help: '0 keeps them. The most Discord allows is 604800 (7 days).', type: 'number', default: 0 },
    { key: 'logChannel', label: 'Moderation log channel (optional)', type: 'channel' },
    
  ],
  actions: [
    { id: 'check', label: 'Check configuration' },
    { id: 'slash', label: 'Refresh / commands' },
  ],
  async runAction(id = 'check') {
    const c = ctx?.config;
    if (!c) throw new Error('Enable the Commands module and Save first');
    if (id === 'slash') {
      if (!c.slashCommands) throw new Error('Tick "Enable slash commands (/)" and Save first');
      const r = await registerSlash();
      status = { ...status, slash: { ...r } };
      if (r.error) throw new Error(r.error);
      return `Registered ${r.count} slash command(s) in ${r.guilds} server(s)`;
    }
    const problems = [];
    const list = entries(c);
    if (!prefix() || /\s/.test(String(c.prefix || '').trim())) problems.push('the prefix is blank or contains spaces');
    for (const e of list) if (!e.main) problems.push(`${e.kind === 'builtin' ? e.id : 'a response'} has a blank or invalid name`);
    const names = list.flatMap(e => [e.main, ...e.alts]).filter(Boolean);
    const dupes = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
    if (dupes.length) problems.push('duplicate command names: ' + dupes.join(', '));
    if (list.some(e => e.kind === 'response' && !String(e.row?.response || '').trim())) problems.push('a response is empty');
    if (c.slashCommands && slashDefinitions(c).length >= 100) problems.push('too many names/aliases for / (Discord allows 100)');
    if (c.muteMode === 'role' && !c.muteRole) problems.push('role mode needs a mute role');
    if (!client.guilds.cache.size) problems.push('the bot is not in any servers');
    for (const g of client.guilds.cache.values()) {
      const me = g.members.me;
      if (!me?.permissions.has(PermissionFlagsBits.SendMessages)) problems.push(`cannot send messages in ${g.name}`);
      if (c.muteMode !== 'role' && !me?.permissions.has(PermissionFlagsBits.ModerateMembers)) problems.push(`needs Moderate Members in ${g.name} for timeouts`);
      if (c.muteMode === 'role') {
        if (!me?.permissions.has(PermissionFlagsBits.ManageRoles)) problems.push(`needs Manage Roles in ${g.name} for role mutes`);
        const role = g.roles.cache.get(c.muteRole);
        if (c.muteRole && role && role.position >= me.roles.highest.position) problems.push(`move my role above "${role.name}" in ${g.name}`);
      }
      if (!me?.permissions.has(PermissionFlagsBits.BanMembers)) problems.push(`needs Ban Members in ${g.name} for ban/unban`);
      if (!me?.permissions.has(PermissionFlagsBits.KickMembers)) problems.push(`needs Kick Members in ${g.name} for kick`);
    }
    if (problems.length) throw new Error(problems.join('; '));
    return `Ready — prefix "${prefix()}", ${builtins.length} commands, ${responses.names().length} simple response(s)${c.slashCommands ? `, ${slashStatus.count} slash command(s)` : ''}`;
  },
  async start(context) {
    ctx = context; client = context.client;
    ctx.config.responses = listOf(ctx.config.responses).map(r => ({ ...r, targets: [...listOf(r?.targets)] }));   // our own copy, so ?cmd never edits shared defaults
    loadMutes(ctx.log);
    // the old "Twitch channel for {twitch}" setting is now a server variable
    const legacy = String(ctx.config.twitchChannel || '').trim();
    if (legacy && ctx.guildId) {
      const v = getModuleConfig(variablesModule, ctx.guildId), items = Array.isArray(v.items) ? [...v.items] : [];
      if (!items.some(r => slashName(r?.name) === 'twitch')) { items.push({ name: 'twitch', value: legacy }); setModuleConfig('variables', { ...v, enabled: true, items }, ctx.guildId); }
      ctx.config.twitchChannel = '';
      setModuleConfig('commands', ctx.config, ctx.guildId);
    }
    slashStatus = { count: slashDefinitions(ctx.config).length, guilds: 0, error: ctx.config.slashCommands ? null : 'Disabled' };
    status = {
      running: true,
      error: ctx.config.muteMode === 'role' && !ctx.config.muteRole ? 'Role mute mode needs a mute role' : null,
      commands: commandInfo(), slash: { ...slashStatus },
    };
    client.on(Events.MessageCreate, onMessage);
    client.on(Events.InteractionCreate, onInteraction);
    client.on(Events.GuildCreate, onGuildCreate);
    timer = setInterval(() => expireMutes(client).catch(e => ctx?.log('commands: unmute sweep failed:', e.message)), TICK_MS);
    if (ctx.config.slashCommands) {
      registerSlash().then(() => { if (ctx) status = { ...status, slash: { ...slashStatus } }; })
        .catch(e => ctx?.log('commands: slash registration error:', e.message));
    }
  },
  async stop() {
    client?.off(Events.MessageCreate, onMessage);
    client?.off(Events.InteractionCreate, onInteraction);
    client?.off(Events.GuildCreate, onGuildCreate);
    clearInterval(timer); clearTimeout(syncTimer); timer = syncTimer = null;
    lastRun = new Map(); ctx = null; client = null;
    status = { running: false, error: null, commands: commandInfo(), slash: { ...slashStatus } };
  },
  getStatus: () => status,
};
