# Discord bot

Modular Discord bot with a local web control panel (Twitch live indicator, starboard, reaction roles, greetings, prefix and slash commands). Emoji fields use the same picker as "Send a message": server emoji, Unicode emoji and recent picks.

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
1. Create a bot at https://discord.com/developers/applications. Under **Bot**, copy the token and enable **Message Content Intent** and **Server Members Intent**. Invite it with the **bot** and **applications.commands** scopes — use the invite link on the panel's **⚙ Commands** page.
2. Create a Twitch app at https://dev.twitch.tv/console (redirect URL `http://localhost`, client type Confidential).
3. Add the token (see above), then `docker compose up -d --build`.
4. Open `http://<host-ip>:3000` and configure modules.

## Commands

Open **⚙ Commands** from the panel header and tick **Enabled**. Settings: the **prefix** (up to 5 characters), cooldown, and three access lists.

**Access**
- **Admins**: roles/users who can use every command (Discord `Administrator` / `Manage Server` always count).
- **Response managers**: roles/users who can create, edit and remove simple responses from Discord with `?cmd` (admins can too).
- **Default allowed**: who can use commands that have no list of their own. Blank = everyone.

**Simple responses** are commands that just send a message (`?live` ships as one). Add them in the panel's *Simple responses* section, or from Discord:

```
?cmd add rules Be kind. Read #rules.
?cmd edit rules New text here
?cmd remove rules
?cmd list
```

Placeholders: `{user}` `{username}` `{displayname}` `{server}` `{channel}` `{twitch}` `{args}` (text typed after the command). Each response has its own aliases, help text, enabled/admin-only switches and optional roles/users who may use it. Changes apply immediately.

**Built-in commands** (one file each in `src/commands/`)

| Command | What it does |
|---|---|
| `?help` | Lists the commands you can use |
| `?av [@user]` | Posts an enlarged avatar (defaults to you) |
| `?mute <@user\|id> [duration] [reason]` | Timeout by default (`10m`, `2h`, `1d`), or a mute role that is removed automatically when the time is up |
| `?unmute <@user\|id> [reason]` | Removes a timeout / mute role |
| `?kick <@user\|id> [reason]` | Kicks a member |
| `?ban <@user\|id> [reason]` | Bans a member or user ID |
| `?unban <userId> [reason]` | Unbans by user ID |
| `?cmd add\|edit\|remove\|list` | Manage simple responses (admins + response managers) |

**Admin-only commands** (mute, unmute, kick, ban, unban, and anything you tick "Admins only" on) are never registered as `/` commands, so they never show in the Discord autocomplete. In `?help` they are listed, under "Admin commands", only for people allowed to use them. `/help` never lists them. Untick **Admins only** on a command and add roles/users to let others run it; it then behaves like a normal command (including appearing in `/`).

Slash commands: tick **Enable slash commands (/)**. Names, aliases and help text from the panel are registered per server, and re-registered after Save, after `?cmd` changes, or with **Refresh / commands**. Saving also removes any admin-only commands that older versions had registered.

The bot needs **Send Messages**, **Embed Links**, **Moderate Members** (timeouts), **Kick Members**, **Ban Members**, and for role mutes **Manage Roles** with its role above the mute role and above anyone it moderates. **Check configuration** on the Commands page lists what's missing.

## Twitch
- **Twitch Live Indicator**: shows the purple "Streaming" status while a channel is live. Add as many channels as you like; pick one from the dropdown to edit it. If several are live, the first in the list wins. `{twitch}` in command responses uses the first channel.
- **Twitch Notifications**: posts a message plus an embed (stream preview, game, viewers) with a **Watch stream** button when a channel goes live. Every channel has its own message, embed text, colour, button text and optional role / @everyone ping, and can post in its own Discord channel. Leave the credentials blank to reuse the Live Indicator's. The bot needs **Embed Links** (and **Mention Everyone** if you use @everyone). State is kept in `data/twitchNotify.json` so restarts never repost.

## Servers
The bot can be in several servers. The pill at the top of the panel shows the server you are working on; click it to switch. Every module's settings (and the Commands page) belong to that server only, so each server can have its own greetings, roles, commands and Twitch notifications. **Bot Status** and the **Twitch Live Indicator** are the exceptions: the bot has one status for all servers, so they are listed under "All servers". When you update, the settings you already had are copied to every server the bot is in, so nothing changes until you edit them.

## Settings layout
A module's settings form is a responsive grid: short fields (numbers, dropdowns, toggles, short text) sit side by side, and markdown editors, lists and previews take the full width. Nothing to configure; new modules get it automatically. In a module's `schema`, add `wide: true` to a field that should always take a full row.

## Variables
The **Variables** page (per server) holds values you define once and reuse as `{name}` in simple responses and Twitch notifications, e.g. a variable `twitch` set to your channel name makes `{twitch}` work in `?live`. Built-in placeholders such as `{user}`, `{server}` and `{args}` can't be replaced. The old "Twitch channel for {twitch}" setting is moved there automatically.

## Adding features
- A module that should be bot-wide instead of per-server: add `scope: 'global'` to it.
- A module: create `src/modules/yourThing.js` (copy the shape of `twitchLive.js`) and register it in `src/modules/index.js`. The panel builds its form from the module's `schema`.
- A prefix command: create `src/commands/yourCommand.js` (copy `av.js`; the shape is documented in `src/commands/index.js`) and add it to the list there.
