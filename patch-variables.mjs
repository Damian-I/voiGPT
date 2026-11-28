// Run once from the repo root:  node patch-variables.mjs
// Server variables replace the one-off "Twitch channel for {twitch}" setting: a Variables page per server, usable as
// {name} in simple responses and Twitch notifications. Patches src/modules/commands.js, public/index.html and README.md.
// Nothing is written if any anchor is missing.
import fs from 'node:fs';
const files = {};
const get = f => (files[f] ??= fs.readFileSync(f, 'utf8'));
const fail = m => { console.error('Patch failed: ' + m + ' (no files were changed)'); process.exit(1); };
const swap = (f, from, to) => { const t = get(f); if (!t.includes(from)) fail(f + ': could not find ' + from.slice(0, 70)); files[f] = t.replace(from, () => to); };
const cut = (f, start, endMark) => { const t = get(f), a = t.indexOf(start), b = a < 0 ? -1 : t.indexOf(endMark, a); if (a < 0 || b < 0) fail(f + ': could not find ' + start.slice(0, 60)); files[f] = t.slice(0, a) + t.slice(b + endMark.length); };
const M = 'src/modules/commands.js', H = 'public/index.html';

/* ---- Commands module ---- */
swap(M, "import twitchLive from './twitchLive.js';", "import twitchLive from './twitchLive.js';\nimport variablesModule from './variables.js';\nimport { serverVars } from '../variables.js';");
{
  const t = get(M), a = t.indexOf('  const twitch = twitchChannel();'), b = t.indexOf('  const out = text.replace(');
  if (a < 0 || b < a) fail(M + ': could not find the response code');
  files[M] = t.slice(0, a) + `  const custom = serverVars(ctx.guildId);   // this server's variables
  if (!custom.twitch) custom.twitch = twitchChannel();   // {twitch} falls back to the Twitch Live Indicator's first channel
  if (/\\{twitch\\}/.test(text) && !custom.twitch) return reply(msg, 'No Twitch channel is configured yet. Add a variable called twitch on the Variables page.');
  const vars = {
    ...custom,
    user: \`<@\${msg.author.id}>\`, username: msg.author.username, displayname: msg.member?.displayName ?? msg.author.username,
    server: msg.guild.name, channel: msg.channel ? \`<#\${msg.channel.id}>\` : '', args: String(args || '').trim(),
  };
` + t.slice(b);
}
cut(M, "{ key: 'hResp', label: 'Responses', type: 'heading' },", "of the Twitch Live Indicator.' },");
swap(M, 'loadMutes(ctx.log);', `loadMutes(ctx.log);
    // the old "Twitch channel for {twitch}" setting is now a server variable
    const legacy = String(ctx.config.twitchChannel || '').trim();
    if (legacy && ctx.guildId) {
      const v = getModuleConfig(variablesModule, ctx.guildId), items = Array.isArray(v.items) ? [...v.items] : [];
      if (!items.some(r => slashName(r?.name) === 'twitch')) { items.push({ name: 'twitch', value: legacy }); setModuleConfig('variables', { ...v, enabled: true, items }, ctx.guildId); }
      ctx.config.twitchChannel = '';
      setModuleConfig('commands', ctx.config, ctx.guildId);
    }`);

/* ---- panel: drop the "Responses" settings page again, hide the pointless Enabled switch on Variables ---- */
swap(H, ", ['respsettings', 'Responses']]", ']');
cut(H, "\n    + view('respsettings'", 'groups.responses)');
swap(H, '</style></head>', `.card[data-id="variables"] label.chk:has(input[data-k="enabled"]){display:none}
</style></head>`);

swap('README.md', '## Adding features', `## Variables
The **Variables** page (per server) holds values you define once and reuse as \`{name}\` in simple responses and Twitch notifications, e.g. a variable \`twitch\` set to your channel name makes \`{twitch}\` work in \`?live\`. Built-in placeholders such as \`{user}\`, \`{server}\` and \`{args}\` can't be replaced. The old "Twitch channel for {twitch}" setting is moved there automatically.

## Adding features`);

for (const [f, t] of Object.entries(files)) fs.writeFileSync(f, t);
console.log('Patched: ' + Object.keys(files).join(', '));
