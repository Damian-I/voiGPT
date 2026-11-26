import fs from 'node:fs';
import path from 'node:path';
import { Events, EmbedBuilder } from 'discord.js';

const FILE = path.join(process.env.DATA_DIR || './data', 'starboard.json');
let ctx = null;
let client = null;
let posts = {};            // original message id -> starboard message id
const chain = new Map();   // per-message queue so quick reactions don't create duplicate posts

const fileFor = () => path.join(process.env.DATA_DIR || './data', ctx?.guildId ? `starboard.${ctx.guildId}.json` : 'starboard.json');   // one file per server
const load = () => { for (const f of [fileFor(), FILE]) { try { posts = JSON.parse(fs.readFileSync(f, 'utf8')); return; } catch { /* try the next one */ } } posts = {}; };
const save = () => fs.writeFileSync(fileFor(), JSON.stringify(posts));

// The picker writes a Discord token (<:name:id>), but older configs hold a bare name or ID.
const emojiKey = raw => /(\d{17,20})/.exec(String(raw || ''))?.[1] || String(raw || '').replace(/\uFE0F/g, '').trim();

function buildEmbed(msg) {
  const imgAttachment = msg.attachments.find(a => a.contentType?.startsWith('image/'));
  const imgEmbed = msg.embeds.find(e => e.image || e.type === 'image');
  const imageUrl = imgAttachment?.url ?? imgEmbed?.image?.url ?? (imgEmbed?.type === 'image' ? imgEmbed.url : null);

  const embed = new EmbedBuilder()
    .setColor(0xffac33)
    .setAuthor({ name: msg.member?.displayName ?? msg.author.username, iconURL: msg.author.displayAvatarURL() })
    .setDescription(msg.content || null)
    .addFields({ name: 'Source', value: `[Jump to message](${msg.url})` })
    .setTimestamp(msg.createdAt);
  if (imageUrl) embed.setImage(imageUrl);

  const others = msg.attachments.filter(a => a.url !== imageUrl);
  if (others.size) embed.addFields({ name: 'Attachments', value: others.map(a => `[${a.name}](${a.url})`).join('\n').slice(0, 1024) });
  return embed;
}

async function handle(reaction) {
  const c = ctx?.config;
  if (!c || !c.channelId) return;
  if (reaction.partial) reaction = await reaction.fetch();
  let msg = reaction.message;
  if (msg.partial) msg = await msg.fetch();

  const e = reaction.emoji;
  const want = emojiKey(c.emoji);
  if (![emojiKey(e.name), emojiKey(e.id)].includes(want)) return;
  if (!msg.guild || msg.channelId === c.channelId || msg.channel.nsfw) return;
  const sb = msg.guild.channels.cache.get(c.channelId);
  if (!sb?.isTextBased()) return;

  let count = reaction.count;
  if (c.ignoreSelf) {
    const users = await reaction.users.fetch();
    count = users.filter(u => u.id !== msg.author.id).size;
  }
  const header = `${e.toString()} **${count}** | ${msg.channel}`;

  const existing = posts[msg.id];
  if (existing) {
    const post = await sb.messages.fetch(existing).catch(() => null);
    if (!post) return; // starboard post was deleted by a mod: don't repost it
    if (count < 1) { await post.delete().catch(() => {}); delete posts[msg.id]; save(); }
    else await post.edit({ content: header });
    return;
  }
  if (count < Number(c.threshold)) return;

  const sent = await sb.send({ content: header, embeds: [buildEmbed(msg)] });
  posts[msg.id] = sent.id;
  save();
  ctx.log(`Starboard: posted message ${msg.id} with ${count}`);
}

function run(reaction) {
  const id = reaction.message.id;
  const p = (chain.get(id) || Promise.resolve())
    .then(() => handle(reaction))
    .catch(err => ctx?.log('starboard error:', err.message));
  chain.set(id, p);
  p.finally(() => { if (chain.get(id) === p) chain.delete(id); });
}

export default {
  id: 'starboard',
  name: 'Starboard',
  description: 'Reposts messages that collect enough star reactions into a chosen channel.',
  schema: [
    { key: 'channelId', label: 'Starboard channel', type: 'channel' },
    { key: 'emoji', label: 'Reaction emoji (or custom emoji name/ID)', type: 'emoji', default: '⭐', placeholder: '⭐ or <:name:id>' },
    { key: 'threshold', label: 'Reactions needed', type: 'number', default: 3 },
    { key: 'ignoreSelf', label: "Don't count the author's own reaction", type: 'boolean', default: true },
  ],
  async start(context) {
    ctx = context; client = context.client; load();
    client.on(Events.MessageReactionAdd, run);
    client.on(Events.MessageReactionRemove, run);
  },
  async stop() {
    client?.off(Events.MessageReactionAdd, run);
    client?.off(Events.MessageReactionRemove, run);
    ctx = null; client = null;
  },
  getStatus: () => ({ running: !!ctx, error: ctx && !ctx.config.channelId ? 'Pick a starboard channel' : null }),
};
