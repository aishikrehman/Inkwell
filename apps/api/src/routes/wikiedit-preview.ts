import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { call, loadTypoList, typoHits, TtlCache } from '@wi/core';
import { bad, body, site, text, title } from '../http';

const MAX_TEXT = 2_000_000;
const BODY_LIMIT = 8 * 1024 * 1024;

interface PreviewSection { index: number; level: number; line: string; anchor: string }
interface Preview { html: string; sections: PreviewSection[]; base: string; lang: string }

const cache = new TtlCache<Promise<Preview>>(60_000);
const spellCache = new TtlCache<Promise<{ from: number; to: number; word: string; fix: string }[]>>(120_000);
const partCache = new TtlCache<Promise<string>>(120_000);
const MAX_PARTS = 6;
const MAX_PART = 200_000;

const REFS = /<div class="mw-references-wrap[^"]*">[\s\S]*?<\/div>|<ol class="references">[\s\S]*?<\/ol>/g;

function inner(html: string): string {
  const m = /^\s*<div class="mw-content-[a-z]+ mw-parser-output"[^>]*>([\s\S]*)<\/div>\s*$/.exec(html);
  return (m ? m[1] : html).replace(REFS, '');
}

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

  app.post('/api/wikiedit/preview/parts', { bodyLimit: BODY_LIMIT, config: { rateLimit: { max: 600, timeWindow: '1 minute' } } }, async (req) => {
    const b = body(req);
    const s = await site(b.wiki);
    const page = title(b.title);
    const list = Array.isArray(b.parts) ? b.parts.slice(0, MAX_PARTS) : [];
    const parts = await Promise.all(list.map(async (x: unknown) => {
      const o = (x || {}) as Record<string, unknown>;
      const i = Number(o.i);
      const wt = text(o.text);
      if (!Number.isInteger(i) || i < 0 || wt.length > MAX_PART) throw bad('Bad part.');
      if (!wt.trim()) return { i, html: '' };
      const key = `${s.dbname}\n${page}\n${createHash('sha1').update(wt).digest('hex')}`;
      let job = partCache.get(key);
      if (!job) {
        job = call(s.api, {
          action: 'parse', title: page, text: wt + '\n<references />', contentmodel: 'wikitext', prop: 'text', pst: true,
          disableeditsection: true, disablelimitreport: true, disabletoc: true, formatversion: 2,
        }, { post: true }).then((d) => inner(typeof d.parse?.text === 'string' ? d.parse.text : ''));
        partCache.set(key, job);
        job.catch(() => partCache.dropPrefix(key));
      }
      return { i, html: await job };
    }));
    return { parts };
  });

  app.post('/api/wikiedit/spell', { bodyLimit: BODY_LIMIT, config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req) => {
    const b = body(req);
    const s = await site(b.wiki);
    const wikitext = sized(b.text);
    const list = await loadTypoList(s).catch(() => null);
    if (!list?.compiled.length) return { hits: [], list: null };
    const key = `${s.dbname}\n${list.revid}\n${createHash('sha1').update(wikitext).digest('hex')}`;
    let job = spellCache.get(key);
    if (!job) {
      job = Promise.resolve(typoHits(wikitext, [{ source: list.page, compiled: list.compiled }]).slice(0, 500).map((h) => {
        const lead = h.from.length - h.from.trimStart().length;
        const tail = h.from.length - h.from.trimEnd().length;
        const word = h.from.trim();
        const fix = h.to.slice(h.to.length - h.to.trimStart().length, h.to.trimEnd().length) || h.to.trim();
        return { from: h.start + lead, to: h.end - tail, word, fix };
      }).filter((h) => h.to > h.from && h.word !== h.fix));
      spellCache.set(key, job);
    }
    return { hits: await job, list: list.page };
  });
}
