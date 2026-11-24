import { PermissionFlagsBits } from 'discord.js';
import { parseTarget, reasonOf, reply, logAction } from './util.js';

export default {
  name: 'unban',
  description: 'Unban a user by ID',
  usage: '<userId> [reason]',
  adminOnly: true,
  slash: [
    { name: 'user_id', description: 'User ID to unban', type: 3, required: true },
    { name: 'reason', description: 'Reason', type: 3 },
  ],
  async run(msg, args, env) {
    const { id, rest } = parseTarget(args);
    if (!/^\d{17,20}$/.test(id || '')) return env.usage(msg, 'unban');
    if (!msg.guild.members.me.permissions.has(PermissionFlagsBits.BanMembers)) return reply(msg, 'I need the Ban Members permission for that.');
    const ban = await msg.guild.bans.fetch(id).catch(() => null);
    if (!ban) return reply(msg, 'That user isn’t banned.');
    await msg.guild.bans.remove(id, reasonOf(rest));
    await reply(msg, `${ban.user.tag} was unbanned — ${reasonOf(rest)}`);
    await logAction(env, msg, 'Unban', ban.user, reasonOf(rest));
  },
};
