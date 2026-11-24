// Shared Twitch (Helix) helper used by the Twitch Live Indicator and Twitch Notifications modules.
// App-token auth, a token cache per client ID, and a short result cache so two modules polling the same
// channels at the same time only cost one API request.
const tokens = new Map();    // clientId -> { token, exp }
const streamCache = new Map();   // key -> { at, p }
const userCache = new Map();     // login -> { at, user }
const STREAM_TTL = 15_000, USER_TTL = 60 * 60_000;

// "https://twitch.tv/Name", "@name" or "name" -> "name"; '' if it isn't a valid login
export function parseLogin(raw) {
  const s = String(raw || '').trim().replace(/^https?:\/\/(?:www\.)?twitch\.tv\//i, '').replace(/^[@/]+/, '').split(/[/?#]/)[0].toLowerCase();
  return /^[a-z0-9_]{1,25}$/.test(s) ? s : '';
}

// The first config that has both a client ID and secret, e.g. credsFrom(notifyConfig, liveIndicatorConfig)
export function credsFrom(...configs) {
  for (const c of configs) if (c?.clientId && c?.clientSecret) return { clientId: String(c.clientId).trim(), clientSecret: String(c.clientSecret).trim() };
  return null;
}

async function getToken({ clientId, clientSecret }) {
  const t = tokens.get(clientId);
  if (t && Date.now() < t.exp - 60_000) return t.token;
  const r = await fetch('https://id.twitch.tv/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: 'client_credentials' }),
  });
  if (!r.ok) throw new Error(`Twitch auth failed (${r.status})`);
  const j = await r.json();
  tokens.set(clientId, { token: j.access_token, exp: Date.now() + j.expires_in * 1000 });
  return j.access_token;
}

async function helix(creds, pathAndQuery) {
  const token = await getToken(creds);
  const r = await fetch('https://api.twitch.tv/helix/' + pathAndQuery, { headers: { 'Client-Id': creds.clientId, Authorization: `Bearer ${token}` } });
  if (r.status === 401) { tokens.delete(creds.clientId); throw new Error('Twitch token rejected, will retry'); }
  if (!r.ok) throw new Error(`Twitch API error (${r.status})`);
  return (await r.json()).data || [];
}

const chunks = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

// Currently live streams among `logins`: Map(login -> stream). Offline channels are simply absent.
export function getStreams(creds, logins) {
  const list = [...new Set(logins.filter(Boolean))].sort();
  const key = creds.clientId + '|' + list.join(',');
  const hit = streamCache.get(key);
  if (hit && Date.now() - hit.at < STREAM_TTL) return hit.p;
  const p = (async () => {
    const out = new Map();
    for (const part of chunks(list, 100)) {
      const data = await helix(creds, 'streams?first=100&' + part.map(l => 'user_login=' + encodeURIComponent(l)).join('&'));
      for (const s of data) if (s.type === 'live') out.set(String(s.user_login).toLowerCase(), s);
    }
    return out;
  })();
  streamCache.set(key, { at: Date.now(), p });
  p.catch(() => streamCache.delete(key));
  return p;
}

// Display name and avatar: Map(login -> { display_name, profile_image_url }). Cached for an hour.
export async function getUsers(creds, logins) {
  const want = [...new Set(logins.filter(Boolean))];
  const missing = want.filter(l => !(userCache.get(l) && Date.now() - userCache.get(l).at < USER_TTL));
  for (const part of chunks(missing, 100)) {
    const data = await helix(creds, 'users?' + part.map(l => 'login=' + encodeURIComponent(l)).join('&'));
    for (const l of part) userCache.set(l, { at: Date.now(), user: data.find(u => String(u.login).toLowerCase() === l) || null });
  }
  return new Map(want.map(l => [l, userCache.get(l)?.user]).filter(([, u]) => u));
}
