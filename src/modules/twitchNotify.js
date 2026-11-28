import fs from 'node:fs';
import path from 'node:path';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { getModuleConfig } from '../config.js';
import { getStreams, getUsers, parseLogin, credsFrom } from '../twitch.js';
import { serverVars } from '../variables.js';
import twitchLive from './twitchLive.js';

const DIR = process.env.DATA_DIR || './data';
const fileFor = () => path.join(DIR, ctx?.guildId ? `twitchNotify.${ctx.guildId}.json` : 'twitchNotify.json');   // one state file per server
const PURPLE = 0x9146ff;
let ctx = null;
let timer = null;
let state = {};            // login -> { streamId, channelId, messageId, misses }
let status = { running: false, live: false, title: '', lastCheck: null, error: null };

const load = () => {
  for (const f of [fileFor(), path.join(DIR, 'twitchNotify.json')]) { try { state = JSON.parse(fs.readFileSync(f, 'utf8')) || {}; return; } catch { /* try the next file */ } }
  state = {};
};
function save() {
  try { const f = fileFor(); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.tmp', JSON.stringify(state)); fs.renameSync(f + '.tmp', f); }
  catch (e) { ctx?.log('twitchNotify: could not save state:', e.message); }
}

const VARS = [
  { key: 'streamer', label: 'Streamer', sample: 'YourChannel' },
  { key: 'title', label: 'Stream title', sample: 'Playing with viewers!' },
  { key: 'game', label: 'Game', sample: 'Just Chatting' },
  { key: 'viewers', label: 'Viewers', sample: '123' },
  { key: 'url', label: 'Channel link', sample: 'https://twitch.tv/yourchannel' },
];

const ESC = new Set(['streamer', 'title', 'game']);   // only these come from outside; server variables are used as typed
const escMd = s => String(s ?? '').replace(/([\\*_~`|>])/g, '\\$1');
function fill(tpl, vars, raw = false) {
  const e = raw ? s => String(s ?? '') : escMd;
  return String(tpl || '').replace(/\{(\w+)\}/g, (m, k) => (k in vars ? (ESC.has(k) ? e(vars[k]) : String(vars[k])) : m));
}

function streamersOf(c) {
  const seen = new Set();
  return (Array.isArray(c.streamers) ? c.streamers : [])
    .map(row => ({ login: parseLogin(row?.name), row: row || {} }))
    .filter(x => x.login && !seen.has(x.login) && seen.add(x.login));
}
const credsOf = c => credsFrom(c, getModuleConfig(twitchLive));

// Builds the message: text above, a Streamcord-style embed, and a "Watch stream" link button at the bottom.
function buildPayload(row, stream, user, login) {
  const display = stream.user_name || user?.display_name || login;
  const url = `https://twitch.tv/${login}`;
  const vars = { ...serverVars(ctx?.guildId), streamer: display, title: stream.title || '', game: stream.game_name || '', viewers: stream.viewer_count ?? 0, url };

  let content = fill(row.message, vars).trim();
  const allowedMentions = { parse: [] };
  const pings = [];
  if (row.pingEveryone) { pings.push('@everyone'); allowedMentions.parse.push('everyone'); }
  const roles = [...new Set([...(Array.isArray(row.pingRoles) ? row.pingRoles.map(r => r?.roleId) : []), row.pingRole].filter(Boolean))].slice(0, 20);
  if (roles.length) { pings.push(...roles.map(id => `<@&${id}>`)); allowedMentions.roles = roles; }
  if (pings.length) content = (content + ' ' + pings.join(' ')).trim();   // "LIVE NOW @role"

  const on = k => row[k] !== false;   // every embed section can be switched off per channel; saved rows without the setting keep it on
  const hex = /^#?[0-9a-f]{6}$/i.test(row.embedColor || '') ? parseInt(String(row.embedColor).replace('#', ''), 16) : PURPLE;
  const embed = new EmbedBuilder().setColor(hex).setURL(url);
  if (on('showAuthor')) embed.setAuthor({ name: `${display} is now live on Twitch!`, iconURL: user?.profile_image_url || undefined, url });
  const title = on('showTitle') ? fill(row.embedTitle || '{title}', vars, true).slice(0, 256) : '';
  const desc = fill(row.embedDesc, vars).slice(0, 4096);
  if (title) embed.setTitle(title);
  if (desc) embed.setDescription(desc);
  const fields = [];
  if (on('showGame')) fields.push({ name: 'Game', value: String(stream.game_name || 'Unknown').slice(0, 1024), inline: true });
  if (on('showViewers')) fields.push({ name: 'Viewers', value: String(stream.viewer_count ?? 0), inline: true });
  if (fields.length) embed.addFields(fields);
  if (on('showFooter')) {
    embed.setFooter({ text: 'twitch.tv' });
    if (stream.started_at) embed.setTimestamp(new Date(stream.started_at));
  }
  if (on('showPreview') && stream.thumbnail_url) embed.setImage(stream.thumbnail_url.replace('{width}', '1280').replace('{height}', '720') + `?t=${Date.now()}`);

  const hasEmbed = on('showAuthor') || title || desc || fields.length || on('showFooter') || (on('showPreview') && stream.thumbnail_url);
  const components = on('showButton')
    ? [new ActionRowBuilder().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(url).setLabel(String(row.buttonLabel || 'Watch Stream').slice(0, 80)))]
    : [];
  if (!content && !hasEmbed && !components.length) content = url;   // Discord rejects an empty message
  return { content: content.slice(0, 2000) || undefined, embeds: hasEmbed ? [embed] : [], components, allowedMentions };
}

const channelFor = (c, row) => ctx.client.channels.cache.get(row.channelId || c.channelId);

async function notify(c, login, row, stream) {
  const ch = channelFor(c, row);
  if (!ch?.isTextBased()) throw new Error('Pick a Discord channel to post in');
  const user = (await getUsers(credsOf(c), [login]).catch(() => new Map())).get(login);
  const sent = await ch.send(buildPayload(row, stream, user, login));
  state[login].channelId = ch.id; state[login].messageId = sent.id;
}

async function check() {
  const me = ctx, c = me?.config;
  if (!c) return;
  try {
    const list = streamersOf(c);
    const streams = await getStreams(credsOf(c), list.map(x => x.login));
    if (ctx !== me) return;
    let first = null;
    for (const { login, row } of list) {
      const s = streams.get(login);
      const st = (state[login] ||= {});
      if (s) {
        first ||= s;
        st.misses = 0;
        if (st.streamId !== s.id) {
          st.streamId = s.id; save();   // remember first, so a failed send never turns into a spam loop
          await notify(c, login, row, s).catch(e => { status.error = e.message; me.log(`twitchNotify: could not post for ${login}:`, e.message); });
          save();
        }
      } else if (st.streamId) {
        st.misses = (st.misses || 0) + 1;   // ignore a single missed poll so a brief drop doesn't repost
        if (st.misses >= 2) {
          if (c.deleteWhenOffline && st.messageId) await me.client.channels.cache.get(st.channelId)?.messages.delete(st.messageId).catch(() => {});
          state[login] = {}; save();
        }
      }
    }
    status = { ...status, live: !!first, title: first?.title || '', error: status.error && status.error.startsWith('Pick') ? status.error : null };
  } catch (e) {
    status.error = e.message;
    ctx?.log('twitchNotify error:', e.message);
  }
  status.lastCheck = new Date().toISOString();
}

export default {
  id: 'twitchNotify',
  name: 'Twitch Notifications',
  description: 'Posts a message with a stream embed and a "Watch stream" button when one of your Twitch channels goes live. Each channel can have its own message. Credentials left blank use the Twitch Live Indicator\'s.',
  schema: [
    { key: 'channelId', label: 'Discord channel for notifications', type: 'channel' },
    { key: 'deleteWhenOffline', label: 'Delete the notification when the stream ends', type: 'boolean', default: false },
    { key: 'clientId', label: 'Twitch Client ID (blank = use the Live Indicator\'s)', type: 'text' },
    { key: 'clientSecret', label: 'Twitch Client Secret (blank = use the Live Indicator\'s)', type: 'password' },
    { key: 'pollSeconds', label: 'Check interval (seconds)', type: 'number', default: 60 },
    {
      key: 'streamers', label: 'Twitch channels', type: 'list', picker: true, labelKey: 'name', noneLabel: 'New channel', addLabel: '+ Add channel', default: [],
      help: 'Pick a channel from the dropdown to edit its message. Each channel has its own text, embed and optional ping.',
      fields: [
        { key: 'name', label: 'Twitch channel (login name or twitch.tv link)', type: 'text', placeholder: 'yourchannel' },
        { key: 'channelId', label: 'Post in (blank = the default channel above)', type: 'channel' },

        { label: 'Message', type: 'heading' },
        { key: 'message', label: 'Text above the embed', type: 'markdown', variables: VARS, channels: true, default: 'LIVE NOW', placeholder: 'LIVE NOW' },
        { key: 'pingEveryone', label: 'Ping @everyone', type: 'boolean', default: false },
        { key: 'pingRoles', label: 'Ping roles (optional)', type: 'list', inline: true, addLabel: '+ Add role', default: [], fields: [{ key: 'roleId', label: 'Role', type: 'role' }] },

        { label: 'Embed', type: 'heading' },
        { key: 'embedTitle', label: 'Title', type: 'emoji', default: '{title}', placeholder: '{title}' },
        { key: 'embedColor', label: 'Colour (blank = Twitch purple)', type: 'color', default: '#9146ff' },
        { key: 'buttonLabel', label: 'Button text', type: 'text', default: 'Watch Stream' },
        { key: 'embedDesc', label: 'Extra text (optional)', type: 'markdown', variables: VARS, channels: true, placeholder: 'Come hang out!' },

        { label: 'Show in the embed', type: 'heading' },
        { key: 'showAuthor', label: 'Header ("is now live")', type: 'boolean', default: true },
        { key: 'showTitle', label: 'Title', type: 'boolean', default: true },
        { key: 'showGame', label: 'Game', type: 'boolean', default: true },
        { key: 'showViewers', label: 'Viewers', type: 'boolean', default: true },
        { key: 'showPreview', label: 'Preview picture', type: 'boolean', default: true },
        { key: 'showFooter', label: 'Footer and time', type: 'boolean', default: true },
        { key: 'showButton', label: 'Watch button', type: 'boolean', default: true },

        // kind: 'twitch' draws the full Discord-style preview (the panel shows it beside the form)
        { type: 'preview', variables: VARS, map: { kind: 'twitch' } },
      ],
    },
  ],
  actions: [{ id: 'test', label: 'Send test notification' }],
  // args.picks.streamers = the index of the channel selected in the panel's dropdown
  async runAction(_id, args = {}) {
    const c = ctx?.config;
    if (!c) throw new Error('Enable the module and Save first');
    const rows = Array.isArray(c.streamers) ? c.streamers : [];
    const row = rows[Number(args?.picks?.streamers) || 0];
    if (!row) throw new Error('Save your changes first, that channel isn\'t saved yet');
    const login = parseLogin(row.name);
    if (!login) throw new Error('Enter a valid Twitch channel name and Save first');
    const ch = channelFor(c, row);
    if (!ch?.isTextBased()) throw new Error('Pick a Discord channel to post in');
    const user = (await getUsers(credsOf(c), [login]).catch(() => new Map())).get(login);
    const fake = { user_name: user?.display_name || login, title: 'Test stream title', game_name: 'Just Chatting', viewer_count: 123, started_at: new Date().toISOString() };
    await ch.send(buildPayload(row, fake, user, login));
    return `Sent a test for ${login} to #${ch.name} (uses the saved settings)`;
  },
  async start(context) {
    ctx = context; load();
    const c = ctx.config;
    if (!streamersOf(c).length || !credsOf(c)) { status = { ...status, running: false, error: 'Add a Twitch channel and credentials (or fill in the Live Indicator\'s)' }; return; }
    status = { running: true, live: false, title: '', lastCheck: null, error: c.channelId || streamersOf(c).every(x => x.row.channelId) ? null : 'Pick a Discord channel for notifications' };
    await check();
    timer = setInterval(check, Math.max(30, Number(c.pollSeconds) || 60) * 1000);
  },
  async stop() {
    clearInterval(timer); timer = null; ctx = null;
    status = { running: false, live: false, title: '', lastCheck: null, error: null };
  },
  getStatus: () => status,
};
