import { Client, Events, GatewayIntentBits, Partials } from 'discord.js';
import { loadConfig, getModuleConfig, getSecret } from './config.js';
import { modules } from './modules/index.js';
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

const manager = {
  async apply(mod) {
    await mod.stop?.();
    const config = getModuleConfig(mod);
    if (config.enabled && client.isReady()) await mod.start({ client, config, log });
  },
};

client.once(Events.ClientReady, async () => {
  log(`Logged in as ${client.user.tag}`);
  for (const m of modules) await manager.apply(m);
});

startWeb(client, manager, Number(process.env.PORT) || 3000);
client.login(token).catch(e => {
  console.error('Login failed:', e.message);
  if (/disallowed intents/i.test(e.message)) console.error('Enable "Message Content Intent" and "Server Members Intent" in the Developer Portal (Bot > Privileged Gateway Intents).');
  process.exit(1);
});
