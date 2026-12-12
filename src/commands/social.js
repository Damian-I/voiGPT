import { getModuleConfig, setModuleConfig } from '../config.js';
import socialHub, { hubEmbed, hubText } from '../modules/socialHub.js';
import { reply } from './util.js';

const low = s => String(s ?? '').trim().toLowerCase();

export default {
  name: 'social',
  description: 'Show the social links',
  usage: '[list | add Section | Name | link | note | icon  (note, icon optional) | remove Name]',
  slash: [],
  async run(msg, args, env) {
    const m = /^(\S*)\s*([\s\S]*)$/.exec(String(args || '').trim());
    const sub = low(m[1]), rest = m[2].trim();
    // a deep copy, so editing never changes the module's shared defaults
    const c = structuredClone(getModuleConfig(socialHub, msg.guild.id));
    const sections = Array.isArray(c.sections) ? c.sections : (c.sections = []);

    if (!sub) {
      const embed = hubEmbed(c);
      return reply(msg, embed ? '' : 'No social links have been added yet.', embed);
    }
    if (!env.isManager(msg.member)) return reply(msg, 'Only admins and response managers can change the social links.');

    if (sub === 'list') {
      const lines = sections.map(s => `**${s.heading || '(no heading)'}**: ${(s.links || []).map(l => l.label).join(', ') || 'empty'}`);
      return reply(msg, lines.join('\n').slice(0, 2000) || 'No links yet.');
    }

    let done;
    if (sub === 'add') {
      const [heading, label, rawUrl, note = '', emoji = '🔗'] = rest.split('|').map(x => x.trim());
      const url = String(rawUrl || '').replace(/^<|>$/g, '');
      if (!heading || !label || !/^https?:\/\/\S+$/i.test(url)) return env.usage(msg, 'social');
      if (sections.some(s => (s.links || []).some(l => low(l.label) === low(label)))) return reply(msg, `There is already a link called ${label}.`);
      // part of a heading is enough, e.g. "main"
      let section = sections.find(s => low(s.heading) === low(heading)) || sections.find(s => low(s.heading).includes(low(heading)));
      const created = !section;
      if (created) sections.push(section = { heading, links: [] });
      (section.links ||= []).push({ emoji, label, url, note });
      done = `Added ${label} to ${section.heading}${created ? ' (new section)' : ''}.`;
    } else if (['remove', 'delete', 'del'].includes(sub)) {
      const all = sections.flatMap(s => (s.links || []).map(l => ({ s, l })));
      let hits = all.filter(x => low(x.l.label) === low(rest));
      if (!hits.length && rest) hits = all.filter(x => low(x.l.label).includes(low(rest)));
      if (hits.length !== 1) return reply(msg, hits.length ? 'That matches several links: ' + hits.map(x => x.l.label).join(', ') : 'I couldn’t find that link. Try the list option.');
      const [{ s, l }] = hits;
      s.links.splice(s.links.indexOf(l), 1);
      if (!s.links.length) sections.splice(sections.indexOf(s), 1);
      done = `Removed ${l.label}.`;
    } else return env.usage(msg, 'social');

    if (hubText(c).length > 4096) return reply(msg, 'That would make the embed too long. Remove something first.');
    setModuleConfig(socialHub.id, { ...c, enabled: true }, msg.guild.id);
    await reply(msg, done);
  },
};
