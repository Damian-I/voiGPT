import { Events } from 'discord.js';

let ctx = null;
let client = null;
let status = { running: false, error: null };

const strip = s => String(s || '').replace(/\uFE0F/g, '').trim();
const LINK = /discord(?:app)?\.com\/channels\/(\d+)\/(\d+)\/(\d+)/;
const emojiKey = e => e.id ?? strip(e.name);

// messages: [{ link, swap, pairs: [{ emoji, roleId }] }]  ->  one flat rule per emoji, each knowing if its message swaps roles
function parseRules(c) {
  const groups = Array.isArray(c.messages) ? c.messages : [];
  const rules = [];
  let bad = 0;
  for (const g of groups) {
    const m = LINK.exec(g?.link || '');
    if (!m) { bad++; continue; }
    for (const p of Array.isArray(g.pairs) ? g.pairs : []) {
      const raw = String(p?.emoji || '').trim();
      if (!raw || !p?.roleId) { bad++; continue; }
      const customId = raw.includes(':') ? /(\d{17,20})/.exec(raw)?.[1] : null;
      rules.push({ guildId: m[1], channelId: m[2], messageId: m[3], roleId: p.roleId, key: customId ?? strip(raw), react: raw, swap: !!g.swap });
    }
  }
  // if two entries point at the same message and disagree, "only one role" wins
  const swapping = new Set(rules.filter(r => r.swap).map(r => r.messageId));
  for (const r of rules) r.swap = swapping.has(r.messageId);
  return { rules, bad };
}

const badText = bad => `${bad} ${bad === 1 ? 'entry is' : 'entries are'} incomplete or ${bad === 1 ? 'has' : 'have'} an invalid message link`;

async function syncReactions(rules, bad) {
  let err = null;
  for (const r of rules) {
    try {
      const ch = await client.channels.fetch(r.channelId);
      const msg = await ch.messages.fetch(r.messageId);
      const mine = msg.reactions.cache.find(x => emojiKey(x.emoji) === r.key)?.me;
      if (!mine) await msg.react(r.react);
    } catch (e) {
      err ||= `Could not add reaction to message ${r.messageId}: ${e.message}`;
    }
  }
  status.error = err || (bad ? badText(bad) : null);
}

async function onReaction(reaction, user, add) {
  if (user.bot || !ctx) return;
  const rules = parseRules(ctx.config).rules.filter(r => r.messageId === reaction.message.id);
  if (!rules.length) return;
  if (reaction.partial) reaction = await reaction.fetch();

  const rule = rules.find(r => r.key === emojiKey(reaction.emoji));
  if (!rule) return;
  const guild = client.guilds.cache.get(rule.guildId);
  const role = guild?.roles.cache.get(rule.roleId);
  if (!role) return;
  const member = await guild.members.fetch(user.id).catch(() => null);
  if (!member) return;

  if (!add) { await member.roles.remove(role); return; }

  await member.roles.add(role);
  if (rule.swap) {
    for (const other of rules.filter(r => r !== rule && r.roleId !== rule.roleId)) {
      if (member.roles.cache.has(other.roleId)) await member.roles.remove(other.roleId);
      await reaction.message.reactions.cache.find(x => emojiKey(x.emoji) === other.key)?.users.remove(user.id).catch(() => {});
    }
  }
}

const onAdd = (r, u) => onReaction(r, u, true).catch(e => ctx?.log('reactionRoles error:', e.message));
const onRemove = (r, u) => onReaction(r, u, false).catch(e => ctx?.log('reactionRoles error:', e.message));

export default {
  id: 'reactionRoles',
  name: 'Reaction Roles',
  description: 'Members get a role by reacting to a message and lose it when they remove the reaction. Add one entry per message, with as many emoji and roles as you like.',
  schema: [
    {
      key: 'messages', label: 'Messages', type: 'list', default: [],
      fields: [
        { key: 'link', label: 'Message link', wide: true, type: 'text', placeholder: 'Right-click the message > Copy Message Link' },
        { key: 'swap', label: 'Only one role from this message (reacting swaps roles)', type: 'boolean', default: false },
        {
          key: 'pairs', label: 'Emoji and role', type: 'list', inline: true, addLabel: '+ Add emoji and role', default: [{}],
          fields: [
            { key: 'emoji', label: 'Emoji', type: 'emoji', placeholder: '😀 or <:name:id>' },
            { key: 'roleId', label: 'Role', type: 'role' },
          ],
        },
      ],
    },
  ],
  async start(context) {
    ctx = context; client = context.client;
    const { rules, bad } = parseRules(ctx.config);
    status = { running: true, error: bad ? badText(bad) : null };
    client.on(Events.MessageReactionAdd, onAdd);
    client.on(Events.MessageReactionRemove, onRemove);
    syncReactions(rules, bad); // runs in the background
  },
  async stop() {
    client?.off(Events.MessageReactionAdd, onAdd);
    client?.off(Events.MessageReactionRemove, onRemove);
    ctx = null; client = null; status = { running: false, error: null };
  },
  getStatus: () => status,
};
