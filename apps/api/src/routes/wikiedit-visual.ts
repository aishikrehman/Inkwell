import type { FastifyInstance } from 'fastify';
import { htmlToWikitext, parsoidAvailable, wikitextToHtml } from '@wi/core';
import { bad, body, site, text, title } from '../http';

const MAX_TEXT = 2_000_000;
const MAX_HTML = 12_000_000;
const BODY_LIMIT = 2 * MAX_HTML + 1024 * 1024;

function sized(v: unknown): string {
  const s = text(v);
  if (s.length > MAX_TEXT) throw bad('The text is too long.');
  return s;
}

function html(v: unknown, required = true): string {
  if (v === undefined || v === null || v === '') {
    if (required) throw bad('Give the page HTML.');
    return '';
  }
  if (typeof v !== 'string') throw bad('Give the page HTML.');
  if (v.length > MAX_HTML) throw bad('The page is too long for visual editing.');
  return v;
}

export default async function wikieditVisualRoutes(app: FastifyInstance) {
  app.get('/api/wikiedit/visual/available', async (req) => {
    const q = req.query as Record<string, unknown>;
    return parsoidAvailable(await site(q.wiki));
  });

  app.post('/api/wikiedit/visual/html', { bodyLimit: BODY_LIMIT }, async (req) => {
    const b = body(req);
    const s = await site(b.wiki);
    return { html: await wikitextToHtml(s, title(b.title), sized(b.text)) };
  });

  app.post('/api/wikiedit/visual/wikitext', { bodyLimit: BODY_LIMIT }, async (req) => {
    const b = body(req);
    const s = await site(b.wiki);
    const page = title(b.title);
    const originalHtml = html(b.originalHtml, false);
    const original = originalHtml && typeof b.originalText === 'string' ? { html: originalHtml, wikitext: sized(b.originalText) } : undefined;
    return { text: await htmlToWikitext(s, page, html(b.html), original) };
  });
}
