import type { FastifyInstance } from 'fastify';
import { searchNamespaces, searchPages, type SearchSort } from '@wi/core';
import { site } from '../http';

const SORTS: SearchSort[] = ['relevance', 'edited', 'created', 'title'];
const s = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const n = (v: unknown) => {
  const x = Number(v);
  return Number.isFinite(x) && x > 0 ? Math.floor(x) : undefined;
};

export default async function searchRoutes(app: FastifyInstance) {
  app.get('/api/search', { config: { rateLimit: { max: 240, timeWindow: '1 minute' } } }, async (req) => {
    const q = req.query as Record<string, unknown>;
    const w = await site(q.wiki);
    const ns = s(q.ns, 200).split(/[|,]/).map((x) => Number(x)).filter((x) => Number.isInteger(x) && x >= 0).slice(0, 30);
    const sort = SORTS.includes(q.sort as SearchSort) ? (q.sort as SearchSort) : 'relevance';
    return searchPages(w, {
      q: s(q.q, 300), ns, category: s(q.cat, 255), titleOnly: q.title === '1', sort,
      after: s(q.after, 10), before: s(q.before, 10), minSize: n(q.min), maxSize: n(q.max), offset: n(q.offset), limit: n(q.limit),
    });
  });

  app.get('/api/search/ns', async (req, reply) => {
    const q = req.query as Record<string, unknown>;
    reply.header('Cache-Control', 'private, max-age=3600');
    return { namespaces: searchNamespaces(await site(q.wiki)) };
  });
}
