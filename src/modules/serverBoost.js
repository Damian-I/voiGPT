import { Events, MessageType } from 'discord.js';
import { createGreeter, greetingSchema, badChannelLink, badChannelMsg } from './greetings.js';

const greet = createGreeter();
const recentBoost = new Map();   // dedupe: the boost system message and the member update arrive together
let ctx = null;
let client = null;
let handlers = [];

function boost(guild, user) {
  const key = guild.id + ':' + user.id, now = Date.now();
  if (now - (recentBoost.get(key) || 0) < 60_000) return;
  recentBoost.set(key, now);
  return greet(ctx, guild, user, null);
}

const BOOST_TYPES = [MessageType.GuildBoost, MessageType.GuildBoostTier1, MessageType.GuildBoostTier2, MessageType.GuildBoostTier3];

export default {
  id: 'serverBoost',
  name: 'Server Boosts',
  description: 'Celebrates when someone boosts the server. Needs "send a message when someone boosts" on in Server Settings and the bot able to see the system messages channel.',
  schema: greetingSchema('Boost channel', [{ text: '💜 {user} just boosted **{server}**! We now have {boostCount} boosts.' }]),
  actions: [{ id: 'test', label: 'Send test message' }],
  async runAction() {
    const ch = ctx && client.channels.cache.get(ctx.config.channelId);
    if (!ch?.guild) throw new Error('Enable the module, pick a channel and Save first');
    await greet(ctx, ch.guild, client.user, ch.guild.members.me);
    return `Sent a test to #${ch.name} (the bot stands in as the booster)`;
  },
  async start(context) {
    ctx = context; client = context.client;
    const safe = fn => (...a) => Promise.resolve(fn(...a)).catch(e => ctx?.log('serverBoost error:', e.message));
    handlers = [
      [Events.MessageCreate, safe(async m => { if (m.guild && BOOST_TYPES.includes(m.type)) await boost(m.guild, m.author); })],
      [Events.GuildMemberUpdate, safe(async (o, n) => { if (!o.partial && !o.premiumSince && n.premiumSince) await boost(n.guild, n.user); })],
    ];
    for (const [ev, fn] of handlers) client.on(ev, fn);
  },
  async stop() {
    for (const [ev, fn] of handlers) client?.off(ev, fn);
    handlers = []; ctx = null; client = null;
  },
  getStatus: () => {
    const c = ctx?.config, bad = c && badChannelLink(c);
    return { running: !!ctx, error: c && !c.channelId ? 'Pick a boost channel' : bad ? badChannelMsg(bad) : null };
  },
};
