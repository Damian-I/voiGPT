import { Events, PermissionFlagsBits, EmbedBuilder, Routes } from "discord.js";
import fs from "node:fs";
import path from "node:path";
import { getModuleConfig } from "../config.js";
import twitchLive from "./twitchLive.js";

const FILE = path.join(process.env.DATA_DIR || "./data", "commands.json");
const MAX_TIMEOUT_MS = 28 * 24 * 60 * 60 * 1000; // Discord's limit for member timeouts
const REASON_MAX = 400;
const CLEAN_MS = 1000;
const MODERATION = new Set(["mute", "unmute", "kick", "ban", "unban"]);
// Discord only hides / commands by permission bit, so Admins-only commands are gated behind Administrator.
const ADMIN_PERMISSION = String(PermissionFlagsBits.Administrator);

// Slash options double as the Discord command definition and the argument string for the existing handlers.
const S_USER = {
  name: "user",
  description: "The member",
  type: 6,
  required: true,
};
const S_REASON = { name: "reason", description: "Reason", type: 3 };
const SLASH_OPTIONS = {
  av: [{ name: "user", description: "Who (defaults to you)", type: 6 }],
  mute: [
    S_USER,
    { name: "duration", description: "e.g. 10m, 2h, 1d", type: 3 },
    S_REASON,
  ],
  unmute: [S_USER, S_REASON],
  kick: [S_USER, S_REASON],
  ban: [S_USER, S_REASON],
  unban: [
    {
      name: "user_id",
      description: "User ID to unban",
      type: 3,
      required: true,
    },
    S_REASON,
  ],
  live: [],
  help: [],
};

let ctx = null;
let client = null;
let timer = null;
let lastRun = new Map(); // guildId:userId -> timestamp, for the per-user cooldown
let mutes = {}; // guildId:userId -> { guildId, userId, roleId, until } for timed role mutes
let revoked = {}; // userId -> timestamp of the last unmute, so expired records don't re-apply after a restart
let status = { running: false, error: null, commands: [] };
let slashStatus = { count: 0, guilds: 0, error: null };

/* ------------------------------ persistence ------------------------------ */

function load() {
  try {
    const data = JSON.parse(fs.readFileSync(FILE, "utf8"));
    mutes = data?.mutes && typeof data.mutes === "object" ? data.mutes : {};
    revoked =
      data?.revoked && typeof data.revoked === "object" ? data.revoked : {};
  } catch {
    mutes = {};
    revoked = {};
  }
}
function save() {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE + ".tmp", JSON.stringify({ mutes, revoked }));
    fs.renameSync(FILE + ".tmp", FILE);
  } catch (e) {
    ctx?.log("commands: could not save mute state:", e.message);
  }
}

/* -------------------------------- helpers -------------------------------- */

const num = (v, d, min, max) => {
  const n = Number(v);
  return Number.isFinite(n) && v !== "" && v !== undefined
    ? Math.min(max, Math.max(min, n))
    : d;
};
const reasonOf = (s) =>
  String(s || "")
    .trim()
    .slice(0, REASON_MAX) || "No reason given";

function parseDuration(text) {
  const m = /^(\d+(?:\.\d+)?)\s*(s|m|h|d|w)?$/i.exec(String(text || "").trim());
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  const factor = { s: 1000, m: 60000, h: 3600000, d: 86400000, w: 604800000 }[
    (m[2] || "m").toLowerCase()
  ];
  return n * factor;
}
const prettyDuration = (ms) => {
  const s = Math.round(ms / 1000);
  if (s < 60) return s + "s";
  if (s < 3600) return Math.floor(s / 60) + "m";
  if (s < 86400) return Math.floor(s / 3600) + "h";
  return Math.floor(s / 86400) + "d";
};

// "10m added for rules" / "kick them" / "@user 1h"
function parseTarget(text) {
  const words = String(text || "")
    .trim()
    .split(/\s+/);
  const first = words.shift() || "";
  const m = /^(?:<@!?(\d+)>|(\d{17,20}))$/.exec(first);
  if (m) return { id: m[1] || m[2], rest: words.join(" ") };
  return { id: null, rest: String(text || "").trim() };
}

