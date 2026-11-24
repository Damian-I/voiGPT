import { PermissionFlagsBits } from 'discord.js';
import { num, parseTarget, reasonOf, reply, fetchMember, canModerate, logAction } from './util.js';

export default {
  name: 'ban',
  description: 'Ban a member',
  usage: '<@user|id> [reason]',
  adminOnly: true,
  slash: [
    { name: 'user', description: 'The member', type: 6, required: true },
    { name: 'reason', description: 'Reason', type: 3 },
  ],
  async run(msg, args, env) {
    const { id, rest } = parseTarget(args);
    if (!id) return env.usage(msg, 'ban');
    const target = await fetchMember(msg, id);
    const user = target?.user || await env.client.users.fetch(id).catch(() => null);
    if (!user) return reply(msg, 'I couldn’t find that user.');
    if (target) {
      const bad = canModerate(env, msg, target, PermissionFlagsBits.BanMembers);
      if (bad) return reply(msg, bad);
    } else if (!msg.guild.members.me.permissions.has(PermissionFlagsBits.BanMembers)) {
      return reply(msg, 'I need the Ban Members permission for that.');
    }
    await msg.guild.bans.create(user.id, { reason: reasonOf(rest), deleteMessageSeconds: num(env.config.banDeleteSeconds, 0, 0, 604800) });
    await reply(msg, `${user.tag} was banned — ${reasonOf(rest)}`);
    await logAction(env, msg, 'Ban', user, reasonOf(rest));
  },
};
