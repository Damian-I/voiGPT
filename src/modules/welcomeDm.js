import { Events } from 'discord.js';
import { fill, VARS, badChannelLink, badChannelMsg } from './greetings.js';
import { joinFlow } from './joinFlow.js';

let ctx = null;
let client = null;
let handlers = [];
const flow = joinFlow(() => ctx, async (member, c) => {
  const text = String(c.text || '').trim();
  if (!text) return;
  await member.send({ content: fill(text, member.user, member.guild, member).slice(0, 2000), allowedMentions: { parse: [] } }).catch(() => {});   // closed DMs are fine
});

export default {
  id: 'welcomeDm',
  name: 'Welcome DM',
  description: 'Sends each new member a private message. Replies show up on the DMs page.',
  schema: [
    { key: 'text', label: 'Private message', type: 'markdown', variables: VARS, placeholder: 'Thanks for joining {server}!' },
    { key: 'waitScreening', label: 'Wait until they accept the server rules', type: 'boolean', default: false },
    { key: 'ignoreBots', label: 'Ignore bots joining', type: 'boolean', default: true },
  ],
  async start(context) {
    ctx = context; client = context.client;
    const safe = fn => (...a) => Promise.resolve(fn(...a)).catch(e => ctx?.log('welcomeDm error:', e.message));
    handlers = [[Events.GuildMemberAdd, safe(flow.onAdd)], [Events.GuildMemberUpdate, safe(flow.onUpdate)]];
    for (const [ev, fn] of handlers) client.on(ev, fn);
  },
  async stop() {
    for (const [ev, fn] of handlers) client?.off(ev, fn);
    handlers = []; flow.clear(); ctx = null; client = null;
  },
  getStatus: () => {
    const c = ctx?.config, bad = c && badChannelLink(c);
    return { running: !!ctx, error: c && !String(c.text || '').trim() ? 'Write the private message' : bad ? badChannelMsg(bad) : null };
  },
};
