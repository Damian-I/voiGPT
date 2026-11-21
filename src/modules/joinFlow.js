// Shared "a member joined" plumbing for Member Joins, Auto Role and Welcome DM:
// ignore bots, and optionally hold off until the member accepts the server rules (membership screening).
export function joinFlow(getCtx, action) {
  const pending = new Set();
  return {
    async onAdd(member) {
      const c = getCtx()?.config;
      if (!c || (member.user.bot && c.ignoreBots)) return;
      if (c.waitScreening && member.pending) { pending.add(member.id); return; }
      await action(member, c);
    },
    async onUpdate(_old, now) {
      const c = getCtx()?.config;
      if (!c || !pending.has(now.id) || now.pending) return;
      pending.delete(now.id);
      await action(now, c);
    },
    clear: () => pending.clear(),
  };
}
