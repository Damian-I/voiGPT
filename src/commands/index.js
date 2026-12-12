// One file per prefix command. To add one: copy av.js, then list it here.
//   name, description, usage      shown in ?help and the panel
//   adminOnly: true               only admins can use it; never registered as a / command, and only shown in ?help to people allowed to use it
//   manager: true                 admins + the panel's "response managers" (used by ?cmd); also never a / command
//   slash: [options]              Discord option definitions, in the order the command expects them
//   run(msg, args, env)           env = { client, config, log, prefix(), isAdmin(member), usage(msg, name), listFor(member, { slash }), responses }
import help from './help.js';
import av from './av.js';
import emoji from './emoji.js';
import mute from './mute.js';
import unmute from './unmute.js';
import kick from './kick.js';
import ban from './ban.js';
import unban from './unban.js';
import cmd from './cmd.js';
import social from './social.js';

export const builtins = [help, av, emoji, mute, unmute, kick, ban, unban, cmd, social];
