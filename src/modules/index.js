// To add a feature: create a file exporting a module (see botStatus.js) and add it here.
import botStatus from './botStatus.js';
import twitchLive from './twitchLive.js';
import twitchNotify from './twitchNotify.js';
import starboard from './starboard.js';
import reactionRoles from './reactionRoles.js';
import memberJoin from './memberJoin.js';
import autoRole from './autoRole.js';
import welcomeDm from './welcomeDm.js';
import memberLeave from './memberLeave.js';
import serverBoost from './serverBoost.js';
import variables from './variables.js';
import commands from './commands.js';
import socialHub from './socialHub.js';
export const modules = [botStatus, twitchLive, twitchNotify, starboard, reactionRoles, memberJoin, autoRole, welcomeDm, memberLeave, serverBoost, variables, socialHub, commands];
