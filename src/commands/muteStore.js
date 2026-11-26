// Timed role mutes, kept in data/commands.json so they still end after a restart.
import fs from 'node:fs';
import path from 'node:path';

const FILE = path.join(process.env.DATA_DIR || './data', 'commands.json');
let mutes = {};   // guildId:userId -> { guildId, userId, roleId, until }
let log = () => {};

export function loadMutes(logFn = () => {}) {
  log = logFn;
  try { const d = JSON.parse(fs.readFileSync(FILE, 'utf8')); mutes = d?.mutes && typeof d.mutes === 'object' ? d.mutes : {}; }
  catch { mutes = {}; }
}
function save() {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE + '.tmp', JSON.stringify({ mutes }));
    fs.renameSync(FILE + '.tmp', FILE);
  } catch (e) { log('commands: could not save mute state:', e.message); }
}

export function addMute(rec) { mutes[`${rec.guildId}:${rec.userId}`] = rec; save(); }
export function clearMutes(guildId, userId) {
  for (const [k, m] of Object.entries(mutes)) if (m.userId === userId && m.guildId === guildId) delete mutes[k];
  save();
}

// Called every few seconds by each server's Commands module: only handles mutes for the servers that client can see.
export async function expireMutes(client) {
  const now = Date.now();
  for (const [key, m] of Object.entries(mutes)) {
    if (!m.until || m.until > now) continue;
    const guild = client.guilds.cache.get(m.guildId);
    if (!guild) continue;   // another server's mute: its own Commands module handles it
    const member = await guild.members.fetch(m.userId).catch(() => null);
    if (member?.roles.cache.has(m.roleId)) await member.roles.remove(m.roleId, 'Timed mute expired').catch(() => {});
    delete mutes[key];
    save();
  }
}
