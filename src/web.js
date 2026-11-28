import express from 'express';
import { ChannelType, PermissionFlagsBits, PermissionsBitField } from 'discord.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { modules } from './modules/index.js';
import { getModuleConfig, setModuleConfig, getSecret } from './config.js';
import { listDms, getDm, sendDm, clearDm, unreadTotal } from './dms.js';

const MASK = '********';
const pub = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const INVITE_PERMS = new PermissionsBitField([
  PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks,
  PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AddReactions, PermissionFlagsBits.ModerateMembers,
  PermissionFlagsBits.KickMembers, PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.ManageRoles,
]).bitfield;

const isGlobal = mod => mod.scope === 'global';

function mask(mod, cfg) {
  const out = { ...cfg };
  for (const f of mod.schema) if (f.type === 'password' && out[f.key]) out[f.key] = MASK;
  return out;
}

// Rows arrive from the browser, so rebuild them from the schema: only known keys, right types, lists may nest.
function cleanRow(fields, row) {
  return Object.fromEntries(fields.filter(sf => sf.key).map(sf => {
    const v = row?.[sf.key];
    if (sf.type === 'boolean') return [sf.key, !!v];
    if (sf.type === 'list') return [sf.key, cleanList(sf, v)];
    return [sf.key, String(v ?? '')];
  }));
}
const cleanList = (f, v) => (Array.isArray(v) ? v : []).slice(0, 100).map(row => cleanRow(f.fields, row));

