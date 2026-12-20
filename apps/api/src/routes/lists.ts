import type { FastifyInstance } from 'fastify';
import { fetchList, LIST_KINDS, SPECIAL_PAGES, toSourceTitles, type ListKind, type ListParams } from '@wi/core';
import { bad, body, site, tokenOf } from '../http';

const str = (v: unknown, max = 500) => (typeof v === 'string' ? v.slice(0, max) : undefined);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : undefined);

export function params(v: unknown): ListParams {
  const p = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const f = (p.filter && typeof p.filter === 'object' ? p.filter : {}) as Record<string, unknown>;
  const red = str(f.redirects);
  return {
    title: str(p.title, 255),
    query: str(p.query, 1000),
    user: str(p.user, 255),
    depth: num(p.depth),
    days: num(p.days),
    from: str(p.from, 40),
    to: str(p.to, 40),
    onlyNew: p.onlyNew === true,
    psid: str(p.psid, 20),
    wanted: ['templates', 'categories', 'pages'].includes(String(p.wanted)) ? (p.wanted as ListParams['wanted']) : undefined,
    special: (SPECIAL_PAGES as readonly string[]).includes(String(p.special)) ? (p.special as ListParams['special']) : undefined,
    titles: Array.isArray(p.titles) ? p.titles.filter((t): t is string => typeof t === 'string').slice(0, 5) : undefined,
    namespaces: Array.isArray(p.namespaces) ? p.namespaces.map(Number).filter((n) => Number.isInteger(n) && n >= 0).slice(0, 30) : undefined,
    filter: { include: str(f.include, 200), exclude: str(f.exclude, 200), redirects: red === 'only' || red === 'none' ? red : 'any' },
  };
}

export default async function listRoutes(app: FastifyInstance) {
  app.get('/api/namespaces', async (req) => {
    const wiki = await site((req.query as Record<string, unknown>).wiki);
    const namespaces = [...wiki.namespaces.values()].filter((n) => n.id >= 0).sort((a, b) => a.id - b.id).map((n) => ({ id: n.id, name: n.name }));
    return { namespaces };
  });

  app.get('/api/lists/kinds', async () => ({ kinds: LIST_KINDS, special: SPECIAL_PAGES }));

  app.post('/api/lists', async (req) => {
    const b = body(req);
    const kind = String(b.kind) as ListKind;
    if (!LIST_KINDS.includes(kind)) throw bad('Unknown list kind.');
    const wiki = await site(b.wiki);
    const token = kind === 'watchlist' ? await tokenOf(req) : undefined;
    const limit = num(b.limit) ?? 500;
    const result = await fetchList(wiki, kind, params(b.params), limit, token);
    if (b.mapTo) {
      const to = await site(b.mapTo);
      return { titles: toSourceTitles(wiki, to, result.titles), truncated: result.truncated };
    }
    return result;
  });
}
