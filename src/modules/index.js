// To add a feature: create a file exporting a module (see twitchLive.js) and add it here.
import twitchLive from './twitchLive.js';
import starboard from './starboard.js';
import reactionRoles from './reactionRoles.js';
import memberJoin from './memberJoin.js';
import memberLeave from './memberLeave.js';
import serverBoost from './serverBoost.js';
export const modules = [twitchLive, starboard, reactionRoles, memberJoin, memberLeave, serverBoost];
