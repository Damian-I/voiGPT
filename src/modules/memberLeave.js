import { Events } from 'discord.js';
import { createGreeter, greetingSchema, badChannelLink, badChannelMsg } from './greetings.js';

const greet = createGreeter();
let ctx = null;
let client = null;
let handlers = [];

async function onLeave(member) {
  const c = ctx?.config;
  if (!c || (member.user.bot && c.ignoreBots)) return;
  await greet(ctx, member.guild, member.user, member, { ping: false });
}

export default {
  id: 'memberLeave',
  name: 'Member Leaves',
  description: 'Posts a message when someone leaves the server.',
  schema: [
    ...greetingSchema('Leave channel', [{ text: '**{username}** has left the server.' }]),
    { key: 'ignoreBots', label: 'Ignore bots leaving', type: 'boolean', default: true },
  ],
  actions: [{ id: 'test', label: 'Send test message' }],
  async runAction() {
    const ch = ctx && client.channels.cache.get(ctx.config.channelId);
    if (!ch?.guild) throw new Error('Enable the module, pick a channel and Save first');
    await greet(ctx, ch.guild, client.user, ch.guild.members.me, { ping: false });
    return `Sent a test to #${ch.name} (the bot stands in as the member)`;
  },
  async start(context) {
    ctx = context; client = context.client;
    const safe = fn => (...a) => Promise.resolve(fn(...a)).catch(e => ctx?.log('memberLeave error:', e.message));
    handlers = [[Events.GuildMemberRemove, safe(onLeave)]];
    for (const [ev, fn] of handlers) client.on(ev, fn);
  },
  async stop() {
    for (const [ev, fn] of handlers) client?.off(ev, fn);
    handlers = []; ctx = null; client = null;
  },
  getStatus: () => {
    const c = ctx?.config, bad = c && badChannelLink(c);
    return { running: !!ctx, error: c && !c.channelId ? 'Pick a leave channel' : bad ? badChannelMsg(bad) : null };
  },
};
