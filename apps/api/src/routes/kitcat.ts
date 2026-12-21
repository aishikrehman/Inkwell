import type { FastifyInstance } from 'fastify';
import {
  analyzeCategories, applyCatOps, browseCategory, categoryChanges, categoryStatus, categoryTree, categoryPageText, catSyntax, createItem, edit, itemFor, linkToItem, localCategory, pageCategories,
  populateFromSource, readPage, sourceLink, suggestCategories, tidyCategories, watchPages, WikiError, type CatOp, type SiteInfo, type TidyOptions,
} from '@wi/core';
import { summary, type SummaryKind } from '@wi/shared';
import { logEdit } from '../edits';
import { recordBatch } from '../batches';
import { bad, body, engine, names, revid, site, text, title, titles, tokenOf } from '../http';

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const count = (v: unknown): number => (Number.isInteger(Number(v)) && Number(v) >= 0 ? Number(v) : 0);

function skipRegex(v: unknown): RegExp | null {
  const s = str(v, 200);
  if (!s) return null;
  try {
    return new RegExp(s, 'iu');
  } catch {
    throw bad('The skip pattern is not a valid regular expression.', 'badregex');
  }
}

function namespaces(v: unknown): number[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.map(Number).filter((n) => Number.isInteger(n) && n >= 0))].slice(0, 30);
}

function tidy(v: unknown): TidyOptions | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const out: TidyOptions = { sort: o.sort === true, keepInPlace: o.keepInPlace === true, removeRed: o.removeRed === true };
  if (Array.isArray(o.below)) out.below = o.below.filter((x): x is string => typeof x === 'string').map((x) => x.trim().slice(0, 255)).filter(Boolean).slice(0, 50);
  if (o.defaultsort === null || typeof o.defaultsort === 'string') out.defaultsort = typeof o.defaultsort === 'string' ? o.defaultsort.slice(0, 255) : null;
  return out.sort || out.removeRed || out.defaultsort !== undefined ? out : null;
}

function ops(v: unknown, allowEmpty = false): CatOp[] {
  if (allowEmpty && (v === undefined || (Array.isArray(v) && !v.length))) return [];
  if (!Array.isArray(v) || !v.length) throw bad('Give at least one category change.');
  if (v.length > 100) throw bad('Give at most 100 category changes.');
  return v.map((raw): CatOp => {
    const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const name = str(o.name, 255);
    if (o.op === 'add' && name) return { op: 'add', name, sortkey: typeof o.sortkey === 'string' && o.sortkey ? o.sortkey.slice(0, 255) : null };
    if (o.op === 'remove' && name) return { op: 'remove', name };
    if (o.op === 'rename' && str(o.from, 255) && str(o.to, 255)) return { op: 'rename', from: str(o.from, 255), to: str(o.to, 255) };
    if (o.op === 'sortkey' && name) return { op: 'sortkey', name, sortkey: typeof o.sortkey === 'string' && o.sortkey ? o.sortkey.slice(0, 255) : null };
    throw bad('Bad category change.');
  });
}

const CAT_KINDS: SummaryKind[] = ['catsync', 'catpopulate', 'catedit', 'catbulk'];

export async function catSummary(target: SiteInfo, b: Record<string, unknown>): Promise<string | null> {
  const kind = CAT_KINDS.find((k) => k === b.kind);
  if (!kind) return null;
  let src = '';
  if (kind === 'catsync' || kind === 'catpopulate') {
    const source = await site(b.source);
    src = sourceLink(target, source, title(b.sourceTitle, 'source title'));
  }
  const values = { source: src, added: count(b.added), removed: count(b.removed), category: str(b.category, 255), changes: str(b.detail, 300) };
  const auto = summary(target.lang, kind, values);
  const note = str(b.note, 200);
  return note ? `${auto} ${note}` : auto;
}

