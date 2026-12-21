import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { call, TtlCache } from '@wi/core';
import { bad, body, site, text, title } from '../http';

const MAX_TEXT = 2_000_000;
const BODY_LIMIT = 8 * 1024 * 1024;

interface PreviewSection { index: number; level: number; line: string; anchor: string }
interface Preview { html: string; sections: PreviewSection[]; base: string; lang: string }

const cache = new TtlCache<Promise<Preview>>(60_000);

function sized(v: unknown): string {
  const s = text(v);
  if (s.length > MAX_TEXT) throw bad('The text is too long.');
  return s;
}

const plain = (s: string) => s.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").trim();

export default async function wikieditPreviewRoutes(app: FastifyInstance) {
  app.post('/api/wikiedit/preview', { bodyLimit: BODY_LIMIT, config: { rateLimit: { max: 90, timeWindow: '1 minute' } } }, async (req) => {
    const b = body(req);
    const s = await site(b.wiki);
    const page = title(b.title);
    const wikitext = sized(b.text);
    const key = `${s.dbname}\n${page}\n${createHash('sha1').update(wikitext).digest('hex')}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const job = (async (): Promise<Preview> => {
      const d = await call(s.api, {
        action: 'parse', title: page, text: wikitext, contentmodel: 'wikitext', prop: 'text|sections', pst: true,
        disableeditsection: true, disablelimitreport: true, formatversion: 2,
      }, { post: true });
      const p = d.parse || {};
      const sections: PreviewSection[] = (Array.isArray(p.sections) ? p.sections : [])
        .filter((x: Record<string, unknown>) => /^\d+$/.test(String(x.index)))
        .map((x: Record<string, unknown>) => ({ index: Number(x.index), level: Number(x.level) || 2, line: plain(String(x.line ?? '')), anchor: String(x.anchor ?? '') }));
      const server = s.server.startsWith('//') ? 'https:' + s.server : s.server;
      return { html: typeof p.text === 'string' ? p.text : String(p.text?.['*'] ?? ''), sections, base: server + '/', lang: s.lang };
    })();
    cache.set(key, job);
    job.catch(() => cache.dropPrefix(key));
    return job;
  });
}
