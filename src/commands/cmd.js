import { reply } from './util.js';

// Manage the simple text responses from Discord. Usable by admins and the "response managers" in the panel.
export default {
  name: 'cmd',
  description: 'Create, edit, remove or list simple text-response commands',
  usage: 'add <name> <response> | edit <name> <response> | remove <name> | list',
  manager: true,
  slash: [],
  async run(msg, args, env) {
    const m = /^(\S+)(?:\s+(\S+))?(?:\s+([\s\S]+))?$/.exec(String(args || '').trim());
    const sub = m?.[1]?.toLowerCase(), name = m?.[2], text = m?.[3];
    const r = env.responses;
    if (sub === 'list') {
      const names = r.names();
      return reply(msg, names.length ? 'Simple responses: ' + names.map(n => `\`${env.prefix()}${n}\``).join(', ') : 'There are no simple responses yet.');
    }
    if (!name) return env.usage(msg, 'cmd');
    let err;
    if (sub === 'add' && text) err = r.add(name, text);
    else if (sub === 'edit' && text) err = r.edit(name, text);
    else if (['remove', 'delete', 'del'].includes(sub)) err = r.remove(name);
    else return env.usage(msg, 'cmd');
    await reply(msg, err || (sub === 'add' ? `Created \`${env.prefix()}${name.toLowerCase()}\`.` : sub === 'edit' ? `Updated \`${env.prefix()}${name.toLowerCase()}\`.` : `Removed \`${name.toLowerCase()}\`.`));
  },
};