export default async function kitcatRoutes(app: FastifyInstance) {
  app.post('/api/cat/analyze', async (req) => {
    const b = body(req);
    const [target, source] = await Promise.all([site(b.wiki), site(b.source)]);
    const o = b.options && typeof b.options === 'object' ? (b.options as Record<string, unknown>) : {};
    return analyzeCategories(source, target, title(b.title), {
      hidden: o.hidden === true,
      remove: o.remove === true,
      follow: o.follow !== false,
      skip: skipRegex(o.skip),
      add: names(o.add, 50),
      drop: names(o.drop, 50),
      engine: engine(o.engine),
    });
  });

  app.post('/api/cat/populate', async (req) => {
    const b = body(req);
    const [target, source] = await Promise.all([site(b.wiki), site(b.source)]);
    return populateFromSource(source, target, title(b.title), namespaces(b.namespaces));
  });

  app.get('/api/cat/page', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    return pageCategories(target, title(q.title));
  });

  app.get('/api/cat/suggest', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    const prefix = str(q.q, 255);
    return { prefix: catSyntax(target).prefix, items: prefix ? await suggestCategories(target, prefix) : [] };
  });

  app.post('/api/cat/apply', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    const extra = tidy(b.tidy);
    const list = ops(b.ops, !!extra);
    const page = await readPage(target, t, b.follow === true);
    if (!page) throw new WikiError('missingtitle', `${t} was not found on ${target.dbname}.`);
    const r = applyCatOps(catSyntax(target), page.text, list);
    const td = extra ? await tidyCategories(target, page.title, r.text, extra) : null;
    return {
      title: page.title, revid: page.revid, oldText: page.text, text: td ? td.text : r.text, applied: r.applied, skipped: r.skipped,
      red: td?.red || [], keptRed: td?.keptRed || [], sorted: td?.sorted || false, defaultsort: td?.defaultsort || null,
    };
  });

  app.get('/api/cat/tree', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    return categoryTree(target, title(q.category, 'category'), q.dir === 'parent' ? 'parent' : 'sub');
  });

  app.post('/api/cat/status', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    return { items: [...(await categoryStatus(target, names(b.names, 100))).values()] };
  });

  app.post('/api/cat/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    const content = text(b.text);
    const given = str(b.summary, 500);
    const token = await tokenOf(req);
    const sum = given || (await catSummary(target, b)) || summary(target.lang, 'catedit', { changes: str(b.detail, 300) });
    const r = await edit(target.api, token, { title: t, text: content, summary: sum, baseRevid: revid(b.baseRevid), minor: b.minor === true });
    await logEdit(req, { tool: 'kitcat', wiki: target.dbname, title: r.title || t, revid: r.revid, summary: sum, changes: count(b.changes), nochange: r.nochange });
    await recordBatch(req, { tool: 'kitcat', wiki: target.dbname, op: 'edit', title: r.title || t, revid: r.revid, baseRevid: revid(b.baseRevid), nochange: r.nochange, summary: sum });
    return { revid: r.revid, nochange: r.nochange, title: r.title || t };
  });

  app.post('/api/cat/summary', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    return { summary: (await catSummary(target, b)) || '' };
  });

  app.get('/api/cat/browse', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    return browseCategory(target, title(q.category, 'category'), count(q.limit) || 5000);
  });

  app.get('/api/cat/changes', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    return categoryChanges(target, title(q.category, 'category'), count(q.days) || 30);
  });

  app.post('/api/cat/watch', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const list = titles(b.titles);
    if (list.length > 50) throw bad('Give at most 50 titles at a time.');
    const token = await tokenOf(req);
    return { done: await watchPages(target, token, list, b.unwatch === true) };
  });

  app.post('/api/cat/create-category', { config: { login: true } }, async (req) => {
    const b = body(req);
    const [target, source] = await Promise.all([site(b.wiki), site(b.source)]);
    const local = localCategory(target, title(b.title));
    const sourceCategory = title(b.sourceCategory, 'source category');
    const given = typeof b.qid === 'string' && /^Q\d+$/.test(b.qid) ? b.qid : null;
    const token = await tokenOf(req);
    const text = b.parents === false ? '' : await categoryPageText(source, target, sourceCategory);
    const r = await edit(target.api, token, { title: local, text, summary: summary(target.lang, 'catcreate', { source: sourceLink(target, source, sourceCategory) }), createOnly: true });
    const saved = r.title || local;
    try {
      const qid = given || (await itemFor(source, sourceCategory));
      if (qid) {
        await linkToItem(token, target, saved, qid);
        return { revid: r.revid, title: saved, qid, wikidata: 'linked' as const };
      }
      const created = await createItem(token, source, target, sourceCategory, saved);
      return { revid: r.revid, title: saved, qid: created, wikidata: 'created' as const };
    } catch (err) {
      return { revid: r.revid, title: saved, qid: given, wikidata: 'failed' as const, wikidataError: (err as Error).message };
    }
  });

  app.post('/api/cat/link', { config: { login: true } }, async (req) => {
    const b = body(req);
    const [target, source] = await Promise.all([site(b.wiki), site(b.source)]);
    const t = title(b.title);
    const given = str(b.target, 255);
    if (!given) throw bad('Give a Wikidata item or a source page title.');
    const qid = /^q\d+$/i.test(given) ? given.toUpperCase() : await itemFor(source, given);
    if (!qid) throw bad('The source page has no Wikidata item.', 'noitem');
    const page = await readPage(target, t);
    if (!page) throw new WikiError('missingtitle', `${t} was not found on ${target.dbname}.`);
    const token = await tokenOf(req);
    await linkToItem(token, target, page.title, qid);
    return { qid, title: page.title };
  });
}
