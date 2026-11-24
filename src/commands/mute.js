import { PermissionFlagsBits } from 'discord.js';
import { MAX_TIMEOUT_MS, num, parseDuration, parseTarget, prettyDuration, reasonOf, reply, fetchMember, canModerate, logAction } from './util.js';
import { addMute } from './muteStore.js';

export default {
  name: 'mute',
  description: 'Mute a member (optionally for a set time)',
  usage: '<@user|id> [duration: 10m, 2h, 1d] [reason]',
  adminOnly: true,
  slash: [
    { name: 'user', description: 'The member', type: 6, required: true },
    { name: 'duration', description: 'e.g. 10m, 2h, 1d', type: 3 },
    { name: 'reason', description: 'Reason', type: 3 },
  ],
  async run(msg, args, env) {
    const c = env.config;
    const { id, rest } = parseTarget(args);
    if (!id) return env.usage(msg, 'mute');
    const words = rest.split(/\s+/).filter(Boolean);
    let ms = 0, reason = words.join(' ');
    if (words[0] && parseDuration(words[0]) !== null) { ms = parseDuration(words[0]); reason = words.slice(1).join(' '); }
    if (ms === 0) ms = num(c.defaultMuteMinutes, 10, 1, 40320) * 60000;
    const max = num(c.maxMuteMinutes, 40320, 1, 40320) * 60000;
    if (ms > max) return reply(msg, `That mute is too long. The maximum here is ${prettyDuration(max)}.`);

    const target = await fetchMember(msg, id);
    if (!target) return reply(msg, 'I couldn’t find that member.');
    const role = c.muteMode === 'role';
    const bad = canModerate(env, msg, target, role ? PermissionFlagsBits.ManageRoles : PermissionFlagsBits.ModerateMembers);
    if (bad) return reply(msg, bad);

    if (role) {
      const muteRole = msg.guild.roles.cache.get(c.muteRole);
      if (!muteRole) return reply(msg, 'No mute role is configured. Pick one in the panel first.');
      if (muteRole.position >= msg.guild.members.me.roles.highest.position) return reply(msg, 'Move my role above the mute role.');
      await target.roles.add(muteRole, reason);
      addMute({ guildId: msg.guild.id, userId: target.id, roleId: muteRole.id, until: Date.now() + ms });
    } else {
      await target.timeout(Math.min(ms, MAX_TIMEOUT_MS), reason);
    }
    await reply(msg, `${target} muted for ${prettyDuration(ms)} — ${reasonOf(reason)}`);
    await logAction(env, msg, `Mute (${role ? 'role' : 'timeout'})`, target, `${prettyDuration(ms)} · ${reasonOf(reason)}`);
  },
};
