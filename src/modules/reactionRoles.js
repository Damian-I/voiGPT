import { Events } from 'discord.js';

let ctx = null;
let client = null;
let status = { running: false, error: null };

const strip = s => String(s || '').replace(/\uFE0F/g, '').trim();
const LINK = /discord(?:app)?\.com\/channels\/(\d+)\/(\d+)\/(\d+)/;

function parseRules(c) {
  const rows = Array.isArray(c.rules) ? c.rules : [];
  const rules = [];
  for (const r of rows) {
    const m = LINK.exec(r.messageLink || '');
    const raw = String(r.emoji || '').trim();
    if (!m || !r.roleId || !raw) continue;
    const customId = raw.includes(':') ? /(\d{17,20})/.exec(raw)?.[1] : null;
    rules.push({ guildId: m[1], channelId: m[2], messageId: m[3], roleId: r.roleId, key: customId ?? strip(raw), react: raw });
  }
  return { rules, bad: rows.length - rules.length };
}

const emojiKey = e => e.id ?? strip(e.name);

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
  status.error = err || (bad ? `${bad} row(s) are incomplete or have an invalid message link` : null);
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
  if (ctx.config.exclusive) {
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
  description: 'Members get a role by reacting to a message and lose it when they remove the reaction.',
  schema: [
    {
      key: 'rules', label: 'Reaction rules', type: 'list',
      fields: [
        { key: 'messageLink', label: 'Message link', type: 'text', placeholder: 'Right-click message > Copy Message Link' },
        { key: 'emoji', label: 'Emoji', type: 'text', placeholder: '😀 or a custom emoji' },
        { key: 'roleId', label: 'Role', type: 'role' },
      ],
    },
    { key: 'exclusive', label: 'Only one role per message (reacting swaps roles)', type: 'boolean', default: false },
  ],
  async start(context) {
    ctx = context; client = context.client;
    const { rules, bad } = parseRules(ctx.config);
    status = { running: true, error: bad ? `${bad} row(s) are incomplete or have an invalid message link` : null };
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
