import { PermissionFlagsBits } from 'discord.js';
import { parseTarget, reasonOf, reply, fetchMember, canModerate, logAction } from './util.js';
import { clearMutes } from './muteStore.js';

export default {
  name: 'unmute',
  description: 'Unmute a member',
  usage: '<@user|id> [reason]',
  adminOnly: true,
  slash: [
    { name: 'user', description: 'The member', type: 6, required: true },
    { name: 'reason', description: 'Reason', type: 3 },
  ],
  async run(msg, args, env) {
    const c = env.config;
    const { id, rest } = parseTarget(args);
    if (!id) return env.usage(msg, 'unmute');
    const target = await fetchMember(msg, id);
    if (!target) return reply(msg, 'I couldn’t find that member.');
    const role = c.muteMode === 'role';
    const bad = canModerate(env, msg, target, role ? PermissionFlagsBits.ManageRoles : PermissionFlagsBits.ModerateMembers);
    if (bad) return reply(msg, bad);
    const muteRole = msg.guild.roles.cache.get(c.muteRole);
    if (role && muteRole) await target.roles.remove(muteRole, reasonOf(rest)).catch(() => {});
    else await target.timeout(null, reasonOf(rest)).catch(() => {});
    clearMutes(msg.guild.id, target.id);
    await reply(msg, `${target} unmuted — ${reasonOf(rest)}`);
    await logAction(env, msg, 'Unmute', target, reasonOf(rest));
  },
};
