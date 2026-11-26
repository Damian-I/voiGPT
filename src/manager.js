// Runs the modules. Most modules are per-server: each server gets its own copy of the module (its own settings,
// its own state) that only sees events from that server. A few (Bot Status, Twitch Live Indicator) are bot-wide
// and run once. A module opts out of per-server mode with `scope: 'global'`.
import { getModuleConfig } from './config.js';

// Which server does an event belong to? (message, member, reaction, interaction, guild ...)
const guildIdOf = a => {
  if (!a || typeof a !== 'object') return null;
  if (a.constructor?.name === 'Guild') return a.id;
  return a.guildId ?? a.guild?.id ?? a.message?.guildId ?? a.channel?.guildId ?? null;
};

// A view of the client for one server: events from other servers are dropped before they reach the module,
// and client.guilds.cache only contains this server. Modules don't need to know about any of this.
export function scopedClient(client, guildId) {
  const wrappers = new Map();   // event -> Map(listener -> wrapper)
  const guilds = {
    get cache() { return client.guilds.cache.filter((_, id) => id === guildId); },
    fetch: (...a) => client.guilds.fetch(...a),
  };
  const proxy = new Proxy(client, {
    get(target, prop) {
      if (prop === 'on' || prop === 'once') {
        return (ev, fn) => {
          const m = wrappers.get(ev) || wrappers.set(ev, new Map()).get(ev);
          if (!m.has(fn)) {
            const w = (...a) => { const g = guildIdOf(a[0]) ?? guildIdOf(a[1]); if (g && g !== guildId) return; return fn(...a); };
            m.set(fn, w); target[prop](ev, w);
          }
          return proxy;
        };
      }
      if (prop === 'off' || prop === 'removeListener') {
        return (ev, fn) => { const w = wrappers.get(ev)?.get(fn); if (w) { target.off(ev, w); wrappers.get(ev).delete(fn); } return proxy; };
      }
      if (prop === 'guilds') return guilds;
      const v = Reflect.get(target, prop, target);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
  return proxy;
}

export function createManager(client, log, list) {
  const instances = new Map();   // "moduleId:guildId" -> that server's copy of the module
  const isGlobal = mod => mod.scope === 'global';

  // A fresh copy of the module file per server (the ?g= suffix gives each its own module-level state).
  async function instanceFor(mod, gid) {
    const key = mod.id + ':' + gid;
    if (!instances.has(key)) {
      const url = new URL('./modules/' + mod.id + '.js?g=' + gid, import.meta.url).href;
      instances.set(key, (await import(url)).default);
    }
    return instances.get(key);
  }

  const manager = {
    instance: (mod, gid) => (isGlobal(mod) ? mod : instances.get(mod.id + ':' + gid)),
    statusOf: (mod, gid) => manager.instance(mod, gid)?.getStatus?.() ?? null,

    // (Re)start one module with its saved settings: bot-wide modules once, per-server modules for server `gid`.
    async apply(mod, gid) {
      try {
        if (isGlobal(mod)) {
          await mod.stop?.();
          const config = getModuleConfig(mod);
          if (config.enabled && client.isReady()) await mod.start({ client, config, log });
          return;
        }
        if (!gid) return;
        const inst = await instanceFor(mod, gid);
        await inst.stop?.();
        const config = getModuleConfig(mod, gid);
        const name = client.guilds.cache.get(gid)?.name || gid;
        if (config.enabled && client.isReady() && client.guilds.cache.has(gid)) {
          await inst.start({ client: scopedClient(client, gid), guildId: gid, config, log: (...a) => log(`[${name}]`, ...a) });
        }
      } catch (e) { log(`module ${mod.id} failed to start${gid ? ' in ' + gid : ''}:`, e.message); }
    },
    async startGuild(gid) { for (const m of list) if (!isGlobal(m)) await manager.apply(m, gid); },
    async stopGuild(gid) {
      for (const [key, inst] of instances) if (key.endsWith(':' + gid)) { await inst.stop?.(); instances.delete(key); }
    },
    async startAll() {
      for (const m of list) if (isGlobal(m)) await manager.apply(m);
      for (const gid of client.guilds.cache.keys()) await manager.startGuild(gid);
    },
  };
  return manager;
}
