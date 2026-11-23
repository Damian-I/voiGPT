import { ActivityType } from 'discord.js';
import { setBasePresence } from '../presence.js';

const TYPES = ['None', 'Playing', 'Watching', 'Listening', 'Competing'];

export default {
  id: 'botStatus',
  name: 'Bot Status',
  description: 'What the bot shows under its name: online, idle or do-not-disturb, plus an optional "Playing / Watching / Listening to / Competing in" line. A live Twitch stream temporarily replaces it.',
  schema: [
    { key: 'status', label: 'Presence', type: 'select', options: ['online', 'idle', 'dnd', 'invisible'], default: 'online' },
    { key: 'type', label: 'Activity type', type: 'select', options: TYPES, default: 'Watching' },
    { key: 'text', label: 'Activity text (blank = none)', type: 'emoji', default: '', placeholder: 'over the server' },
  ],
  async start({ config: c }) {
    const text = String(c.text || '').trim().slice(0, 128);
    const type = ActivityType[c.type];
    setBasePresence({
      status: c.status || 'online',
      activities: text && c.type !== 'None' && type !== undefined ? [{ name: text, type }] : [],
    });
  },
  async stop() { setBasePresence(null); },
  getStatus: () => null,
};
