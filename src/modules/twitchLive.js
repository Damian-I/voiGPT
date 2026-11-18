import { ActivityType } from 'discord.js';

let timer = null;
let token = null, tokenExp = 0;
let ctx = null;
let status = { running: false, live: false, title: '', game: '', lastCheck: null, error: null };

async function getToken(c) {
  if (token && Date.now() < tokenExp - 60_000) return token;
  const r = await fetch('https://id.twitch.tv/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, grant_type: 'client_credentials' }),
  });
  if (!r.ok) throw new Error(`Twitch auth failed (${r.status})`);
  const j = await r.json();
  token = j.access_token;
  tokenExp = Date.now() + j.expires_in * 1000;
  return token;
}

function setOffline(c) {
  const activities = c.offlineText ? [{ name: c.offlineText, type: ActivityType[c.offlineType] ?? ActivityType.Playing }] : [];
  ctx.client.user.setPresence({ status: c.offlineStatus || 'online', activities });
}

function setLive(c, s) {
  const name = c.liveText.replace('{title}', s.title).replace('{game}', s.game_name || '').slice(0, 128);
  ctx.client.user.setPresence({
    status: 'online',
    activities: [{ name, type: ActivityType.Streaming, url: `https://twitch.tv/${c.channel}` }],
  });
}

async function check() {
  const c = ctx.config;
  try {
    const t = await getToken(c);
    const r = await fetch(`https://api.twitch.tv/helix/streams?user_login=${encodeURIComponent(c.channel)}`, {
      headers: { 'Client-Id': c.clientId, Authorization: `Bearer ${t}` },
    });
    if (r.status === 401) { token = null; throw new Error('Twitch token rejected, will retry'); }
    if (!r.ok) throw new Error(`Twitch API error (${r.status})`);
    const s = (await r.json()).data?.[0];
    const wasLive = status.live, oldTitle = status.title;
    if (s) {
      status = { ...status, live: true, title: s.title, game: s.game_name || '' };
      if (!wasLive || oldTitle !== s.title) { setLive(c, s); ctx.log(`${c.channel} is LIVE`); }
    } else {
      status = { ...status, live: false, title: '', game: '' };
      if (wasLive || status.lastCheck === null) { setOffline(c); ctx.log(`${c.channel} is offline`); }
    }
    status.error = null;
  } catch (e) {
    status.error = e.message;
    ctx.log('twitchLive error:', e.message);
  }
  status.lastCheck = new Date().toISOString();
}

export default {
  id: 'twitchLive',
  name: 'Twitch Live Indicator',
  description: 'Switches the bot to the purple “Streaming” status while a Twitch channel is live.',
  schema: [
    { key: 'channel', label: 'Twitch channel (login name)', type: 'text' },
    { key: 'clientId', label: 'Twitch Client ID', type: 'text' },
    { key: 'clientSecret', label: 'Twitch Client Secret', type: 'password' },
    { key: 'pollSeconds', label: 'Check interval (seconds)', type: 'number', default: 60 },
    { key: 'liveText', label: 'Live status text ({title}, {game})', type: 'text', default: '{title}' },
    { key: 'offlineText', label: 'Offline status text (blank = none)', type: 'text', default: '' },
    { key: 'offlineType', label: 'Offline activity type', type: 'select', options: ['Playing', 'Watching', 'Listening', 'Competing'], default: 'Watching' },
    { key: 'offlineStatus', label: 'Offline presence', type: 'select', options: ['online', 'idle', 'dnd', 'invisible'], default: 'online' },
  ],
  async start(context) {
    ctx = context;
    const c = ctx.config;
    if (!c.channel || !c.clientId || !c.clientSecret) { status = { ...status, running: false, error: 'Missing channel / Twitch credentials' }; return; }
    status = { running: true, live: false, title: '', game: '', lastCheck: null, error: null };
    await check();
    timer = setInterval(check, Math.max(30, Number(c.pollSeconds) || 60) * 1000);
  },
  async stop() {
    clearInterval(timer); timer = null; token = null;
    if (ctx?.client?.user) ctx.client.user.setPresence({ status: 'online', activities: [] });
    status = { running: false, live: false, title: '', game: '', lastCheck: null, error: null };
  },
  getStatus: () => status,
};
