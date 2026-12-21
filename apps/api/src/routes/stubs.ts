import type { FastifyInstance } from 'fastify';
import { findStubs, stubDefaults, stubSources, type StubFrom } from '@wi/core';
import { bad, body, site, title, titles } from '../http';

const FROM: StubFrom[] = ['category', 'template', 'short', 'list'];
const num = (v: unknown, lo: number, hi: number, dflt: number) => {
  const n = Number(v);
  return Number.isFinite(n) && v !== '' && v !== null && v !== undefined ? Math.min(hi, Math.max(lo, Math.round(n))) : dflt;
};

export default async function stubsRoutes(app: FastifyInstance) {
  app.get('/api/stubs/defaults', async (req) => {
    const q = req.query as Record<string, unknown>;
    return stubDefaults(await site(q.wiki));
  });

  app.post('/api/stubs/find', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const from = FROM.includes(b.from as StubFrom) ? (b.from as StubFrom) : null;
    if (!from) throw bad('Choose where to look for stubs.');
    const name = from === 'category' || from === 'template' ? title(b.name, from) : undefined;
    return findStubs(target, {
      from,
      name,
      titles: from === 'list' ? titles(b.titles) : undefined,
      maxBytes: num(b.maxBytes, 0, 1_000_000, 3000),
      depth: num(b.depth, 0, 3, 0),
      limit: num(b.limit, 1, 5000, 500),
    });
  });

  app.get('/api/stubs/sources', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    const prefer = typeof q.prefer === 'string' ? q.prefer.split(',').map((x) => x.trim()).filter((x) => /^[a-z0-9_-]{1,40}$/.test(x)).slice(0, 10) : [];
    return stubSources(target, title(q.title), { top: num(q.top, 1, 30, 8), prefer });
  });
}
