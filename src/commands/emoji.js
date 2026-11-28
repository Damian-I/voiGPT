import { EmbedBuilder } from 'discord.js';

const CUSTOM = /<(a?):(\w{2,32}):(\d{17,20})>/g;
const PIC = String.raw`\p{Extended_Pictographic}(?:\uFE0F|[\u{1F3FB}-\u{1F3FF}])?`;
const UNICODE = new RegExp(String.raw`\p{Regional_Indicator}{2}|${PIC}(?:\u200D${PIC})*`, 'gu');
const MAX = 3;

// Twemoji's file name for a Unicode emoji: its code points in hex, joined by "-" (FE0F is dropped unless it is a ZWJ sequence).
const twemojiName = s => {
  const cps = [...s].map(c => c.codePointAt(0).toString(16));
  return (s.includes('\u200d') ? cps : cps.filter(c => c !== 'fe0f')).join('-');
};

// Every emoji in the text, in order: custom server emoji (static or animated) and ordinary Unicode ones.
export function findEmoji(text) {
  const found = [];
  const t = String(text || '');
  for (const m of t.matchAll(CUSTOM)) found.push({ at: m.index, custom: true, animated: !!m[1], name: m[2], id: m[3] });
  const rest = t.replace(CUSTOM, m => ' '.repeat(m.length));   // so the digits inside <:name:id> are never read as emoji
  for (const m of rest.matchAll(UNICODE)) found.push({ at: m.index, custom: false, char: m[0] });
  return found.sort((a, b) => a.at - b.at);
}

export default {
  name: 'emoji',
  description: 'Enlarge an emoji (server emoji, including animated ones)',
  usage: '<emoji> [more emoji]',
  slash: [{ name: 'emoji', description: 'The emoji to enlarge', type: 3, required: true }],
  async run(msg, args, env) {
    const list = findEmoji(args).slice(0, MAX);
    if (!list.length) return env.usage(msg, 'emoji');
    const embeds = list.map(e => {
      if (e.custom) {
        const url = `https://cdn.discordapp.com/emojis/${e.id}.${e.animated ? 'gif' : 'png'}?size=512`;
        const alt = `https://cdn.discordapp.com/emojis/${e.id}.webp?size=512${e.animated ? '&animated=true' : ''}`;
        return new EmbedBuilder().setColor(0x5865f2).setTitle(`:${e.name}:`).setURL(url).setImage(url)
          .setDescription(`${e.animated ? 'Animated' : 'Static'} · [${e.animated ? 'gif' : 'png'}](${url}) · [webp](${alt})`)
          .setFooter({ text: `ID ${e.id}` });
      }
      const url = `https://cdn.jsdelivr.net/gh/jdecked/twemoji@latest/assets/72x72/${twemojiName(e.char)}.png`;
      return new EmbedBuilder().setColor(0x5865f2).setTitle(e.char).setImage(url).setFooter({ text: 'Standard emoji (Twemoji artwork)' });
    });
    await msg.reply({ embeds, allowedMentions: { parse: [] } }).catch(() => null);
  },
};
