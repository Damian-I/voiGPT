import { EmbedBuilder } from 'discord.js';
import { parseTarget, reply } from './util.js';

export default {
  name: 'av',
  description: 'Show someone’s avatar enlarged',
  usage: '[@user]',
  slash: [{ name: 'user', description: 'Who (defaults to you)', type: 6 }],
  async run(msg, args, env) {
    const { id } = parseTarget(args);
    const user = id ? (msg.mentions.users.get(id) || await env.client.users.fetch(id).catch(() => null)) : msg.author;
    if (!user) return env.usage(msg, 'av');
    const url = user.displayAvatarURL({ size: 4096 });
    await reply(msg, null, new EmbedBuilder().setColor(0x5865f2).setTitle(`${user.tag}’s avatar`).setImage(url).setURL(url));
  },
};