export function startWeb(client, manager, port) {
  const inviteUrl = () => {
    const id = client.application?.id || client.user?.id;
    return id ? `https://discord.com/oauth2/authorize?client_id=${id}&scope=bot%20applications.commands&permissions=${INVITE_PERMS}` : '';
  };
  // The server the panel is working on: the one asked for (?guildId=), else the first one the bot is in.
  const pickGuild = req => {
    const want = String(req.query.guildId || '');
    return client.guilds.cache.has(want) ? want : (client.guilds.cache.first()?.id ?? '');
  };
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
    const gid = pickGuild(req);
    res.json({
      bot: { ready: client.isReady(), tag: client.user?.tag ?? null, avatar: client.user?.displayAvatarURL({ size: 64, extension: 'png' }) ?? '', guilds: client.guilds.cache.size, ping: client.ws.ping, dmUnread: unreadTotal(), invite: inviteUrl() },
      servers: [...client.guilds.cache.values()].map(g => ({ id: g.id, name: g.name, icon: g.iconURL({ size: 32, extension: 'png' }) })),
      guildId: gid,
      modules: modules.map(m => ({
        id: m.id, name: m.name, description: m.description, schema: m.schema, actions: m.actions || [],
        scope: isGlobal(m) ? 'global' : 'guild',
        config: { ...mask(m, getModuleConfig(m, isGlobal(m) ? undefined : gid)), ...(m.alwaysOn ? { enabled: true } : {}) }, status: manager.statusOf(m, gid),
      })),
    });
  });

  app.put('/api/modules/:id', async (req, res) => {
    const mod = modules.find(m => m.id === req.params.id);
    if (!mod) return res.sendStatus(404);
    const gid = isGlobal(mod) ? undefined : pickGuild(req);
    if (!isGlobal(mod) && !gid) return res.status(400).json({ error: 'The bot is not in any server' });
    const old = getModuleConfig(mod, gid);
    const next = { enabled: mod.alwaysOn ? true : !!req.body.enabled };
    for (const f of mod.schema) {
      if (f.type === 'heading') continue;
      let v = req.body[f.key];
      if (f.type === 'password' && v === MASK) v = old[f.key];
      if (f.type === 'number') v = Number(v);
      if (f.type === 'list') v = cleanList(f, v);
      next[f.key] = v ?? f.default ?? (f.type === 'list' ? [] : '');
    }
    setModuleConfig(mod.id, next, gid);
    await manager.apply(mod, gid);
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
      const emojis = [...g.emojis.cache.values()]
        .filter(e => e.name && e.available !== false)
        .map(e => ({ id: e.id, name: e.name, animated: !!e.animated }));
      const mentionRoles = [...g.roles.cache.values()]
        .filter(r => r.id !== g.id)
        .sort((a, b) => b.position - a.position)
        .map(r => ({ id: r.id, name: r.name, color: r.color ? r.hexColor : '', mentionable: r.mentionable }));
      const mentionChannels = [...chans.values()]
        .filter(c => c && [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildVoice, ChannelType.GuildStageVoice, ChannelType.GuildForum].includes(c.type))
        .sort((a, b) => { const [ap, ar] = rank(a), [bp, br] = rank(b); return ap - bp || ar - br; })
        .map(c => ({ id: c.id, name: c.name, category: cats.get(c.parentId)?.name ?? '' }));
      out.push({ id: g.id, name: g.name, channels, roles, emojis, mentionRoles, mentionChannels });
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

  // Toggle the bot's reaction on a message: adds it, or removes it if the bot already reacted with that emoji.
  app.post('/api/react', async (req, res) => {
    const { guildId, channelId, messageId, emoji } = req.body;
    const token = String(emoji || '').trim();
    if (!token || !/^\d+$/.test(String(messageId || ''))) return res.status(400).json({ error: 'Pick a message and an emoji' });
    const ch = client.guilds.cache.get(guildId)?.channels.cache.get(channelId);
    if (!ch?.isTextBased()) return res.status(404).json({ error: 'Channel not found' });
    const key = /(\d{17,20})/.exec(token)?.[1] ?? token.replace(/\uFE0F/g, '');
    try {
      const msg = await ch.messages.fetch(messageId);
      const mine = msg.reactions.cache.find(r => r.me && (r.emoji.id ?? String(r.emoji.name || '').replace(/\uFE0F/g, '')) === key);
      if (mine) { await mine.users.remove(client.user.id); return res.json({ ok: true, removed: true }); }
      await msg.react(token);
      res.json({ ok: true });
    } catch (e) {
      res.status(400).json({ error: /missing permissions/i.test(e.message) ? 'The bot needs the Add Reactions permission in this channel'
        : /unknown emoji/i.test(e.message) ? 'Discord does not know that emoji (custom emoji must come from a server the bot is in)' : e.message });
    }
  });

  app.post('/api/modules/:id/actions/:action', async (req, res) => {
    const mod = modules.find(m => m.id === req.params.id);
    if (!mod?.runAction || !mod.actions?.some(a => a.id === req.params.action)) return res.sendStatus(404);
    const inst = manager.instance(mod, isGlobal(mod) ? undefined : pickGuild(req));
    if (!inst) return res.status(400).json({ error: 'Pick a server first' });
    try { res.json({ ok: true, message: (await inst.runAction(req.params.action, req.body)) || 'Done' }); }
    catch (e) { res.status(400).json({ error: e.message }); }
  });

  // The latest messages in a channel, for the "Send a message" preview.
  app.get('/api/channel-messages', async (req, res) => {
    const g = client.guilds.cache.get(String(req.query.guildId || ''));
    const ch = g?.channels.cache.get(String(req.query.channelId || ''));
    if (!ch?.isTextBased()) return res.status(404).json({ error: 'Channel not found' });
    try {
      const msgs = await ch.messages.fetch({ limit: 8 });
      res.json([...msgs.values()].reverse().map(m => ({
        id: m.id, at: m.createdTimestamp,
        author: { name: m.member?.displayName ?? m.author.globalName ?? m.author.username, avatar: m.author.displayAvatarURL({ size: 64, extension: 'png' }), bot: m.author.bot },
        content: (m.content || '').slice(0, 800),
        images: [...m.attachments.values()].filter(a => a.contentType?.startsWith('image/')).slice(0, 2).map(a => a.url),
        files: [...m.attachments.values()].filter(a => !a.contentType?.startsWith('image/')).slice(0, 3).map(a => a.name || 'file'),
        embeds: m.embeds.slice(0, 2).map(e => ({ title: e.title || '', description: (e.description || '').slice(0, 200), image: e.image?.url || e.thumbnail?.url || '', color: e.hexColor || '' })),
        reactions: [...m.reactions.cache.values()].map(r => ({ id: r.emoji.id || '', name: r.emoji.name || '', animated: !!r.emoji.animated, count: r.count, me: r.me })),
      })));
    } catch (e) {
      res.status(400).json({ error: /missing (access|permissions)/i.test(e.message) ? 'The bot cannot read this channel (it needs View Channel and Read Message History)' : e.message });
    }
  });

  // The message behind a reaction-roles link, with its current reactions (so the panel can show and validate it).
  app.get('/api/message', async (req, res) => {
    const m = /discord(?:app)?\.com\/channels\/(\d+)\/(\d+)\/(\d+)/.exec(String(req.query.link || ''));
    if (!m) return res.status(400).json({ error: 'That is not a Discord message link' });
    const [, gid, cid, mid] = m;
    const g = client.guilds.cache.get(gid);
    if (!g) return res.status(404).json({ error: 'The bot is not in the server this link points to' });
    try {
      const ch = await g.channels.fetch(cid);
      if (!ch?.isTextBased()) throw new Error('That channel is not a text channel');
      const msg = await ch.messages.fetch(mid);
      res.json({
        guildId: g.id, guildName: g.name, channel: ch.name, url: msg.url,
        author: { name: msg.member?.displayName ?? msg.author.globalName ?? msg.author.username, avatar: msg.author.displayAvatarURL({ size: 32, extension: 'png' }) },
        content: (msg.content || '').slice(0, 600),
        images: [...msg.attachments.values()].filter(a => a.contentType?.startsWith('image/')).slice(0, 1).map(a => a.url),
        embeds: msg.embeds.slice(0, 2).map(e => ({ title: e.title || '', description: (e.description || '').slice(0, 300) })),
        reactions: [...msg.reactions.cache.values()].map(r => ({ id: r.emoji.id || '', name: r.emoji.name || '', animated: !!r.emoji.animated, count: r.count })),
      });
    } catch (e) {
      res.status(404).json({ error: /unknown|missing|not found/i.test(e.message) ? 'Message not found, or the bot cannot see that channel' : e.message });
    }
  });

  app.get('/api/dms', (req, res) => res.json(listDms()));
  app.get('/api/dms/:id', async (req, res) => {
    if (!/^\d+$/.test(req.params.id)) return res.sendStatus(400);
    res.json(await getDm(req.params.id, req.query.sync === '1'));
  });
  app.post('/api/dms/:id/send', async (req, res) => {
    if (!/^\d+$/.test(req.params.id)) return res.sendStatus(400);
    const content = String(req.body.content || '').trim();
    if (!content || content.length > 2000) return res.status(400).json({ error: 'Message must be 1-2000 characters' });
    try { res.json(await sendDm(req.params.id, content)); } catch (e) { res.status(400).json({ error: e.message }); }
  });
  app.delete('/api/dms/:id', (req, res) => {
    if (!/^\d+$/.test(req.params.id)) return res.sendStatus(400);
    clearDm(req.params.id); res.json({ ok: true });
  });

  app.get('/api/members', async (req, res) => {
    const g = client.guilds.cache.get(String(req.query.guildId || ''));
    if (!g) return res.status(404).json({ error: 'Server not found' });
    const q = String(req.query.q || '').trim();
    try {
      const found = q ? await g.members.search({ query: q, limit: 25 }) : g.members.cache;
      res.json([...found.values()].slice(0, 25).map(m => ({
        id: m.id, name: m.displayName, user: m.user.username,
        avatar: m.displayAvatarURL({ size: 32, extension: 'png' }),
      })));
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  app.listen(port, () => console.log(`Control panel on http://localhost:${port}`));
}
