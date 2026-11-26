import { Client, Events, GatewayIntentBits, Partials } from 'discord.js';
import { loadConfig, getSecret, migrateToGuilds } from './config.js';
import { modules } from './modules/index.js';
import { createManager } from './manager.js';
import { startWeb } from './web.js';
import { initDms } from './dms.js';
import { initPresence } from './presence.js';

const token = getSecret('DISCORD_TOKEN');
if (!token) { console.error('No DISCORD_TOKEN found (set the env var or add it to data/secrets.json)'); process.exit(1); }

loadConfig();
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.MessageContent, // privileged: enable in Developer Portal > Bot
    GatewayIntentBits.GuildMembers,   // privileged: Server Members Intent (join/leave messages)
    GatewayIntentBits.DirectMessages, // the DMs page
  ],
  partials: [Partials.Message, Partials.Channel, Partials.Reaction],
});
const log = (...a) => console.log(new Date().toISOString(), ...a);
initDms(client, log);
initPresence(client);

const manager = createManager(client, log, modules);

client.once(Events.ClientReady, async () => {
  log(`Logged in as ${client.user.tag}`);
  // Settings used to be shared by every server; give each server a copy of them once.
  migrateToGuilds([...client.guilds.cache.keys()], modules.filter(m => m.scope !== 'global').map(m => m.id));
  await manager.startAll();
});
client.on(Events.GuildCreate, g => manager.startGuild(g.id).catch(e => log('guild start failed:', e.message)));
client.on(Events.GuildDelete, g => manager.stopGuild(g.id).catch(() => {}));

startWeb(client, manager, Number(process.env.PORT) || 3000);
client.login(token).catch(e => {
  console.error('Login failed:', e.message);
  if (/disallowed intents/i.test(e.message)) console.error('Enable "Message Content Intent" and "Server Members Intent" in the Developer Portal (Bot > Privileged Gateway Intents).');
  process.exit(1);
});
