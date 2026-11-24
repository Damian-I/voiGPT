import { PermissionFlagsBits } from 'discord.js';
import { parseTarget, reasonOf, reply, fetchMember, canModerate, logAction } from './util.js';

export default {
  name: 'kick',
  description: 'Kick a member',
  usage: '<@user|id> [reason]',
  adminOnly: true,
  slash: [
    { name: 'user', description: 'The member', type: 6, required: true },
    { name: 'reason', description: 'Reason', type: 3 },
  ],
  async run(msg, args, env) {
    const { id, rest } = parseTarget(args);
    if (!id) return env.usage(msg, 'kick');
    const target = await fetchMember(msg, id);
    if (!target) return reply(msg, 'I couldn’t find that member.');
    const bad = canModerate(env, msg, target, PermissionFlagsBits.KickMembers);
    if (bad) return reply(msg, bad);
    await target.kick(reasonOf(rest));
    await reply(msg, `${target.user.tag} was kicked — ${reasonOf(rest)}`);
    await logAction(env, msg, 'Kick', target.user, reasonOf(rest));
  },
};
