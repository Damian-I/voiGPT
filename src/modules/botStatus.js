import { ActivityType } from 'discord.js';
import { setBasePresence } from '../presence.js';

const TYPES = ['None', 'Playing', 'Watching', 'Listening', 'Competing'];
const MIN_MINUTES = 1;
const DEFAULT_MINUTES = 60;   // 1 hour

let timer = null;
let options = null;
let current = -1;

// texts: [{ text }] -> a list of activity lines to pick from (old single "text" still works)
function textsFrom(c) {
  const rows = Array.isArray(c.texts) ? c.texts : (c.text ? [{ text: c.text }] : []);
  return rows.map(r => String(r?.text ?? '').trim().slice(0, 128)).filter(Boolean);
}

function apply() {
  if (!options) return;
  const { status, type, texts } = options;
  const text = texts[current] || '';
  const activityType = ActivityType[type];
  setBasePresence({
    status,
    activities: text && type !== 'None' && activityType !== undefined ? [{ name: text, type: activityType }] : [],
  });
}

function pick() {
  if (options.texts.length < 2) current = 0;
  else {
    // avoid picking the same text twice in a row
    let next;
    do { next = Math.floor(Math.random() * options.texts.length); } while (next === current);
    current = next;
  }
  apply();
}

export default {
  id: 'botStatus',
  scope: 'global',   // the bot has one status for all servers
  name: 'Bot Status',
  description: 'What the bot shows under its name: online, idle or do-not-disturb, plus an optional "Playing / Watching / Listening to / Competing in" line. Add several activity texts to switch between them randomly. A live Twitch stream temporarily replaces it.',
  schema: [
    { key: 'status', label: 'Presence', type: 'select', options: ['online', 'idle', 'dnd', 'invisible'], default: 'online' },
    { key: 'type', label: 'Activity type', type: 'select', options: TYPES, default: 'Watching' },
    {
      key: 'texts', label: 'Activity texts', type: 'list', addLabel: '+ Add activity text', default: [{}],
      help: 'One line at a time is shown. Add several to switch between them; blank lines are skipped.',
      fields: [{ key: 'text', label: 'Activity text', type: 'emoji', placeholder: 'over the server' }],
    },
    { key: 'changeMinutes', label: 'Change every (minutes)', type: 'number', default: DEFAULT_MINUTES, help: `How often a different text is picked (minimum ${MIN_MINUTES} minute; 60 = 1 hour). Only used when there is more than one text.` },
  ],
  async start({ config: c }) {
    clearInterval(timer); timer = null;
    const texts = textsFrom(c);
    options = { status: c.status || 'online', type: c.type, texts };
    pick();
    const raw = Number(c.changeMinutes);
    const minutes = Math.max(MIN_MINUTES, Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_MINUTES);
    if (texts.length > 1 && c.type !== 'None' && ActivityType[c.type] !== undefined) {
      timer = setInterval(pick, minutes * 60_000);
    }
  },
  async stop() {
    clearInterval(timer); timer = null; options = null; current = -1;
    setBasePresence(null);
  },
  getStatus: () => null,
};
