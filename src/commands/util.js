// Helpers shared by the command files. Every command gets an `env` object from the Commands module
// (client, config, isAdmin, usage, ...), so command files never import the module itself.
import { EmbedBuilder } from 'discord.js';

export const MAX_TIMEOUT_MS = 28 * 24 * 60 * 60 * 1000; // Discord's limit for member timeouts
export const REASON_MAX = 400;

export const num = (v, d, min, max) => {
  const n = Number(v);
  return Number.isFinite(n) && v !== '' && v !== undefined ? Math.min(max, Math.max(min, n)) : d;
};
export const reasonOf = s => String(s || '').trim().slice(0, REASON_MAX) || 'No reason given';

export function parseDuration(text) {
  const m = /^(\d+(?:\.\d+)?)\s*(s|m|h|d|w)?$/i.exec(String(text || '').trim());
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n * { s: 1000, m: 60000, h: 3600000, d: 86400000, w: 604800000 }[(m[2] || 'm').toLowerCase()];
}
export const prettyDuration = ms => {
  const s = Math.round(ms / 1000);
  if (s < 60) return s + 's';
  if (s < 3600) return Math.floor(s / 60) + 'm';
  if (s < 86400) return Math.floor(s / 3600) + 'h';
  return Math.floor(s / 86400) + 'd';
};

// "<@id> 10m reason" / "123456789012345678 reason"  ->  { id, rest }
export function parseTarget(text) {
  const words = String(text || '').trim().split(/\s+/);
  const first = words.shift() || '';
  const m = /^(?:<@!?(\d+)>|(\d{17,20}))$/.exec(first);
  if (m) return { id: m[1] || m[2], rest: words.join(' ') };
  return { id: null, rest: String(text || '').trim() };
}

export const parseAliases = s => String(s || '').split(/[\s,]+/).map(x => x.toLowerCase()).filter(Boolean);
export const slashName = s => String(s || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32);

export const reply = (msg, text, embed, allowedMentions = { parse: [] }) =>
  msg.reply({ content: text || undefined, embeds: embed ? [embed] : undefined, allowedMentions }).catch(() => null);

export async function fetchMember(msg, id) {
  if (!id) return null;
  if (msg.mentions.members.has(id)) return msg.mentions.members.get(id);
  return msg.guild.members.fetch(id).catch(() => null);
}

// Returns a message explaining why the action isn't allowed, or null when it is.
export function canModerate(env, msg, target, permission) {
  const me = msg.guild.members.me;
  if (target.id === msg.guild.ownerId || target.id === env.client.user.id || target.id === msg.author.id) return 'You can’t do that to this person.';
  if (target.user.bot) return 'You can’t target a bot.';
  if (!me.permissions.has(permission)) return `I need the ${permission} permission for that.`;
  if (target.roles.highest.position >= me.roles.highest.position) return 'That person is at or above my highest role.';
  if (!env.isAdmin(msg.member) && target.roles.highest.position >= msg.member.roles.highest.position) return 'That person is at or above your highest role.';
  return null;
}

export async function logAction(env, msg, action, target, detail) {
  const id = env.config.logChannel;
  if (!id) return;
  const ch = msg.guild.channels.cache.get(id);
  if (!ch?.isTextBased()) return;
  const embed = new EmbedBuilder().setColor(0x5865f2).setTitle(action).addFields(
    { name: 'Target', value: `${target} (${target.id})` },
    { name: 'Moderator', value: `${msg.author} (${msg.author.id})` },
    { name: 'Details', value: String(detail || '—').slice(0, 1024) },
  ).setTimestamp();
  await ch.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => {});
}
