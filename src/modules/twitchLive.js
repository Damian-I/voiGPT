import { ActivityType } from 'discord.js';
import { setPresenceOverride, clearPresenceOverride } from '../presence.js';
import { getStreams, parseLogin, credsFrom } from '../twitch.js';

let timer = null;
let ctx = null;
let liveSig = '';
let status = { running: false, live: false, title: '', game: '', channel: '', lastCheck: null, error: null };

// The channel list, in priority order: if several are live, the first one in the list is shown.
function channelsOf(c) {
  const rows = Array.isArray(c.channels) ? c.channels : [];
  const seen = new Set();
  return rows.map(r => ({ login: parseLogin(r?.name), liveText: String(r?.liveText || '{title}') }))
    .filter(r => r.login && !seen.has(r.login) && seen.add(r.login));
}

function goLive(ch, s) {
  const name = ch.liveText.replace('{title}', s.title).replace('{game}', s.game_name || '').slice(0, 128);
  setPresenceOverride('twitch', {
    status: 'online',
    activities: [{ name, type: ActivityType.Streaming, url: `https://twitch.tv/${ch.login}` }],
  });
}

async function check() {
  const me = ctx, c = me?.config;
  if (!c) return;
  try {
    const chans = channelsOf(c);
    const streams = await getStreams(credsFrom(c), chans.map(x => x.login));
    if (ctx !== me) return;
    const ch = chans.find(x => streams.has(x.login));
    if (ch) {
      const s = streams.get(ch.login);
      const sig = ch.login + '|' + s.title;
      status = { ...status, live: true, title: s.title, game: s.game_name || '', channel: ch.login };
      if (sig !== liveSig) { liveSig = sig; goLive(ch, s); me.log(`${ch.login} is LIVE`); }
    } else {
      if (status.live) { clearPresenceOverride('twitch'); me.log(`${status.channel} is offline`); }
      liveSig = '';
      status = { ...status, live: false, title: '', game: '', channel: '' };
    }
    status.error = null;
  } catch (e) {
    status.error = e.message;
    ctx?.log('twitchLive error:', e.message);
  }
  status.lastCheck = new Date().toISOString();
}

export default {
  id: 'twitchLive',
  scope: 'global',   // the bot has one status for all servers
  name: 'Twitch Live Indicator',
  description: 'Shows the purple "Streaming" status while one of your Twitch channels is live. It replaces the Bot Status while the stream is on. With several channels, the first live one in the list is shown.',
  schema: [
    { key: 'clientId', label: 'Twitch Client ID', type: 'text' },
    { key: 'clientSecret', label: 'Twitch Client Secret', type: 'password' },
    { key: 'pollSeconds', label: 'Check interval (seconds)', type: 'number', default: 60 },
    {
      key: 'channels', label: 'Channels', type: 'list', picker: true, labelKey: 'name', noneLabel: 'New channel', addLabel: '+ Add channel', default: [],
      help: 'Pick a channel from the dropdown to edit it. The order is the priority when more than one is live.',
      fields: [
        { key: 'name', label: 'Twitch channel (login name)', type: 'text', placeholder: 'yourchannel' },
        { key: 'liveText', label: 'Live status text ({title}, {game})', type: 'emoji', default: '{title}' },
      ],
    },
  ],
  async start(context) {
    ctx = context;
    const c = ctx.config;
    liveSig = '';
    if (!channelsOf(c).length || !credsFrom(c)) { status = { ...status, running: false, error: 'Add at least one channel and the Twitch credentials' }; return; }
    status = { running: true, live: false, title: '', game: '', channel: '', lastCheck: null, error: null };
    await check();
    timer = setInterval(check, Math.max(30, Number(c.pollSeconds) || 60) * 1000);
  },
  async stop() {
    clearInterval(timer); timer = null; liveSig = '';
    clearPresenceOverride('twitch');
    ctx = null;
    status = { running: false, live: false, title: '', game: '', channel: '', lastCheck: null, error: null };
  },
  getStatus: () => status,
};
