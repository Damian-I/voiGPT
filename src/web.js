import express from 'express';
import { ChannelType, PermissionFlagsBits } from 'discord.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { modules } from './modules/index.js';
import { getModuleConfig, setModuleConfig, getSecret } from './config.js';

const MASK = '********';
const pub = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

function mask(mod, cfg) {
  const out = { ...cfg };
  for (const f of mod.schema) if (f.type === 'password' && out[f.key]) out[f.key] = MASK;
  return out;
}

export function startWeb(client, manager, port) {
  const app = express();
  app.use(express.json());

  const pw = getSecret('ADMIN_PASSWORD');
  if (pw) {
    app.use((req, res, next) => {
      const [, b64] = (req.headers.authorization || '').split(' ');
      const [, given] = Buffer.from(b64 || '', 'base64').toString().split(/:(.*)/s);
      if (given === pw) return next();
      res.set('WWW-Authenticate', 'Basic realm="Bot panel"').status(401).send('Auth required');
    });
  }

  app.use(express.static(pub));

  app.get('/api/state', (req, res) => {
    res.json({
      bot: { ready: client.isReady(), tag: client.user?.tag ?? null, guilds: client.guilds.cache.size, ping: client.ws.ping },
      modules: modules.map(m => ({
        id: m.id, name: m.name, description: m.description, schema: m.schema,
        config: mask(m, getModuleConfig(m)), status: m.getStatus?.() ?? null,
      })),
    });
  });

  app.put('/api/modules/:id', async (req, res) => {
    const mod = modules.find(m => m.id === req.params.id);
    if (!mod) return res.sendStatus(404);
    const old = getModuleConfig(mod);
    const next = { enabled: !!req.body.enabled };
    for (const f of mod.schema) {
      let v = req.body[f.key];
      if (f.type === 'password' && v === MASK) v = old[f.key];
      if (f.type === 'number') v = Number(v);
      if (f.type === 'list') {
        v = (Array.isArray(v) ? v : []).slice(0, 100)
          .map(row => Object.fromEntries(f.fields.map(sf => [sf.key, String(row?.[sf.key] ?? '')])));
      }
      next[f.key] = v ?? f.default ?? (f.type === 'list' ? [] : '');
    }
    setModuleConfig(mod.id, next);
    await manager.apply(mod);
    res.json({ ok: true });
  });

  app.get('/api/guilds', async (req, res) => {
    const out = [];
    for (const g of client.guilds.cache.values()) {
      const chans = await g.channels.fetch();
      const me = g.members.me;
      const cats = new Map([...chans.values()].filter(c => c?.type === ChannelType.GuildCategory).map(c => [c.id, c]));
      const rank = c => [cats.has(c.parentId) ? cats.get(c.parentId).rawPosition + 1 : 0, c.rawPosition];
      const channels = [...chans.values()]
        .filter(c => c && [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(c.type)
          && me && c.permissionsFor(me)?.has(PermissionFlagsBits.SendMessages))
        .sort((a, b) => { const [ap, ar] = rank(a), [bp, br] = rank(b); return ap - bp || ar - br; })
        .map(c => ({ id: c.id, name: c.name, category: cats.get(c.parentId)?.name ?? '' }));
      const roles = [...g.roles.cache.values()]
        .filter(r => r.id !== g.id && !r.managed && me && r.position < me.roles.highest.position)
        .sort((a, b) => b.position - a.position)
        .map(r => ({ id: r.id, name: r.name }));
      out.push({ id: g.id, name: g.name, channels, roles });
    }
    res.json(out);
  });

  app.post('/api/send', async (req, res) => {
    const { guildId, channelId, content, allowMentions } = req.body;
    const text = String(content || '').trim();
    if (!text || text.length > 2000) return res.status(400).json({ error: 'Message must be 1-2000 characters' });
    const ch = client.guilds.cache.get(guildId)?.channels.cache.get(channelId);
    if (!ch?.isTextBased()) return res.status(404).json({ error: 'Channel not found' });
    try {
      await ch.send({ content: text, allowedMentions: allowMentions ? undefined : { parse: [] } });
      res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  app.listen(port, () => console.log(`Control panel on http://localhost:${port}`));
}
