import { EmbedBuilder } from 'discord.js';
import { parseTarget, reply } from './util.js';

const SERVER = /^(server|guild|local|s)$/i;
const REGULAR = /^(regular|global|default|main|user|r)$/i;

// ?av [@user] [regular|server]   (the word can come before or after the user)
export function parseAvArgs(args) {
  let kind = null;
  const rest = String(args || '').trim().split(/\s+/).filter(Boolean).filter(w => {
    if (SERVER.test(w)) { kind = 'server'; return false; }
    if (REGULAR.test(w)) { kind = 'regular'; return false; }
    return true;
  }).join(' ');
  return { kind, id: parseTarget(rest).id };
}

export default {
  name: 'av',
  description: 'Show someone’s avatar enlarged (server profile picture or regular)',
  usage: '[@user] [regular|server]',
  slash: [
    { name: 'user', description: 'Who (defaults to you)', type: 6 },
    { name: 'type', description: 'Which picture (defaults to server profile)', type: 3, choices: [{ name: 'Regular', value: 'regular' }, { name: 'Server profile', value: 'server' }] },
  ],
  async run(msg, args, env) {
    const { kind, id } = parseAvArgs(args);
    const user = id ? (msg.mentions.users.get(id) || await env.client.users.fetch(id).catch(() => null)) : msg.author;
    if (!user) return env.usage(msg, 'av');
    const member = user.id === msg.author.id && msg.member
      ? msg.member
      : (msg.mentions.members?.get(user.id) || await msg.guild.members.fetch(user.id).catch(() => null));
    const regular = user.displayAvatarURL({ size: 4096 });
    const server = member?.avatar ? member.avatarURL({ size: 4096 }) : null;   // only set when they have a server profile picture

    const wantServer = kind !== 'regular';
    const url = wantServer && server ? server : regular;
    const embed = new EmbedBuilder().setColor(0x5865f2).setImage(url).setURL(url)
      .setTitle(`${user.tag}’s ${wantServer && server ? 'server profile picture' : 'avatar'}`);
    if (kind === 'server' && !server) embed.setFooter({ text: 'No server profile picture, showing the regular one' });
    else if (wantServer && server && !kind) embed.setFooter({ text: `Also has a regular avatar: ${env.prefix()}av @user regular` });
    await reply(msg, null, embed);
  },
};
