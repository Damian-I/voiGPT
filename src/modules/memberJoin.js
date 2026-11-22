import { Events } from 'discord.js';
import { createGreeter, greetingSchema, badChannelLink, badChannelMsg } from './greetings.js';
import { joinFlow } from './joinFlow.js';

const greet = createGreeter();
let ctx = null;
let client = null;
let handlers = [];
const flow = joinFlow(() => ctx, (member, c) => greet(ctx, member.guild, member.user, member));

export default {
  id: 'memberJoin',
  name: 'Member Joins',
  description: 'Greets new members with a message and embed. Pair it with Auto Role and Welcome DM for the rest.',
  schema: [
    ...greetingSchema('Welcome channel', [
      { text: 'Welcome to **{server}**, {user}! You are member {memberCountOrdinal}. 🎉' },
      { text: '{user} just landed. Say hi!' },
    ]),
    { key: 'waitScreening', label: 'Wait until they accept the server rules before greeting', type: 'boolean', default: false },
    { key: 'ignoreBots', label: 'Ignore bots joining', type: 'boolean', default: true },
  ],
  actions: [{ id: 'test', label: 'Send test greeting' }],
  async runAction() {
    const ch = ctx && client.channels.cache.get(ctx.config.channelId);
    if (!ch?.guild) throw new Error('Enable the module, pick a channel and Save first');
    await greet(ctx, ch.guild, client.user, ch.guild.members.me);
    return `Sent a test to #${ch.name} (the bot stands in as the new member)`;
  },
  async start(context) {
    ctx = context; client = context.client;
    const safe = fn => (...a) => Promise.resolve(fn(...a)).catch(e => ctx?.log('memberJoin error:', e.message));
    handlers = [[Events.GuildMemberAdd, safe(flow.onAdd)], [Events.GuildMemberUpdate, safe(flow.onUpdate)]];
    for (const [ev, fn] of handlers) client.on(ev, fn);
  },
  async stop() {
    for (const [ev, fn] of handlers) client?.off(ev, fn);
    handlers = []; flow.clear(); ctx = null; client = null;
  },
  getStatus: () => {
    const c = ctx?.config, bad = c && badChannelLink(c);
    return { running: !!ctx, error: c && !c.channelId ? 'Pick a welcome channel' : bad ? badChannelMsg(bad) : null };
  },
};
