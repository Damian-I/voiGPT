# Discord bot

Modular Discord bot with a local web control panel (Twitch live indicator, starboard, reaction roles, prefix commands). Emoji fields have a picker with server emoji, Unicode emoji and recent picks.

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
1. Create a bot at https://discord.com/developers/applications. Under **Bot**, copy the token and enable **Message Content Intent**. Invite it with the **bot** and **applications.commands** scopes — use the invite link shown on the panel's **⚙ Commands** page, which includes both.
2. Create a Twitch app at https://dev.twitch.tv/console (redirect URL `http://localhost`, client type Confidential).
3. Add the token (see above), then `docker compose up -d --build`.
4. Open `http://<host-ip>:3000` and configure modules.

## Commands

Open the **⚙ Commands** page from the panel header and tick **Enabled**. Every command is listed with an editable name and aliases, an enabled switch, an **Admins only** switch, a role/user access list and help text. Renaming `av` to `avatar` (or adding `pic` as an alias) changes what people type while keeping the same behavior. Save applies changes immediately.

**Who can use a command:** admins always bypass restrictions (the admin list plus Discord `Administrator` / `Manage Server`). Moderation commands start as **Admins only** — untick that and add roles/users to let other people run them. A command with no roles/users of its own uses the global **Default allowed** list; if that is also blank, everyone can use it. Configuration is edited here in the panel, not from Discord.

**Slash commands (/):** tick **Enable slash commands (/)** on the Commands page and Save. The configured names, aliases and help text are registered with Discord, so typing `/` in a server shows them with autocomplete for users and reason fields — the same behavior and access rules as the prefix versions. Guild commands update immediately after Save; use **Refresh / commands** to re-register manually. Each slash alias is registered as its own command. If the bot was invited with only the `bot` scope, the page will tell you to re-invite using the **Invite bot with / support** link (this only needs doing once).

**Menu visibility:** commands marked **Admins only** are registered with Discord's Administrator permission gate, so members without Discord Administrator don't see them in the `/` menu. Discord cannot hide commands by specific roles or users — those grants are enforced when a command runs, and `/help` lists only the commands the member is actually allowed to use. Custom admins and members with Manage Server can still run gated commands via the prefix.

| Command | What it does |
|---|---|
| `?av [@user]` | Posts an enlarged version of a user's avatar (defaults to you) |
| `?mute <@user\|id> [duration] [reason]` | Timeouts by default (e.g. `10m`, `2h`, `1d`); optional role mode with timed unmutes saved to `data/commands.json` |
| `?unmute <@user\|id> [reason]` | Removes a timeout or mute role |
| `?kick <@user\|id> [reason]` | Kicks a member |
| `?ban <@user\|id> [reason]` | Bans a member or user ID |
| `?unban <userId> [reason]` | Unbans by user ID |
| `?live` | Links the configured Twitch channel (uses the Twitch Live Indicator channel if set) |
| `?help` | Lists the commands you can use |

The bot needs **Send Messages**, **Embed Links**, **Moderate Members** (timeouts), **Kick Members**, **Ban Members**, and, for role-based mutes, **Manage Roles**. Its highest role must be above anyone it moderates and above the mute role. Timed role mutes require a role you have configured with Send Messages disabled in the relevant channels. Use the **Check configuration** button on the Commands page to see what's missing (it also flags blank or duplicate command names/aliases). Prefixes and permissions are global across all servers the bot is in.

## Adding features
Create `src/modules/yourThing.js` (copy the shape of `twitchLive.js`) and register it in `src/modules/index.js`.
The panel builds its form from the module's `schema`.
