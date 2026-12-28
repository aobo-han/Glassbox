import { randomUUID } from 'node:crypto';

const visitors = new Map();

export function issueSession(id) {
  const ticket = randomUUID();
  const now = Date.now();
  for (const [k, v] of visitors) if (v.until <= now) visitors.delete(k);
  visitors.set(ticket, { id, until: now + 1800000 });
  return 'manyu_research=' + ticket + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=1800';
}

export function current(cookie = '', logout = false) {
  const ticket = cookie.match(/(?:^|; *)manyu_research=([^;]+)/)?.[1];
  const session = visitors.get(ticket);
  if (logout || (session && session.until <= Date.now())) visitors.delete(ticket);
  else return session?.id;
}
