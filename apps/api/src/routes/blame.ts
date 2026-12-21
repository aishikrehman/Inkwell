import type { FastifyInstance } from 'fastify';
import { blameCompare, blameHistory, blameText, readPage, wikiwhoLang, WikiError } from '@wi/core';
import { bad, body, revid, site, title } from '../http';

const intIn = (v: unknown, min: number, max: number, dflt: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.min(max, Math.max(min, n)) : dflt;
};

export default async function blameRoutes(app: FastifyInstance) {
  app.get('/api/blame/source', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    const page = await readPage(target, title(q.title), true);
    if (!page) throw new WikiError('missingtitle', `${title(q.title)} does not exist.`);
    return { title: page.title, revid: page.revid, text: page.text, wikiwho: !!wikiwhoLang(target) };
  });

  app.post('/api/blame/find', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    const snippet = typeof b.text === 'string' ? b.text : '';
    if (!snippet.trim()) throw bad('Give the text to look for.');
    if (snippet.length > 2000) throw bad('The text is too long. Give at most 2000 characters.');
    const method = b.method === 'wikiwho' || b.method === 'bisect' ? b.method : 'auto';
    return blameText(target, t, snippet, {
      method,
      exact: b.exact === true,
      earliest: b.earliest !== false,
      depth: intIn(b.depth, 50, 50000, 5000),
      maxRequests: intIn(b.maxRequests, 5, 200, 60),
    });
  });

  app.get('/api/blame/history', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    const h = await blameHistory(target, title(q.title), intIn(q.limit, 10, 5000, 500));
    return { ...h, wikiwho: !!wikiwhoLang(target) };
  });

  app.get('/api/blame/compare', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    const to = revid(q.to);
    if (!to) throw bad('Give the newer revision.');
    const from = q.from === '0' || q.from === 0 ? 0 : revid(q.from) || 0;
    if (from && from >= to) throw bad('The older revision must come first.');
    return blameCompare(target, from, to);
  });
}
