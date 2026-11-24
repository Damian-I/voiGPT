import { reply } from './util.js';

const line = e => `**${e.label}** — ${e.description}${e.usage ? `\n  ${e.label} ${e.usage}` : ''}`;

export default {
  name: 'help',
  description: 'List the commands you can use',
  usage: '',
  async run(msg, _args, env) {
    // env.listFor only returns what this member may use. Admin-only commands are included on the prefix
    // surface for people allowed to run them, and never on the / surface.
    const all = env.listFor(msg.member, { slash: !!msg.slash });
    const open = all.filter(e => !e.restricted), restricted = all.filter(e => e.restricted);
    if (!all.length) return reply(msg, 'There are no commands available to you.');
    let text = 'Commands you can use:\n' + open.map(line).join('\n');
    if (restricted.length) text += '\n\nAdmin commands:\n' + restricted.map(line).join('\n');
    await reply(msg, text.length > 1990 ? text.slice(0, 1987) + '…' : text);
  },
};