const parseAliases = (s) =>
  String(s || "")
    .split(/[\s,]+/)
    .map((x) => x.toLowerCase())
    .filter(Boolean);
const slashName = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 32);
const matchesTarget = (member, r) =>
  r?.targetType === "user"
    ? String(r.userId) === member.id
    : !!r?.roleId && member.roles.cache.has(r.roleId);

// Rows are keyed by the built-in id (`base`) so renaming a command never breaks its settings.
function commandDef(c, base) {
  const list = Array.isArray(c?.commands) ? c.commands : [];
  const row =
    list.find((x) => String(x?.base || x?.name || "").toLowerCase() === base) ||
    {};
  return {
    base,
    name: base,
    aliases: "",
    enabled: true,
    adminOnly: MODERATION.has(base),
    targets: [],
    description: commands[base]?.description || "",
    ...row,
  };
}

function isAdmin(member, c) {
  if (
    member.permissions.has(PermissionFlagsBits.Administrator) ||
    member.permissions.has(PermissionFlagsBits.ManageGuild)
  )
    return true;
  const rules = Array.isArray(c.admins) ? c.admins : [];
  return rules.some((r) => matchesTarget(member, r));
}

function canUse(member, c, base) {
  if (isAdmin(member, c)) return true;
  const def = commandDef(c, base);
  if (def.adminOnly) return false;
  const perCommand = Array.isArray(def.targets) ? def.targets : [];
  const rules = perCommand.length
    ? perCommand
    : Array.isArray(c.allowed)
      ? c.allowed
      : [];
  return !rules.length || rules.some((r) => matchesTarget(member, r));
}

// The configured name is the main trigger; aliases are extras. Main names beat aliases if two commands clash.
function resolveCommand(c, typed) {
  const word = slashName(typed);
  let aliasMatch = null;
  for (const base of Object.keys(commands)) {
    const def = commandDef(c, base);
    const names = [def.name, ...parseAliases(def.aliases)]
      .map(slashName)
      .filter(Boolean);
    if (!names.length) continue;
    if (names[0] === word) return { base, def };
    if (!aliasMatch && names.slice(1).includes(word))
      aliasMatch = { base, def };
  }
  return aliasMatch;
}

async function reply(msg, text, embed) {
  return msg
    .reply({
      content: text || undefined,
      embeds: embed ? [embed] : undefined,
      allowedMentions: { parse: [] },
    })
    .catch(() => null);
}
const denied = (msg) =>
  reply(msg, "You don’t have permission to use that command.");
const usage = (msg, base) =>
  reply(
    msg,
    "Usage: " +
      commandLabel(base) +
      (commands[base].usage ? " " + commands[base].usage : ""),
  );

function canModerate(msg, target, permission) {
  const me = msg.guild.members.me;
  if (
    target.id === msg.guild.ownerId ||
    target.id === client.user.id ||
    target.id === msg.author.id
  )
    return "You can’t do that to this person.";
  if (target.user.bot) return "You can’t target a bot.";
  if (!me.permissions.has(permission))
    return `I need the ${permission} permission for that.`;
  if (target.roles.highest.position >= me.roles.highest.position)
    return "That person is at or above my highest role.";
  if (
    !isAdmin(msg.member, ctx.config) &&
    target.roles.highest.position >= msg.member.roles.highest.position
  )
    return "That person is at or above your highest role.";
  return null;
}

async function fetchMember(msg, id) {
  if (!id) return null;
  if (msg.mentions.members.has(id)) return msg.mentions.members.get(id);
  return msg.guild.members.fetch(id).catch(() => null);
}

async function logAction(msg, action, target, detail) {
  const id = ctx.config.logChannel;
  if (!id) return;
  const ch = msg.guild.channels.cache.get(id);
  if (!ch?.isTextBased()) return;
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(action)
    .addFields(
      { name: "Target", value: `${target} (${target.id})` },
      { name: "Moderator", value: `${msg.author} (${msg.author.id})` },
      { name: "Details", value: String(detail || "—").slice(0, 1024) },
    )
    .setTimestamp();
  await ch
    .send({ embeds: [embed], allowedMentions: { parse: [] } })
    .catch(() => {});
}

