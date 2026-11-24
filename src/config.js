import fs from 'node:fs';
import path from 'node:path';

const DIR = process.env.DATA_DIR || './data';
const FILE = path.join(DIR, 'config.json');
const DEFAULT_CHANGE_MINUTES = 60;   // matches the botStatus schema default
let cfg = { modules: {} };

export function loadConfig() {
  fs.mkdirSync(DIR, { recursive: true });
  try { cfg = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { /* first run */ }
  cfg.modules ||= {};
  migrateWelcome();
  migrateSplitModules();
}

// The old single "Welcome, Leave & Boost" module is now three modules; carry the saved settings over once.
function migrateWelcome() {
  const w = cfg.modules.welcome;
  if (!w) return;
  const common = { embedColor: w.embedColor ?? '', pickMode: w.pickMode ?? 'Random' };
  const on = flag => !!(w.enabled && flag);
  cfg.modules.memberJoin ??= {
    enabled: on(w.joinEnabled), channelId: w.joinChannelId ?? '', messages: w.joinMessages ?? [], ...common,
    autoRole: w.joinAutoRole ?? '', waitScreening: !!w.joinWaitScreening, ignoreBots: w.joinIgnoreBots ?? true,
    dm: !!w.joinDm, dmText: w.joinDmText ?? '',
  };
  cfg.modules.memberLeave ??= {
    enabled: on(w.leaveEnabled), channelId: w.leaveChannelId ?? '', messages: w.leaveMessages ?? [], ...common,
    ignoreBots: w.joinIgnoreBots ?? true,
  };
  cfg.modules.serverBoost ??= { enabled: on(w.boostEnabled), channelId: w.boostChannelId ?? '', messages: w.boostMessages ?? [], ...common };
  delete cfg.modules.welcome;
  try { fs.copyFileSync(FILE, FILE + '.pre-split.bak'); } catch { /* nothing to back up */ }
  fs.writeFileSync(FILE, JSON.stringify(cfg, null, 2));
}

export function getModuleConfig(mod) {
  const defaults = { enabled: false };
  for (const f of mod.schema) if (f.type !== 'heading') defaults[f.key] = f.default ?? '';
  return { ...defaults, ...(cfg.modules[mod.id] || {}) };
}

export function setModuleConfig(id, value) {
  cfg.modules[id] = value;
  fs.writeFileSync(FILE, JSON.stringify(cfg, null, 2));
}

// Secrets come from environment variables, or from <DATA_DIR>/secrets.json (never committed to git).
export function getSecret(name) {
  if (process.env[name]) return process.env[name];
  try { return JSON.parse(fs.readFileSync(path.join(DIR, 'secrets.json'), 'utf8'))[name]; } catch { return undefined; }
}

// Settings that used to live inside bigger modules now belong to modules of their own.
function migrateSplitModules() {
  const m = cfg.modules;
  let changed = false;

  const tw = m.twitchLive;
  if (tw && ('offlineText' in tw || 'offlineType' in tw || 'offlineStatus' in tw)) {
    m.botStatus ??= { enabled: !!tw.enabled, status: tw.offlineStatus ?? 'online', type: tw.offlineType ?? 'Watching', text: tw.offlineText ?? '' };
    delete tw.offlineText; delete tw.offlineType; delete tw.offlineStatus;
    changed = true;
  }

  // Bot Status: the single activity text is now a list of texts to rotate through
  const bs = m.botStatus;
  if (bs && 'text' in bs && !('texts' in bs)) {
    bs.texts = [{ text: bs.text ?? '' }];
    delete bs.text;
    changed = true;
  }
  if (bs && 'changeSeconds' in bs && !('changeMinutes' in bs)) {
    bs.changeMinutes = DEFAULT_CHANGE_MINUTES;
    delete bs.changeSeconds;
    changed = true;
  }

  // Twitch Live Indicator: one channel became a list of channels
  const tl = m.twitchLive;
  if (tl && 'channel' in tl && !('channels' in tl)) {
    tl.channels = tl.channel ? [{ name: tl.channel, liveText: tl.liveText ?? '{title}' }] : [];
    delete tl.channel; delete tl.liveText;
    changed = true;
  }

  // Twitch Notifications: one ping role per channel became a list of ping roles
  for (const row of m.twitchNotify?.streamers ?? []) {
    if (row && 'pingRole' in row) {
      if (row.pingRole && !('pingRoles' in row)) row.pingRoles = [{ roleId: row.pingRole }];
      delete row.pingRole;
      changed = true;
    }
  }

  const mj = m.memberJoin;
  if (mj && ('autoRole' in mj || 'dm' in mj || 'dmText' in mj)) {
    const wait = !!mj.waitScreening, bots = mj.ignoreBots ?? true;
    m.autoRole ??= { enabled: !!(mj.enabled && mj.autoRole), roleId: mj.autoRole ?? '', waitScreening: wait, ignoreBots: bots };
    m.welcomeDm ??= { enabled: !!(mj.enabled && mj.dm), text: mj.dmText ?? '', waitScreening: wait, ignoreBots: bots };
    delete mj.autoRole; delete mj.dm; delete mj.dmText;
    changed = true;
  }

  // Reaction Roles: one entry per message with its emoji/role pairs (was one flat rule per emoji plus a global swap switch)
  const rr = m.reactionRoles;
  if (rr && Array.isArray(rr.rules) && !('messages' in rr)) {
    const groups = new Map();
    for (const r of rr.rules) {
      const link = String(r?.messageLink ?? '');
      const key = /(\d+)\/(\d+)\/(\d+)\s*$/.exec(link)?.slice(1).join('/') ?? link;
      if (!groups.has(key)) groups.set(key, { link, swap: !!rr.exclusive, pairs: [] });
      groups.get(key).pairs.push({ emoji: r?.emoji ?? '', roleId: r?.roleId ?? '' });
    }
    rr.messages = [...groups.values()];
    delete rr.rules; delete rr.exclusive;
    changed = true;
  }

  if (changed) {
    try { if (!fs.existsSync(FILE + '.pre-modules.bak')) fs.copyFileSync(FILE, FILE + '.pre-modules.bak'); } catch { /* nothing to back up */ }
    fs.writeFileSync(FILE, JSON.stringify(cfg, null, 2));
  }
}
