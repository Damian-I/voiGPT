// Shared building blocks for the Member Joins, Member Leaves and Server Boosts modules.
import { EmbedBuilder } from 'discord.js';

const escMd = s => String(s ?? '').replace(/([\\*_~`|>])/g, '\\$1');
const ordinal = n => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };

// raw = true for embed titles and image links, where markdown escaping would show as stray backslashes
export function fill(tpl, user, guild, member, raw = false) {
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
  return tpl.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m))
    .replace(/<#(?!\d+>)([^>\s]*)>/g, '#$1');   // a made-up channel link would show as raw text; make it plain text instead
}

// The first fake channel link (like <#RULES_CHANNEL>) in a module's messages, or null.
export function badChannelLink(c) {
  const rows = Array.isArray(c.messages) ? c.messages.flatMap(r => [r?.text, r?.embedTitle, r?.embedDesc]) : [];
  for (const t of [...rows, c.text]) { const m = /<#(?!\d+>)[^>\s]*>/.exec(String(t || '')); if (m) return m[0]; }
  return null;
}
export const badChannelMsg = link => `A greeting contains ${link}, which isn't a real channel. Use the # button to pick one.`;

export const VARS = [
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

export const GREETING_FIELDS = [
  { key: 'text', label: 'Message (above the embed)', type: 'markdown', variables: VARS, channels: true, placeholder: '{user} just joined **{server}**' },
  { key: 'embedTitle', label: 'Embed title (optional)', type: 'emoji', placeholder: 'welcome in ♡' },
  { key: 'embedDesc', label: 'Embed text (optional)', type: 'markdown', variables: VARS, channels: true, placeholder: 'read the rules for access' },
  { key: 'embedImage', label: 'Embed picture or GIF link (optional; {avatar} = their own avatar)', type: 'text', placeholder: 'https://…' },
  { key: 'embedColor', label: 'Embed colour (optional, blank = the default below)', type: 'color' },
  { type: 'preview', variables: VARS, map: { content: 'text', title: 'embedTitle', description: 'embedDesc', image: 'embedImage', color: 'embedColor' } },
];

// channel + greetings list + default colour + how to choose between greetings
export const greetingSchema = (channelLabel, defaultMessages) => [
  { key: 'channelId', label: channelLabel, type: 'channel' },
  { key: 'messages', label: 'Greetings', type: 'list', help: LIST_HELP, default: defaultMessages, fields: GREETING_FIELDS },
  { key: 'embedColor', label: 'Default embed colour (blank = Discord\'s grey)', type: 'color', default: '' },
  { key: 'pickMode', label: 'Choosing between greetings', type: 'select', options: ['Random', 'In order'], default: 'Random' },
];

// Each greeting is a message (optional) plus an embed (optional: title, text, image/GIF, colour).
export function createGreeter() {
  let turn = -1;
  return async function greet(ctx, guild, user, member, { ping = true } = {}) {
    const c = ctx?.config;
    if (!c) return;
    const ch = guild.channels.cache.get(c.channelId);
    if (!ch?.isTextBased()) return;
    const rows = (Array.isArray(c.messages) ? c.messages : [])
      .map(r => ({
        text: String(r?.text ?? '').trim(), title: String(r?.embedTitle ?? '').trim(),
        desc: String(r?.embedDesc ?? '').trim(), image: String(r?.embedImage ?? '').trim(),
        color: String(r?.embedColor ?? '').trim(),
      }))
      .filter(r => r.text || r.title || r.desc || r.image);
    if (!rows.length) return;

    let row;
    if (c.pickMode === 'In order') { turn = (turn + 1) % rows.length; row = rows[turn]; }
    else row = rows[Math.floor(Math.random() * rows.length)];

    const allowedMentions = { parse: [], users: ping ? [user.id] : [] };   // only ever ping the person themself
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
  };
}
