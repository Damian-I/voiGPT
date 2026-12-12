// The Social Hub embed. It has no event handlers: the social command and the panel action post it.
import { EmbedBuilder } from 'discord.js';
import { getModuleConfig } from '../config.js';

let ctx = null;

const link = (emoji, label, url, note = '') => ({ emoji, label, url, note });
const clean = s => String(s ?? '').trim();

// The description text for a config. Sections without a valid link are left out.
export function hubText(c) {
  const parts = [];
  if (clean(c.title)) parts.push(`## ${clean(c.title)}`);
  for (const s of Array.isArray(c.sections) ? c.sections : []) {
    const lines = (Array.isArray(s?.links) ? s.links : [])
      .filter(l => clean(l?.label) && /^https?:\/\/\S+$/i.test(clean(l?.url)))
      .map(l => `> ${clean(l.emoji)} [**${clean(l.label).replace(/[[\]]/g, '')}**](${clean(l.url).replace(/\)/g, '%29')})${clean(l.note) ? ` — ${clean(l.note)}` : ''}`);
    if (lines.length) parts.push([clean(s.heading) && `### ${clean(s.heading)}`, ...lines].filter(Boolean).join('\n'));
  }
  if (clean(c.footer)) parts.push(clean(c.footer));
  return parts.join('\n\n');
}

export function hubEmbed(c) {
  const text = hubText(c).slice(0, 4096);
  if (!text) return null;
  const embed = new EmbedBuilder().setDescription(text);
  if (/^#?[0-9a-f]{6}$/i.test(c.embedColor || '')) embed.setColor(parseInt(c.embedColor.replace('#', ''), 16));
  return embed;
}

const socialHub = {
  id: 'socialHub',
  name: 'Social Hub',
  alwaysOn: true,
  description: 'An embed with your links. Members show it with the social command (rename it on the Commands page). Admins and response managers can also use "social add" and "social remove".',
  schema: [
    { key: 'title', label: 'Title', type: 'emoji', default: "voiww's Social Hub" },
    {
      key: 'sections', label: 'Sections', type: 'list', addLabel: '+ Add section',
      default: [
        { heading: '🎥 Main Content & Streams', links: [
          link('▶️', 'YouTube Channel', 'https://www.youtube.com/@voiww', 'Longform & Shorts'),
          link('🟣', 'Twitch Livestreams', 'https://www.twitch.tv/voiww', 'Live Gameplay'),
        ] },
        { heading: '📱 Short Clips & Socials', links: [
          link('🎵', 'TikTok', 'https://www.tiktok.com/@ttv.voiww'),
          link('✖️', 'X (Twitter)', 'https://x.com/voiww'),
        ] },
      ],
      fields: [
        { key: 'heading', label: 'Heading', type: 'emoji' },
        {
          key: 'links', label: 'Links', type: 'list', addLabel: '+ Add link', default: [],
          fields: [
            { key: 'emoji', label: 'Icon', type: 'emoji' },
            { key: 'label', label: 'Name', type: 'text', placeholder: 'Instagram' },
            { key: 'url', label: 'Link', type: 'text', placeholder: 'https://…' },
            { key: 'note', label: 'Note (optional)', type: 'text' },
          ],
        },
      ],
    },
    { key: 'footer', label: 'Bottom line', type: 'emoji', default: "🔔 *Don't forget to drop a follow and turn on bell notifications!*" },
    { key: 'embedColor', label: 'Embed colour', type: 'color', default: '#5b8def' },
    { key: 'channelId', label: 'Channel for the "Post" button', type: 'channel' },
  ],
  actions: [{ id: 'post', label: 'Post to channel' }],
  async runAction() {
    const c = ctx && getModuleConfig(socialHub, ctx.guildId);
    const ch = c && ctx.client.channels.cache.get(c.channelId);
    if (!ch?.isTextBased()) throw new Error('Pick a channel and Save first');
    const embed = hubEmbed(c);
    if (!embed) throw new Error('Add at least one link and Save first');
    await ch.send({ embeds: [embed], allowedMentions: { parse: [] } });
    return `Posted to #${ch.name}`;
  },
  async start(context) { ctx = context; },
  async stop() { ctx = null; },
  getStatus: () => ({ running: true, error: null }),
};

export default socialHub;
