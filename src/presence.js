// One place that decides what the bot's status shows. Modules never call setPresence themselves:
//  - Bot Status sets the base presence
//  - Anything temporary (like a live Twitch stream) sets an override that wins while it lasts
let client = null;
let base = null;
const overrides = new Map();   // id -> { presence, priority }

function apply() {
  if (!client?.user) return;
  const top = [...overrides.values()].sort((a, b) => b.priority - a.priority)[0];
  client.user.setPresence(top?.presence ?? base ?? { status: 'online', activities: [] });
}

export function initPresence(c) { client = c; }
export function setBasePresence(presence) { base = presence; apply(); }
export function setPresenceOverride(id, presence, priority = 10) { overrides.set(id, { presence, priority }); apply(); }
export function clearPresenceOverride(id) { if (overrides.delete(id)) apply(); }
