// Direct messages to and from the bot, kept in data/dms.json so the panel's DMs page can show them.
import fs from 'node:fs';
import path from 'node:path';
import { ChannelType, Events } from 'discord.js';

const FILE = path.join(process.env.DATA_DIR || './data', 'dms.json');
const MAX_PER_CONVERSATION = 500;
let data = { conversations: {} };
let client = null;
let log = () => {};
let saveTimer = null;

function load() {
  try { data = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { data = { conversations: {} }; }
  data.conversations ||= {};
}
export function flushDms() {
  clearTimeout(saveTimer);
  try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE + '.tmp', JSON.stringify(data)); fs.renameSync(FILE + '.tmp', FILE); }
  catch (e) { log('dms save failed:', e.message); }
}
const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(flushDms, 300); };

const userInfo = u => ({ id: u.id, username: u.username, name: u.globalName || u.username, avatar: u.displayAvatarURL({ size: 64, extension: 'png' }) });
const toRecord = m => ({
  id: m.id,
  authorId: m.author.id,
  authorName: m.author.globalName || m.author.username,
  fromBot: m.author.id === client.user.id,
  content: m.content || '',
  attachments: [...(m.attachments?.values() ?? [])].map(a => ({ url: a.url, name: a.name || 'file', type: a.contentType || '' })),
  embeds: (m.embeds || []).map(e => ({ title: e.title || '', description: e.description || '', image: e.image?.url || '' })),
  at: m.createdTimestamp,
});

function remember(user, rec) {
  const conv = (data.conversations[user.id] ||= { user: {}, messages: [], lastRead: 0 });
  conv.user = userInfo(user);
  if (conv.messages.some(x => x.id === rec.id)) return false;
  conv.messages.push(rec);
  conv.messages.sort((a, b) => a.at - b.at);
  if (conv.messages.length > MAX_PER_CONVERSATION) conv.messages.splice(0, conv.messages.length - MAX_PER_CONVERSATION);
  save();
  return true;
}

async function onMessage(m) {
  let ch = m.channel;
  if (ch.partial) ch = await ch.fetch();
  if (ch.type !== ChannelType.DM) return;
  const other = m.author.id === client.user.id ? (ch.recipient ?? await client.users.fetch(ch.recipientId)) : m.author;
  remember(other, toRecord(m));
}

export function initDms(c, logFn = () => {}) {
  client = c; log = logFn; load();
  client.on(Events.MessageCreate, m => onMessage(m).catch(e => log('dms error:', e.message)));
}

const unreadOf = c => c.messages.filter(m => !m.fromBot && m.at > (c.lastRead || 0)).length;
const previewOf = m => {
  const t = (m.content || '').replace(/\s+/g, ' ').trim();
  return ((m.fromBot ? 'You: ' : '') + (t || (m.attachments.length ? '📎 attachment' : m.embeds.length ? '[embed]' : ''))).slice(0, 80);
};

export function listDms() {
  return Object.values(data.conversations)
    .filter(c => c.messages.length)
    .map(c => { const last = c.messages[c.messages.length - 1]; return { ...c.user, lastAt: last.at, preview: previewOf(last), unread: unreadOf(c) }; })
    .sort((a, b) => b.lastAt - a.lastAt);
}
export const unreadTotal = () => Object.values(data.conversations).reduce((n, c) => n + unreadOf(c), 0);

// Pull the latest messages from Discord for a user we already share a DM channel with.
async function backfill(userId) {
  const user = await client.users.fetch(userId);
  const dm = await user.createDM();
  const msgs = await dm.messages.fetch({ limit: 50 });
  for (const m of msgs.values()) remember(user, toRecord(m));
}

// Opening a conversation marks it read.
export async function getDm(userId, sync = false) {
  let syncError = null;
  if (sync) { try { await backfill(userId); } catch (e) { syncError = e.message; log('dm sync failed:', e.message); } }
  const c = data.conversations[userId];
  if (!c) return { user: null, messages: [], syncError };
  c.lastRead = Math.max(Date.now(), c.messages[c.messages.length - 1]?.at ?? 0);
  save();
  return { user: c.user, messages: c.messages, syncError };
}

export async function sendDm(userId, content) {
  const user = await client.users.fetch(userId);
  const sent = await user.send({ content, allowedMentions: { parse: [] } });
  remember(user, toRecord(sent));
  return toRecord(sent);
}

export function clearDm(userId) {
  delete data.conversations[userId];
  save();
}
