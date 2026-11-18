# Discord bot

Modular Discord bot with a local web control panel (Twitch live indicator, starboard, reaction roles).

## Secrets: never commit these
Everything sensitive stays out of git:

| Secret | Where it lives |
|---|---|
| Discord bot token | `DISCORD_TOKEN` env var, a git-ignored `.env`, or `data/secrets.json` |
| Panel password (optional) | `ADMIN_PASSWORD`, same places |
| Twitch Client ID/Secret | Entered in the panel, saved to `data/config.json` |

`data/` and `.env` are in `.gitignore` and `.dockerignore`. Example `data/secrets.json`:

```json
{ "DISCORD_TOKEN": "your-token", "ADMIN_PASSWORD": "choose-one" }
```

## Setup
1. Create a bot at https://discord.com/developers/applications. Under **Bot**, copy the token and enable **Message Content Intent**.
2. Create a Twitch app at https://dev.twitch.tv/console (redirect URL `http://localhost`, client type Confidential).
3. Add the token (see above), then `docker compose up -d --build`.
4. Open `http://<host-ip>:3000` and configure modules.

## Adding features
Create `src/modules/yourThing.js` (copy the shape of `twitchLive.js`) and register it in `src/modules/index.js`.
The panel builds its form from the module's `schema`.
