import { Events, EmbedBuilder, MessageType } from 'discord.js';

let ctx = null;
let client = null;
let handlers = [];
const pending = new Set();       // members waiting to pass rules screening
const turn = {};                 // round-robin position per message type
const recentBoost = new Map();   // dedupe: boost system message + member update fire together

const escMd = s => String(s ?? '').replace(/([\\*_~`|>])/g, '\\$1');
const ordinal = n => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };

function fill(tpl, user, guild, member) {
  const vars = {
    user: `<@${user.id}>`,
    username: escMd(user.username),
    displayname: escMd(member?.displayName ?? user.username),
    server: escMd(guild.name),
    memberCount: guild.memberCount,
    memberCountOrdinal: ordinal(guild.memberCount),
    boostCount: guild.premiumSubscriptionCount ?? 0,
    boostTier: Number(guild.premiumTier) || 0,
  };
  return tpl.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}

function pick(kind, texts) {
  if (ctx.config.pickMode === 'In order') {
    turn[kind] = ((turn[kind] ?? -1) + 1) % texts.length;
    return texts[turn[kind]];
  }
  return texts[Math.floor(Math.random() * texts.length)];
}

async function greet(kind, guild, user, member, force = false) {
  const c = ctx?.config;
  if (!c || (!force && !c[kind + 'Enabled'])) return;
  const ch = guild.channels.cache.get(c[kind + 'ChannelId']);
  if (!ch?.isTextBased()) return;
  const texts = (Array.isArray(c[kind + 'Messages']) ? c[kind + 'Messages'] : [])
    .map(m => String(m?.text ?? '').trim()).filter(Boolean);
  if (!texts.length) return;

  const text = fill(pick(kind, texts), user, guild, member);
  const allowedMentions = { parse: [], users: kind === 'leave' ? [] : [user.id] }; // only ever ping the person themself
  if (c.style === 'Embed') {
    const color = /^#?[0-9a-f]{6}$/i.test(c.embedColor || '') ? parseInt(c.embedColor.replace('#', ''), 16) : 0x5865f2;
    const embed = new EmbedBuilder().setColor(color).setDescription(text.slice(0, 4096)).setThumbnail(user.displayAvatarURL({ size: 128 }));
    await ch.send({ content: kind === 'leave' ? undefined : `<@${user.id}>`, embeds: [embed], allowedMentions });
  } else {
    await ch.send({ content: text.slice(0, 2000), allowedMentions });
  }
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
const LIST_HELP = 'Click an Insert button to add a placeholder. The editor shows sample values, and "User" pings the person.';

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
      fields: [{ key: 'text', label: 'Greeting', type: 'markdown', variables: VARS, placeholder: 'Welcome {user} to {server}!' }],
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
      fields: [{ key: 'text', label: 'Message', type: 'markdown', variables: VARS, placeholder: '{username} left.' }],
    },

    { type: 'heading', label: 'Boost messages' },
    { key: 'boostEnabled', label: 'Celebrate server boosts', type: 'boolean', default: false },
    { key: 'boostChannelId', label: 'Boost channel', type: 'channel' },
    {
      key: 'boostMessages', label: 'Messages', type: 'list', help: LIST_HELP,
      default: [{ text: '💜 {user} just boosted **{server}**! We now have {boostCount} boosts.' }],
      fields: [{ key: 'text', label: 'Message', type: 'markdown', variables: VARS, placeholder: '{user} boosted the server!' }],
    },

    { type: 'heading', label: 'Style' },
    { key: 'style', label: 'Send as', type: 'select', options: ['Message', 'Embed'], default: 'Message' },
    { key: 'embedColor', label: 'Embed colour (hex)', type: 'text', default: '#5865f2' },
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
