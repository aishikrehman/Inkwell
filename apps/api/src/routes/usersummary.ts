import type { FastifyInstance } from 'fastify';
import { NoSuchUser, cleanUser, globalContribs, globalUser, userSummary, wiki as wikiRef } from '@wi/core';
import { HttpError, bad, site } from '../http';

function userParam(v: unknown, prefixes: string[] = []): string {
  const u = cleanUser(typeof v === 'string' ? v : '', prefixes);
  if (!u) throw bad('Give a user name.');
  if (u.length > 85 || /[#<>[\]|{}\n]/.test(u)) throw bad('This is not a valid user name.');
  return u;
}

export default async function userSummaryRoutes(app: FastifyInstance) {
  app.get('/api/usersummary', async (req) => {
    const q = req.query as Record<string, string>;
    const info = await site(q.wiki);
    const w = await wikiRef(info.dbname);
    const prefixes = [...info.lookup].filter(([, id]) => id === 2).map(([k]) => k);
    const user = userParam(q.user, prefixes);
    try {
      const [summary, g] = await Promise.all([userSummary({ wiki: w.dbname, url: w.url }, user), globalUser(user).catch(() => null)]);
      const nsNames = Object.fromEntries([...info.namespaces.values()].filter((n) => n.id >= 0).map((n) => [n.id, n.name]));
      return {
        summary,
        nsNames,
        global: g ? { name: g.name, home: g.home, registration: g.registration, editcount: g.editcount, groups: g.groups, locked: g.locked, accounts: g.accounts } : null,
      };
    } catch (e) {
      if (e instanceof NoSuchUser) throw new HttpError(404, 'There is no user with this name on this wiki.', 'nouser');
      throw e;
    }
  });

  app.get('/api/usersummary/global', async (req) => {
    const user = userParam((req.query as Record<string, string>).user);
    const g = await globalUser(user);
    if (!g) throw new HttpError(404, 'There is no global account with this name.', 'nouser');
    return { edits: await globalContribs(g.accounts, g.name) };
  });
}