function twitchChannel() {
  const ch = String(getModuleConfig(twitchLive).channel || "").trim();
  if (ch)
    return ch
      .replace(/^https?:\/\/(?:www\.)?twitch\.tv\//i, "")
      .replace(/^\//, "");
  return String(ctx.config.twitchChannel || "").trim();
}

/* ------------------------------- commands -------------------------------- */

const commands = {
  help: {
    description: "List the commands you can use",
    usage: "",
    async run(msg) {
      const defs = Object.entries(commands)
        .filter(
          ([base]) =>
            commandDef(ctx.config, base).enabled &&
            canUse(msg.member, ctx.config, base),
        )
        .map(([base, cmd]) => {
          const def = commandDef(ctx.config, base);
          const label = msg.slash
            ? "/" + String(def.name || base)
            : commandLabel(base);
          const args = cmd.usage ? " " + cmd.usage : "";
          return `**${label}** — ${def.description || cmd.description}${args ? `\n  ${label}${args}` : ""}`;
        });
      await reply(
        msg,
        defs.length
          ? "Commands you can use:\n" + defs.join("\n")
          : "There are no commands available to you.",
      );
    },
  },
  av: {
    description: "Show someone’s avatar enlarged",
    usage: "[@user]",
    async run(msg, args) {
      const { id } = parseTarget(args);
      const user = id
        ? msg.mentions.users.get(id) ||
          (await client.users.fetch(id).catch(() => null))
        : msg.author;
      if (!user) return usage(msg, "av");
      const url = user.displayAvatarURL({ dynamic: true, size: 4096 });
      const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(`${user.tag}’s avatar`)
        .setImage(url)
        .setURL(url);
      await reply(msg, null, embed);
    },
  },
  live: {
    description: "Link the Twitch channel",
    usage: "",
    async run(msg) {
      const channel = twitchChannel();
      if (!channel) return reply(msg, "No Twitch channel is configured yet.");
      await reply(
        msg,
        `Watch **${channel}** live on Twitch: https://twitch.tv/${channel}`,
      );
    },
  },
  mute: {
    description: "Mute a member (optionally for a set time)",
    usage: "<@user|id> [duration: 10m, 2h, 1d] [reason]",
    async run(msg, args) {
      const c = ctx.config;
      const { id, rest } = parseTarget(args);
      if (!id) return usage(msg, "mute");
      const words = rest.split(/\s+/).filter(Boolean);
      let ms = 0,
        reason = words.join(" ");
      const first = words[0];
      if (first && parseDuration(first) !== null) {
        ms = parseDuration(first);
        reason = words.slice(1).join(" ");
      }
      if (ms === 0) ms = num(c.defaultMuteMinutes, 10, 1, 40320) * 60000;
      const max = num(c.maxMuteMinutes, 40320, 1, 40320) * 60000;
      if (ms > max)
        return reply(
          msg,
          `That mute is too long. The maximum here is ${prettyDuration(max)}.`,
        );
      const target = await fetchMember(msg, id);
      if (!target) return reply(msg, "I couldn’t find that member.");
      const bad = canModerate(
        msg,
        target,
        c.muteMode === "role"
          ? PermissionFlagsBits.ManageRoles
          : PermissionFlagsBits.ModerateMembers,
      );
      if (bad) return reply(msg, bad);

      let until = null;
      if (c.muteMode === "role") {
        const role = msg.guild.roles.cache.get(c.muteRole);
        if (!role)
          return reply(
            msg,
            "No mute role is configured. Pick one in the panel first.",
          );
        if (role.position >= msg.guild.members.me.roles.highest.position)
          return reply(msg, "Move my role above the mute role.");
        await target.roles.add(role, reason);
        if (ms > 0) {
          until = Date.now() + ms;
          const key = `${msg.guild.id}:${target.id}`;
          mutes[key] = {
            guildId: msg.guild.id,
            userId: target.id,
            roleId: role.id,
            until,
          };
          save();
        }
      } else {
        await target.timeout(ms || MAX_TIMEOUT_MS, reason);
      }
      revoked[target.id] = Date.now();
      save();
      await reply(
        msg,
        `${target} muted${ms ? ` for ${prettyDuration(ms)}` : " indefinitely"} — ${reasonOf(reason)}`,
      );
      await logAction(
        msg,
        `Mute (${c.muteMode === "role" ? "role" : "timeout"})`,
        target,
        `${ms ? prettyDuration(ms) : "indefinite"} · ${reasonOf(reason)}`,
      );
    },
  },
  unmute: {
    description: "Unmute a member",
    usage: "<@user|id> [reason]",
    async run(msg, args) {
      const { id, rest } = parseTarget(args);
      if (!id) return usage(msg, "unmute");
      const target = await fetchMember(msg, id);
      if (!target) return reply(msg, "I couldn’t find that member.");
      const bad = canModerate(
        msg,
        target,
        ctx.config.muteMode === "role"
          ? PermissionFlagsBits.ManageRoles
          : PermissionFlagsBits.ModerateMembers,
      );
      if (bad) return reply(msg, bad);
      const role = msg.guild.roles.cache.get(ctx.config.muteRole);
      if (ctx.config.muteMode === "role" && role)
        await target.roles.remove(role, reasonOf(rest)).catch(() => {});
      else await target.timeout(null, reasonOf(rest)).catch(() => {});
      for (const [key, m] of Object.entries(mutes)) {
        if (m.userId === target.id && m.guildId === msg.guild.id)
          delete mutes[key];
      }
      revoked[target.id] = Date.now();
      save();
      await reply(msg, `${target} unmuted — ${reasonOf(rest)}`);
      await logAction(msg, "Unmute", target, reasonOf(rest));
    },
  },
  kick: {
    description: "Kick a member",
    usage: "<@user|id> [reason]",
    async run(msg, args) {
      const { id, rest } = parseTarget(args);
      if (!id) return usage(msg, "kick");
      const target = await fetchMember(msg, id);
      if (!target) return reply(msg, "I couldn’t find that member.");
      const bad = canModerate(msg, target, PermissionFlagsBits.KickMembers);
      if (bad) return reply(msg, bad);
      await target.kick(reasonOf(rest));
      await reply(msg, `${target.user.tag} was kicked — ${reasonOf(rest)}`);
      await logAction(msg, "Kick", target.user, reasonOf(rest));
    },
  },
  ban: {
    description: "Ban a member",
    usage: "<@user|id> [reason]",
    async run(msg, args) {
      const { id, rest } = parseTarget(args);
      if (!id) return usage(msg, "ban");
      const target = await fetchMember(msg, id);
      const user =
        target?.user || (await client.users.fetch(id).catch(() => null));
      if (!user) return reply(msg, "I couldn’t find that user.");
      if (target) {
        const bad = canModerate(msg, target, PermissionFlagsBits.BanMembers);
        if (bad) return reply(msg, bad);
      } else if (
        !msg.guild.members.me.permissions.has(PermissionFlagsBits.BanMembers)
      ) {
        return reply(msg, "I need the Ban Members permission for that.");
      }
      await msg.guild.bans.create(user.id, {
        reason: reasonOf(rest),
        deleteMessageSeconds: num(ctx.config.banDeleteSeconds, 0, 0, 604800),
      });
      await reply(msg, `${user.tag} was banned — ${reasonOf(rest)}`);
      await logAction(msg, "Ban", user, reasonOf(rest));
    },
  },
  unban: {
    description: "Unban a user by ID",
    usage: "<userId> [reason]",
    async run(msg, args) {
      const { id, rest } = parseTarget(args);
      if (!/^\d{17,20}$/.test(id || "")) return usage(msg, "unban");
      if (!msg.guild.members.me.permissions.has(PermissionFlagsBits.BanMembers))
        return reply(msg, "I need the Ban Members permission for that.");
      const ban = await msg.guild.bans.fetch(id).catch(() => null);
      if (!ban) return reply(msg, "That user isn’t banned.");
      await msg.guild.bans.remove(id, reasonOf(rest));
      await reply(msg, `${ban.user.tag} was unbanned — ${reasonOf(rest)}`);
      await logAction(msg, "Unban", ban.user, reasonOf(rest));
    },
  },
};

const commandInfo = () =>
  Object.entries(commands).map(([name, cmd]) => ({
    name,
    description: cmd.description || "",
    usage: cmd.usage || "",
  }));
let prefix = () => "?";
const commandLabel = (base) =>
  prefix() + (commandDef(ctx?.config || {}, base).name || base);

/* ----------------------------- slash commands ----------------------------- */

function slashDefinitions(c) {
  const defs = [],
    seen = new Set();
  for (const [base, cmd] of Object.entries(commands)) {
    const def = commandDef(c, base);
    if (!def.enabled) continue;
    for (const raw of [def.name, ...parseAliases(def.aliases)]) {
      const name = slashName(raw);
      if (!name || seen.has(name)) continue;
      seen.add(name);
      defs.push({
        name,
        description:
          String(def.description || cmd.description || "")
            .trim()
            .slice(0, 100) || "Command",
        options: (SLASH_OPTIONS[base] || []).map((o) => ({ ...o })),
        ...(def.adminOnly ? { default_member_permissions: ADMIN_PERMISSION } : {}),
      });
    }
  }
  return defs;
}

async function registerSlash() {
  const defs = slashDefinitions(ctx.config);
  const all = [...client.guilds.cache.values()];
  if (!all.length) {
    slashStatus = {
      count: defs.length,
      guilds: 0,
      error: "Not in any servers yet",
    };
    return slashStatus;
  }
  const appId = client.application?.id || client.user?.id;
  if (!appId) {
    slashStatus = {
      count: defs.length,
      guilds: 0,
      error: "Bot is not connected yet",
    };
    return slashStatus;
  }
  let guilds = 0,
    error = null;
  for (const g of all) {
    try {
      await client.rest.put(Routes.applicationGuildCommands(appId, g.id), {
        body: defs,
      });
      guilds++;
    } catch (e) {
      error =
        /missing access|401|403|unknown application|invalid application/i.test(
          e.message,
        )
          ? "Re-invite the bot with the applications.commands scope (use the invite link on this page)"
          : e.message;
      ctx.log(
        "commands: slash registration failed in",
        g.name + ":",
        e.message,
      );
      break;
    }
  }
  slashStatus = { count: defs.length, guilds, error };
  return slashStatus;
}

const slashOpt = (i, name) => {
  try {
    return i.options.get(name)?.value;
  } catch {
    return undefined;
  }
};
function interactionArgs(base, i) {
  const parts = [];
  if (base === "unban") {
    const id = slashOpt(i, "user_id");
    if (id) parts.push(String(id));
  } else if (SLASH_OPTIONS[base]?.some((o) => o.name === "user")) {
    const u = i.options.getUser("user");
    if (u) parts.push(`<@${u.id}>`);
  }
  const duration = slashOpt(i, "duration");
  if (duration) parts.push(String(duration));
  const reason = slashOpt(i, "reason");
  if (reason) parts.push(String(reason));
  return parts.join(" ");
}

const deniedSlash = (i) =>
  i
    .reply({
      content: "You don’t have permission to use that command.",
      ephemeral: true,
    })
    .catch(() => {});
async function onInteraction(i) {
  if (!ctx || !i.isChatInputCommand()) return;
  // Stale commands can linger if someone turns / off; answer instead of "interaction failed".
  if (!ctx.config.slashCommands) {
    await i
      .reply({
        content: "Slash commands are turned off for this bot.",
        ephemeral: true,
      })
      .catch(() => {});
    return;
  }
  const found = resolveCommand(ctx.config, i.commandName);
  if (!found) return;
  const { base, def } = found;
  if (!def.enabled) {
    await i
      .reply({ content: "That command is disabled.", ephemeral: true })
      .catch(() => {});
    return;
  }
  if (!i.guild || !i.member) {
    await i
      .reply({ content: "Use this in a server.", ephemeral: true })
      .catch(() => {});
    return;
  }
  // Resolve a full GuildMember so role/user access checks work even when Discord sends a raw member.
  const fetched = i.guild.members?.fetch
    ? await i.guild.members.fetch(i.user.id).catch(() => null)
    : null;
  const member = fetched || i.member;
  if (!canUse(member, ctx.config, base)) {
    await deniedSlash(i);
    return;
  }
  try {
    await i.deferReply({ allowedMentions: { parse: [] } });
    let first = true;
    const shim = {
      guild: i.guild,
      member,
      author: i.user,
      slash: true,
      mentions: { members: new Map(), users: new Map() },
      reply: async (p) => {
        if (first) {
          first = false;
          return i.editReply(p);
        }
        return i.followUp(p);
      },
    };
    await commands[base].run(shim, interactionArgs(base, i));
  } catch (e) {
    ctx.log("commands slash error:", base, e.message);
    const p = { content: "That command failed: " + e.message.slice(0, 500) };
    if (i.deferred || i.replied) await i.followUp(p).catch(() => {});
    else await i.reply(p).catch(() => {});
  }
}

async function onGuildCreate(g) {
  if (!ctx?.config.slashCommands) return;
  const appId = client.application?.id || client.user?.id;
  if (!appId) return;
  try {
    await client.rest.put(Routes.applicationGuildCommands(appId, g.id), {
      body: slashDefinitions(ctx.config),
    });
  } catch (e) {
    ctx.log("commands: slash registration failed in", g.name + ":", e.message);
  }
}

/* --------------------------- runtime / listener --------------------------- */

async function tick() {
  if (!ctx) return;
  const now = Date.now();
  for (const [key, m] of Object.entries(mutes)) {
    if (!m.until || m.until > now || now - (revoked[m.userId] || 0) < CLEAN_MS)
      continue;
    const guild = client.guilds.cache.get(m.guildId);
    const member = await guild?.members.fetch(m.userId).catch(() => null);
    if (member?.roles.cache.has(m.roleId))
      await member.roles.remove(m.roleId, "Timed mute expired").catch(() => {});
    delete mutes[key];
    save();
  }
}

async function onMessage(msg) {
  if (!ctx || !msg.guild || !msg.member || msg.author.id === client.user.id)
    return;
  const c = ctx.config;
  if (c.ignoreBots && msg.author.bot) return;
  const content = msg.content;
  const p = String(c.prefix || "?").trim();
  if (!p || !content.startsWith(p)) return;
  const body = content.slice(p.length).trim();
  const [name, ...rest] = body.split(/\s+/);
  const found = resolveCommand(c, name);
  if (!found) return;
  const { base, def } = found;
  const cmd = commands[base];
  if (!def.enabled) return;
  if (!canUse(msg.member, c, base)) return denied(msg);

  const cooldown = num(c.cooldownSeconds, 2, 0, 300) * 1000;
  const ck = `${msg.guild.id}:${msg.author.id}`;
  if (cooldown && nowMs() - (lastRun.get(ck) || 0) < cooldown) return;
  lastRun.set(ck, nowMs());

  try {
    await cmd.run(msg, rest.join(" "));
  } catch (e) {
    await reply(msg, "That command failed: " + e.message);
    ctx.log("commands error:", base, e.message);
  }
}
const nowMs = () => Date.now();

export default {
  id: "commands",
  name: "Commands",
  description:
    "Prefix and slash (/) commands with configurable names, aliases and access. Use the Commands page from the panel header to edit them.",
  schema: [
    {
      key: "prefix",
      label: "Command prefix (e.g. ?)",
      type: "text",
      default: "?",
      placeholder: "?",
      help: "Saved here and used immediately by the bot. Use one character such as ?, ! or .",
    },
    {
      key: "cooldownSeconds",
      label: "Cooldown per person (seconds, 0 = off)",
      type: "number",
      default: 2,
    },
    {
      key: "ignoreBots",
      label: "Ignore bots (recommended)",
      type: "boolean",
      default: true,
    },

    { key: "hSlash", label: "Slash commands (/)", type: "heading" },
    {
      key: "slashCommands",
      label: "Enable slash commands (/)",
      type: "boolean",
      default: true,
      help: "Typing / in Discord then shows the configured names and aliases with their help text. Once, re-invite the bot with the applications.commands scope using the invite link on this page.",
    },

    { key: "hAccess", label: "Access", type: "heading" },
    {
      key: "admins",
      label:
        "Admins (roles/users who can bypass restrictions and use every command)",
      type: "list",
      default: [],
      addLabel: "+ Add admin",
      fields: [
        {
          key: "targetType",
          label: "Type",
          type: "select",
          options: ["role", "user"],
          default: "role",
        },
        { key: "roleId", label: "Role", type: "role" },
        {
          key: "userId",
          label: "User (search by name or paste an ID)",
          type: "user",
        },
      ],
    },
    {
      key: "allowed",
      label:
        "Default allowed roles/users (blank = everyone can use non-admin-only commands)",
      type: "list",
      default: [],
      help: "Used by any command that has no roles/users of its own. Admins always bypass this list.",
      addLabel: "+ Add someone",
      fields: [
        {
          key: "targetType",
          label: "Type",
          type: "select",
          options: ["role", "user"],
          default: "role",
        },
        { key: "roleId", label: "Role", type: "role" },
        {
          key: "userId",
          label: "User (search by name or paste an ID)",
          type: "user",
        },
      ],
    },
    {
      key: "commands",
      label: "Commands",
      type: "list",
      default: [],
      help: "Rename a command, add aliases, choose who can use it, and edit its help text.",
      addLabel: "+ Add command",
      fields: [
        { key: "base", label: "Original name", type: "text" },
        {
          key: "name",
          label: "Command name",
          type: "text",
          placeholder: "avatar",
        },
        {
          key: "aliases",
          label: "Aliases (comma separated)",
          type: "text",
          placeholder: "av, pic",
        },
        { key: "enabled", label: "Enabled", type: "boolean", default: true },
        {
          key: "adminOnly",
          label: "Admins only",
          type: "boolean",
          default: false,
        },
        {
          key: "targets",
          label: "Who can use (roles/users)",
          type: "list",
          default: [],
          addLabel: "+ Add role/user",
          fields: [
            {
              key: "targetType",
              label: "Type",
              type: "select",
              options: ["role", "user"],
              default: "role",
            },
            { key: "roleId", label: "Role", type: "role" },
            {
              key: "userId",
              label: "User (search by name or paste an ID)",
              type: "user",
            },
          ],
        },
        { key: "description", label: "Help text", type: "text" },
      ],
    },

    { key: "hMod", label: "Moderation", type: "heading" },
    {
      key: "muteMode",
      label: "Mute method",
      type: "select",
      options: ["timeout", "role"],
      default: "timeout",
      help: "timeout = Discord’s built-in timeout (max 28 days). role = assign a mute role you create with Send Messages disabled.",
    },
    {
      key: "muteRole",
      label: "Mute role (only used in role mode)",
      type: "role",
    },
    {
      key: "defaultMuteMinutes",
      label: "Default mute length when no duration is given (minutes)",
      type: "number",
      default: 10,
    },
    {
      key: "maxMuteMinutes",
      label: "Maximum mute length (minutes, max 40320)",
      type: "number",
      default: 40320,
    },
    {
      key: "banDeleteSeconds",
      label:
        "Ban: delete recent message history (seconds, 0 = none, max 604800)",
      type: "number",
      default: 0,
    },
    {
      key: "logChannel",
      label: "Moderation log channel (optional)",
      type: "channel",
    },
    {
      key: "twitchChannel",
      label:
        "Twitch channel for ?live (leave blank to use the Twitch Live Indicator channel)",
      type: "text",
    },
  ],
  actions: [
    { id: "check", label: "Check configuration" },
    { id: "slash", label: "Refresh / commands" },
  ],
  async runAction(id = "check") {
    const c = ctx?.config;
    if (!c) throw new Error("Enable the Commands module and Save first");
    if (id === "slash") {
      if (!c.slashCommands)
        throw new Error('Tick "Enable slash commands (/)" and Save first');
      const r = await registerSlash();
      status = { ...status, slash: { ...r } };
      if (r.error) throw new Error(r.error);
      return `Registered ${r.count} slash command(s) in ${r.guilds} server(s)`;
    }
    const problems = [];
    if (!String(c.prefix || "").trim()) problems.push("prefix is blank");
    if (!Object.keys(commands).length) problems.push("no commands registered");
    const names = Object.keys(commands)
      .flatMap((base) => [
        commandDef(c, base).name,
        ...parseAliases(commandDef(c, base).aliases),
      ])
      .map((x) => String(x || "").toLowerCase());
    for (const base of Object.keys(commands))
      if (!String(commandDef(c, base).name || "").trim())
        problems.push(`${base} has a blank name`);
    const dupes = [
      ...new Set(names.filter((n, i) => n && names.indexOf(n) !== i)),
    ];
    if (dupes.length)
      problems.push("duplicate command names: " + dupes.join(", "));
    if (c.slashCommands) {
      const wanted = new Set(names.map(slashName).filter(Boolean));
      if (slashDefinitions(c).length < wanted.size)
        problems.push(
          "some names/aliases are not valid for / (use a–z, 0–9, - or _)",
        );
      if (wanted.size > 100)
        problems.push("too many names/aliases for / (Discord allows 100)");
    }
    if (c.muteMode === "role" && !c.muteRole)
      problems.push("role mode needs a mute role");
    if (!client.guilds.cache.size)
      problems.push("the bot is not in any servers");
    for (const g of client.guilds.cache.values()) {
      const me = g.members.me;
      if (!me?.permissions.has(PermissionFlagsBits.SendMessages))
        problems.push(`cannot send messages in ${g.name}`);
      if (!c.muteMode || c.muteMode === "timeout") {
        if (!me?.permissions.has(PermissionFlagsBits.ModerateMembers))
          problems.push(`needs Moderate Members in ${g.name} for timeouts`);
      }
      if (c.muteMode === "role") {
        if (!me?.permissions.has(PermissionFlagsBits.ManageRoles))
          problems.push(`needs Manage Roles in ${g.name} for role mutes`);
        const role = g.roles.cache.get(c.muteRole);
        if (c.muteRole && role && role.position >= me.roles.highest.position)
          problems.push(`move my role above "${role.name}" in ${g.name}`);
      }
      if (
        commandDef(c, "ban").enabled &&
        !me?.permissions.has(PermissionFlagsBits.BanMembers)
      )
        problems.push(`needs Ban Members in ${g.name}`);
      if (
        commandDef(c, "kick").enabled &&
        !me?.permissions.has(PermissionFlagsBits.KickMembers)
      )
        problems.push(`needs Kick Members in ${g.name}`);
    }
    if (problems.length) throw new Error(problems.join("; "));
    const slash = c.slashCommands
      ? `, ${slashStatus.count} slash command(s)`
      : "";
    return `Ready — prefix "${c.prefix}", ${Object.keys(commands).length} commands${slash}`;
  },
  async start(context) {
    ctx = context;
    client = context.client;
    prefix = () => String(ctx.config.prefix || "?").trim() || "?";
    load();
    slashStatus = {
      count: slashDefinitions(ctx.config).length,
      guilds: 0,
      error: ctx.config.slashCommands ? null : "Disabled",
    };
    status = {
      running: true,
      error:
        ctx.config.muteMode === "role" && !ctx.config.muteRole
          ? "Role mute mode needs a mute role"
          : null,
      commands: commandInfo(),
      slash: { ...slashStatus },
    };
    client.on(Events.MessageCreate, onMessage);
    client.on(Events.InteractionCreate, onInteraction);
    client.on(Events.GuildCreate, onGuildCreate);
    timer = setInterval(tick, CLEAN_MS);
    if (ctx.config.slashCommands) {
      registerSlash()
        .then(() => {
          if (ctx) status = { ...status, slash: { ...slashStatus } };
        })
        .catch((e) =>
          ctx?.log("commands: slash registration error:", e.message),
        );
    }
  },
  async stop() {
    client?.off(Events.MessageCreate, onMessage);
    client?.off(Events.InteractionCreate, onInteraction);
    client?.off(Events.GuildCreate, onGuildCreate);
    clearInterval(timer);
    timer = null;
    lastRun = new Map();
    ctx = null;
    client = null;
    status = {
      running: false,
      error: null,
      commands: commandInfo(),
      slash: { ...slashStatus },
    };
  },
  getStatus: () => status,
};
