// Server variables: values an admin defines once per server (Variables page) and uses as {name} in messages.
import { getModuleConfig } from './config.js';
import variablesModule from './modules/variables.js';

export const varName = s => String(s || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 32);

// { name: value } for one server. Empty values are skipped. Built-in placeholders (like {user}) always win over these.
export function serverVars(guildId) {
  const c = getModuleConfig(variablesModule, guildId);
  const out = {};
  for (const r of Array.isArray(c.items) ? c.items : []) {
    const k = varName(r?.name), v = String(r?.value ?? '');
    if (k && v) out[k] = v;
  }
  return out;
}
