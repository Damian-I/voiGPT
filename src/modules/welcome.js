import { Events, EmbedBuilder, MessageType } from 'discord.js';

let ctx = null;
let client = null;
let handlers = [];
const pending = new Set();       // members waiting to pass rules screening
const turn = {};                 // round-robin position per message type
const recentBoost = new Map();   // dedupe: boost system message + member update fire together

const escMd = s => String(s ?? '').replace(/([\\*_~`|>])/g, '\\$1');
const ordinal = n => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };

// raw = true for embed titles and image links, where markdown escaping would show as stray backslashes
function fill(tpl, user, guild, member, raw = false) {
  const e = raw ? s => String(s ?? '') : escMd;
  const vars = {
    user: `<@${user.id}>`,
    username: e(user.username),
    displayname: e(member?.displayName ?? user.username),
    server: e(guild.name),
    memberCount: guild.memberCount,
    memberCountOrdinal: ordinal(guild.memberCount),
    boostCount: guild.premiumSubscriptionCount ?? 0,
    boostTier: Number(guild.premiumTier) || 0,
    avatar: user.displayAvatarURL({ size: 512, extension: 'png' }),
  };
  return tpl.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}

function pick(kind, rows) {
  if (ctx.config.pickMode === 'In order') {
    turn[kind] = ((turn[kind] ?? -1) + 1) % rows.length;
    return rows[turn[kind]];
  }
  return rows[Math.floor(Math.random() * rows.length)];
}

// Each greeting is a message (optional) plus an embed (optional: title, text, image/GIF).
async function greet(kind, guild, user, member, force = false) {
  const c = ctx?.config;
  if (!c || (!force && !c[kind + 'Enabled'])) return;
  const ch = guild.channels.cache.get(c[kind + 'ChannelId']);
  if (!ch?.isTextBased()) return;
  const rows = (Array.isArray(c[kind + 'Messages']) ? c[kind + 'Messages'] : [])
    .map(r => ({
      text: String(r?.text ?? '').trim(), title: String(r?.embedTitle ?? '').trim(),
      desc: String(r?.embedDesc ?? '').trim(), image: String(r?.embedImage ?? '').trim(),
      color: String(r?.embedColor ?? '').trim(),
    }))
    .filter(r => r.text || r.title || r.desc || r.image);
  if (!rows.length) return;

  const row = pick(kind, rows);
  const allowedMentions = { parse: [], users: kind === 'leave' ? [] : [user.id] }; // only ever ping the person themself
  const payload = { allowedMentions };
  const content = fill(row.text, user, guild, member).trim().slice(0, 2000);
  if (content) payload.content = content;

  const title = fill(row.title, user, guild, member, true).slice(0, 256);
  const desc = fill(row.desc, user, guild, member).slice(0, 4096);
  const image = fill(row.image, user, guild, member, true);
  const validImage = /^https?:\/\/\S+$/i.test(image);
  if (title || desc || validImage) {
    const embed = new EmbedBuilder();
    const hex = [row.color, c.embedColor].find(x => /^#?[0-9a-f]{6}$/i.test(x || ''));   // this greeting's colour, else the default
    if (hex) embed.setColor(parseInt(hex.replace('#', ''), 16));
    if (title) embed.setTitle(title);
    if (desc) embed.setDescription(desc);
    if (validImage) embed.setImage(image);
    payload.embeds = [embed];
  }
  if (!payload.content && !payload.embeds) return;
  await ch.send(payload);
}

function boost(guild, user) {
  const key = guild.id + ':' + user.id, now = Date.now();
  if (now - (recentBoost.get(key) || 0) < 60_000) return;
  recentBoost.set(key, now);
  return greet('boost', guild, user, null);
}

async function onJoin(member) {
  const c = ctx?.config;
  if (!c) return;
  if (member.user.bot && c.joinIgnoreBots) return;
  if (c.joinAutoRole) member.roles.add(c.joinAutoRole).catch(e => ctx?.log('welcome auto-role failed:', e.message));
  if (c.joinDm && String(c.joinDmText || '').trim()) {
    member.send({ content: fill(c.joinDmText, member.user, member.guild, member).slice(0, 2000), allowedMentions: { parse: [] } }).catch(() => {});
  }
  if (c.joinWaitScreening && member.pending) { pending.add(member.id); return; }
  await greet('join', member.guild, member.user, member);
}

async function onUpdate(oldM, newM) {
  if (pending.has(newM.id) && !newM.pending) {
    pending.delete(newM.id);
    await greet('join', newM.guild, newM.user, newM);
  }
  if (!oldM.partial && !oldM.premiumSince && newM.premiumSince) await boost(newM.guild, newM.user);
}

async function onLeave(member) {
  const c = ctx?.config;
  if (!c || (member.user.bot && c.joinIgnoreBots)) return;
  pending.delete(member.id);
  await greet('leave', member.guild, member.user, member);
}

const BOOST_TYPES = [MessageType.GuildBoost, MessageType.GuildBoostTier1, MessageType.GuildBoostTier2, MessageType.GuildBoostTier3];
async function onMessage(msg) {
  if (msg.guild && BOOST_TYPES.includes(msg.type)) await boost(msg.guild, msg.author);
}

const VARS = [
  { key: 'user', label: 'User', sample: '@NewMember' },
  { key: 'username', label: 'Username', sample: 'NewMember' },
  { key: 'displayname', label: 'Display name', sample: 'NewMember' },
  { key: 'server', label: 'Server', sample: '$server' },
  { key: 'memberCount', label: 'Member count', sample: '128' },
  { key: 'memberCountOrdinal', label: 'Count (128th)', sample: '128th' },
  { key: 'boostCount', label: 'Boosts', sample: '14' },
  { key: 'boostTier', label: 'Boost tier', sample: '2' },
];
const LIST_HELP = 'Each greeting is a message plus an optional embed (title, text, picture/GIF). Use the Insert buttons for placeholders and the # button to link a channel. One greeting is picked each time.';
const GREETING_FIELDS = [
  { key: 'text', label: 'Message (above the embed)', type: 'markdown', variables: VARS, channels: true, placeholder: '{user} just joined **{server}**' },
  { key: 'embedTitle', label: 'Embed title (optional)', type: 'text', placeholder: 'welcome in ♡' },
  { key: 'embedDesc', label: 'Embed text (optional)', type: 'markdown', variables: VARS, channels: true, placeholder: 'read the rules for access' },
  { key: 'embedImage', label: 'Embed picture or GIF link (optional; {avatar} = their own avatar)', type: 'text', placeholder: 'https://…' },
  { key: 'embedColor', label: 'Embed colour (optional, blank = the default below)', type: 'color' },
  { type: 'preview', variables: VARS, map: { content: 'text', title: 'embedTitle', description: 'embedDesc', image: 'embedImage', color: 'embedColor' } },
];

export default {
  id: 'welcome',
  name: 'Welcome, Leave & Boost Messages',
  description: 'Greets new members, says goodbye, and celebrates server boosts, with several greetings to rotate through.',
  schema: [
    { type: 'heading', label: 'Join greetings' },
    { key: 'joinEnabled', label: 'Greet new members', type: 'boolean', default: false },
    { key: 'joinChannelId', label: 'Welcome channel', type: 'channel' },
    {
      key: 'joinMessages', label: 'Greetings', type: 'list', help: LIST_HELP,
      default: [
        { text: 'Welcome to **{server}**, {user}! You are member {memberCountOrdinal}. 🎉' },
        { text: '{user} just landed. Say hi!' },
      ],
      fields: GREETING_FIELDS,
    },
    { key: 'joinAutoRole', label: 'Role to give on join (optional)', type: 'role' },
    { key: 'joinWaitScreening', label: 'Wait until they accept the server rules before greeting', type: 'boolean', default: false },
    { key: 'joinIgnoreBots', label: 'Ignore bots joining or leaving', type: 'boolean', default: true },
    { key: 'joinDm', label: 'Also send them a private message', type: 'boolean', default: false },
    { key: 'joinDmText', label: 'Private message', type: 'markdown', variables: VARS, placeholder: 'Thanks for joining {server}!' },

    { type: 'heading', label: 'Leave messages' },
    { key: 'leaveEnabled', label: 'Post when someone leaves', type: 'boolean', default: false },
    { key: 'leaveChannelId', label: 'Leave channel', type: 'channel' },
    {
      key: 'leaveMessages', label: 'Messages', type: 'list', help: LIST_HELP,
      default: [{ text: '**{username}** has left the server.' }],
      fields: GREETING_FIELDS,
    },

    { type: 'heading', label: 'Boost messages' },
    { key: 'boostEnabled', label: 'Celebrate server boosts', type: 'boolean', default: false },
    { key: 'boostChannelId', label: 'Boost channel', type: 'channel' },
    {
      key: 'boostMessages', label: 'Messages', type: 'list', help: LIST_HELP,
      default: [{ text: '💜 {user} just boosted **{server}**! We now have {boostCount} boosts.' }],
      fields: GREETING_FIELDS,
    },

    { type: 'heading', label: 'Style' },
    { key: 'embedColor', label: 'Default embed colour (blank = Discord\'s grey)', type: 'color', default: '' },
    { key: 'pickMode', label: 'Choosing between greetings', type: 'select', options: ['Random', 'In order'], default: 'Random' },
  ],
  actions: [
    { id: 'testJoin', label: 'Send test join' },
    { id: 'testLeave', label: 'Send test leave' },
    { id: 'testBoost', label: 'Send test boost' },
  ],
  async runAction(action) {
    const kind = { testJoin: 'join', testLeave: 'leave', testBoost: 'boost' }[action];
    if (!ctx || !kind) throw new Error('Tick Enabled and Save first');
    const ch = client.channels.cache.get(ctx.config[kind + 'ChannelId']);
    if (!ch?.guild) throw new Error('Pick a channel for this message type and Save first');
    await greet(kind, ch.guild, client.user, ch.guild.members.me, true);
    return `Sent a test to #${ch.name} (the bot stands in as the member)`;
  },
  async start(context) {
    ctx = context; client = context.client;
    const safe = fn => (...a) => Promise.resolve(fn(...a)).catch(e => ctx?.log('welcome error:', e.message));
    handlers = [
      [Events.GuildMemberAdd, safe(onJoin)],
      [Events.GuildMemberRemove, safe(onLeave)],
      [Events.GuildMemberUpdate, safe(onUpdate)],
      [Events.MessageCreate, safe(onMessage)],
    ];
    for (const [ev, fn] of handlers) client.on(ev, fn);
  },
  async stop() {
    for (const [ev, fn] of handlers) client?.off(ev, fn);
    handlers = []; pending.clear(); ctx = null; client = null;
  },
  getStatus: () => {
    const c = ctx?.config;
    const missing = c && ['join', 'leave', 'boost'].filter(k => c[k + 'Enabled'] && !c[k + 'ChannelId']);
    return { running: !!ctx, error: missing?.length ? `Pick a channel for: ${missing.join(', ')}` : null };
  },
};
