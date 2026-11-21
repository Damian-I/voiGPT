import { Events, PermissionFlagsBits } from 'discord.js';
import { joinFlow } from './joinFlow.js';

let ctx = null;
let client = null;
let handlers = [];
const flow = joinFlow(() => ctx, async (member, c) => {
  if (!c.roleId) return;
  await member.roles.add(c.roleId).catch(e => ctx?.log('autoRole failed:', e.message));
});

export default {
  id: 'autoRole',
  name: 'Auto Role',
  description: 'Gives new members a role as soon as they join, or once they accept the server rules.',
  schema: [
    { key: 'roleId', label: 'Role to give', type: 'role' },
    { key: 'waitScreening', label: 'Wait until they accept the server rules', type: 'boolean', default: false },
    { key: 'ignoreBots', label: 'Ignore bots joining', type: 'boolean', default: true },
  ],
  actions: [{ id: 'check', label: 'Check I can give this role' }],
  async runAction() {
    const id = ctx?.config.roleId;
    const guild = id && [...client.guilds.cache.values()].find(g => g.roles.cache.has(id));
    if (!guild) throw new Error('Pick a role and Save first');
    const role = guild.roles.cache.get(id), me = guild.members.me;
    if (!me.permissions.has(PermissionFlagsBits.ManageRoles)) throw new Error('The bot needs the Manage Roles permission');
    if (role.position >= me.roles.highest.position) throw new Error(`Move the bot's role above "${role.name}" in Server Settings > Roles`);
    return `All good: the bot can give "${role.name}"`;
  },
  async start(context) {
    ctx = context; client = context.client;
    const safe = fn => (...a) => Promise.resolve(fn(...a)).catch(e => ctx?.log('autoRole error:', e.message));
    handlers = [[Events.GuildMemberAdd, safe(flow.onAdd)], [Events.GuildMemberUpdate, safe(flow.onUpdate)]];
    for (const [ev, fn] of handlers) client.on(ev, fn);
  },
  async stop() {
    for (const [ev, fn] of handlers) client?.off(ev, fn);
    handlers = []; flow.clear(); ctx = null; client = null;
  },
  getStatus: () => ({ running: !!ctx, error: ctx && !ctx.config.roleId ? 'Pick a role to give' : null }),
};
