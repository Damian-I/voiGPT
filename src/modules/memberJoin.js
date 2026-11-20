import { Events } from 'discord.js';
import { createGreeter, fill, greetingSchema, VARS } from './greetings.js';

const greet = createGreeter();
const pending = new Set();   // members waiting to pass rules screening
let ctx = null;
let client = null;
let handlers = [];

async function onJoin(member) {
  const c = ctx?.config;
  if (!c) return;
  if (member.user.bot && c.ignoreBots) return;
  if (c.autoRole) member.roles.add(c.autoRole).catch(e => ctx?.log('memberJoin auto-role failed:', e.message));
  if (c.dm && String(c.dmText || '').trim()) {
    member.send({ content: fill(c.dmText, member.user, member.guild, member).slice(0, 2000), allowedMentions: { parse: [] } }).catch(() => {});
  }
  if (c.waitScreening && member.pending) { pending.add(member.id); return; }
  await greet(ctx, member.guild, member.user, member);
}

async function onUpdate(_old, now) {
  if (pending.has(now.id) && !now.pending) {
    pending.delete(now.id);
    await greet(ctx, now.guild, now.user, now);
  }
}

export default {
  id: 'memberJoin',
  name: 'Member Joins',
  description: 'Greets new members with a message and embed, and can give them a starter role.',
  schema: [
    ...greetingSchema('Welcome channel', [
      { text: 'Welcome to **{server}**, {user}! You are member {memberCountOrdinal}. 🎉' },
      { text: '{user} just landed. Say hi!' },
    ]),
    { type: 'heading', label: 'Extras' },
    { key: 'autoRole', label: 'Role to give on join (optional)', type: 'role' },
    { key: 'waitScreening', label: 'Wait until they accept the server rules before greeting', type: 'boolean', default: false },
    { key: 'ignoreBots', label: 'Ignore bots joining', type: 'boolean', default: true },
    { key: 'dm', label: 'Also send them a private message', type: 'boolean', default: false },
    { key: 'dmText', label: 'Private message', type: 'markdown', variables: VARS, placeholder: 'Thanks for joining {server}!' },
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
    handlers = [[Events.GuildMemberAdd, safe(onJoin)], [Events.GuildMemberUpdate, safe(onUpdate)]];
    for (const [ev, fn] of handlers) client.on(ev, fn);
  },
  async stop() {
    for (const [ev, fn] of handlers) client?.off(ev, fn);
    handlers = []; pending.clear(); ctx = null; client = null;
  },
  getStatus: () => ({ running: !!ctx, error: ctx && !ctx.config.channelId ? 'Pick a welcome channel (the role and private message still work without one)' : null }),
};
