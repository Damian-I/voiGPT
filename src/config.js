import fs from 'node:fs';
import path from 'node:path';

const DIR = process.env.DATA_DIR || './data';
const FILE = path.join(DIR, 'config.json');
let cfg = { modules: {} };

export function loadConfig() {
  fs.mkdirSync(DIR, { recursive: true });
  try { cfg = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { /* first run */ }
  cfg.modules ||= {};
  migrateWelcome();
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
