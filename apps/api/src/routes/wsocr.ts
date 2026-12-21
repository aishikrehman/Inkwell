import { SITE_NAME } from '@wi/shared';
import type { FastifyInstance } from 'fastify';
import {
  diff, isOcrEngine, isLangCode, MAX_OCR_PAGES, ocrPagesOfIndex, ocrPageStatus, pageImage, planOcrPage, proofreadConfig, rangeTitles, runOcr, saveOcrPage, splitTitle, WikiError, type SiteInfo,
} from '@wi/core';
import { logEdit } from '../edits';
import { bad, body, site, text, title, titles, tokenOf } from '../http';

const pageNsCache = new Map<string, { at: number; ns: Promise<number> }>();

function pageNs(wiki: SiteInfo): Promise<number> {
  const hit = pageNsCache.get(wiki.dbname);
  if (hit && Date.now() - hit.at < 3600_000) return hit.ns;
  const ns = proofreadConfig(wiki).then((c) => c.pageNs);
  pageNsCache.set(wiki.dbname, { at: Date.now(), ns });
  ns.catch(() => pageNsCache.delete(wiki.dbname));
  return ns;
}

async function pageTitle(wiki: SiteInfo, v: unknown): Promise<string> {
  const t = title(v);
  if (splitTitle(wiki, t).ns !== (await pageNs(wiki))) throw bad('Give a page in the Page namespace.', 'notpage');
  return t;
}

function width(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= 200 && n <= 4000 ? Math.round(n) : 1500;
}

function langs(v: unknown, fallback: string): string[] {
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[\s,|]+/) : [];
  const out = [...new Set(list.filter((x): x is string => typeof x === 'string').map((x) => x.trim().toLowerCase()).filter(isLangCode))].slice(0, 5);
  return out.length ? out : [fallback];
}

function extra(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string' || v.length > 5000) throw bad('Header and footer must be text up to 5,000 characters.');
  return v;
}

function ocrSummary(engine: string, own: unknown): string {
  const note = typeof own === 'string' ? own.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
  return `${note || `OCR text (${engine}), not proofread`} · ${SITE_NAME}`;
}

export default async function wsocrRoutes(app: FastifyInstance) {
  app.get('/api/wsocr/index', async (req) => {
    const q = req.query as Record<string, unknown>;
    const wiki = await site(q.wiki);
    return ocrPagesOfIndex(wiki, title(q.index, 'index'));
  });

  app.post('/api/wsocr/range', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const from = Number(b.from);
    const to = Number(b.to);
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < 1) throw bad('Give a page range.');
    if (Math.abs(to - from) >= MAX_OCR_PAGES) throw bad(`Give at most ${MAX_OCR_PAGES} pages.`);
    const list = await rangeTitles(wiki, title(b.file, 'file'), from, to);
    const out = [];
    for (let i = 0; i < list.length; i += 500) out.push(...(await ocrPageStatus(wiki, list.slice(i, i + 500))));
    return { pages: out };
  });

  app.post('/api/wsocr/status', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const ns = await pageNs(wiki);
    const list = titles(b.titles).filter((t) => splitTitle(wiki, t).ns === ns);
    return { pages: list.length ? await ocrPageStatus(wiki, list) : [], skipped: titles(b.titles).length - list.length };
  });

  app.post('/api/wsocr/image', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    return pageImage(wiki, await pageTitle(wiki, b.title), width(b.width));
  });

  app.post('/api/wsocr/ocr', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const engine = b.engine === undefined ? 'tesseract' : b.engine;
    if (!isOcrEngine(engine)) throw bad('Unknown OCR engine.');
    const image = await pageImage(wiki, await pageTitle(wiki, b.title), width(b.width));
    if (!image.url) throw new WikiError('missingfile', `No image for ${image.title} (${image.file}).`);
    const ocr = await runOcr(image.url, engine, engine === 'google' && !b.langs ? [] : langs(b.langs, wiki.lang));
    return { image, text: ocr };
  });

  app.post('/api/wsocr/plan', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const t = await pageTitle(wiki, b.title);
    const plan = await planOcrPage(wiki, { title: t, body: text(b.body), header: extra(b.header), footer: extra(b.footer), user: req.session.username || '', overwriteProofread: b.overwrite === true });
    const html = plan.exists ? await diff(wiki, t, plan.text).catch(() => null) : null;
    return { title: t, exists: plan.exists, level: plan.level, text: plan.text, diff: html };
  });

  app.post('/api/wsocr/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const t = await pageTitle(wiki, b.title);
    const content = text(b.body);
    if (!content.trim()) throw bad('The page text is empty.', 'nochange');
    if (content.length > 200_000) throw bad('The page text is too long.');
    const engine = isOcrEngine(b.engine) ? b.engine : 'tesseract';
    const token = await tokenOf(req);
    const summary = ocrSummary(engine, b.summary);
    const r = await saveOcrPage(wiki, token, { title: t, body: content, summary, header: extra(b.header), footer: extra(b.footer), overwriteProofread: b.overwrite === true });
    await logEdit(req, { tool: 'wsocr', wiki: wiki.dbname, title: r.title, revid: r.revid, summary, changes: 1, nochange: r.nochange });
    return { title: r.title, revid: r.revid, nochange: r.nochange, created: r.created };
  });
}
