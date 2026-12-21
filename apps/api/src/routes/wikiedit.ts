import type { FastifyInstance } from 'fastify';
import {
  analyze, applyLinkChoices, applyRefs, applyRulesLimited, applyTags, citeTemplatesFor, compareTexts, editTextCategories, interlanguageTemplates, loadForEdit, normalizeTagSet,
  pageItem, proposeRefs, replaceFile, saveEdit, suggestTitles, tagAliasesFor, textCategories, textDisambigLinks, textRedirectLinks, toolSummary, translateTexts, validateRules, withSuffix, WikiError,
  type CatOp, type LinkChoice, type TidyOptions, type ToolUse, type WatchMode,
} from '@wi/core';
import { logEdit } from '../edits';
import { bad, body, engine, fixOptions, names, revid, site, text, title, tokenOf } from '../http';

const MAX_TEXT = 2_000_000;
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const count = (v: unknown): number => (Number.isInteger(Number(v)) && Number(v) >= 0 ? Math.min(100_000, Number(v)) : 0);
const stamp = (v: unknown): string | undefined => (typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(v) ? v : undefined);

function sized(v: unknown): string {
  const s = text(v);
  if (s.length > MAX_TEXT) throw bad('The text is too long.');
  return s;
}

function catOps(v: unknown): CatOp[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw bad('Give a list of category changes.');
  if (v.length > 100) throw bad('Give at most 100 category changes.');
  return v.map((raw): CatOp => {
    const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const name = str(o.name, 255);
    const key = typeof o.sortkey === 'string' && o.sortkey ? o.sortkey.slice(0, 255) : null;
    if (o.op === 'add' && name) return { op: 'add', name, sortkey: key };
    if (o.op === 'remove' && name) return { op: 'remove', name };
    if (o.op === 'rename' && str(o.from, 255) && str(o.to, 255)) return { op: 'rename', from: str(o.from, 255), to: str(o.to, 255) };
    if (o.op === 'sortkey' && name) return { op: 'sortkey', name, sortkey: key };
    throw bad('Bad category change.');
  });
}

function tidy(v: unknown): TidyOptions | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const out: TidyOptions = { sort: o.sort === true, keepInPlace: o.keepInPlace === true, removeRed: o.removeRed === true };
  if (Array.isArray(o.below)) out.below = o.below.filter((x): x is string => typeof x === 'string' && !!x.trim()).slice(0, 50).map((x) => x.trim().slice(0, 255));
  if (o.defaultsort === null || typeof o.defaultsort === 'string') out.defaultsort = typeof o.defaultsort === 'string' ? o.defaultsort.slice(0, 255) : null;
  return out.sort || out.removeRed || out.defaultsort !== undefined ? out : null;
}

function linkChoices(v: unknown): LinkChoice[] {
  if (!Array.isArray(v)) throw bad('Give a list of link choices.');
  if (v.length > 2000) throw bad('Too many link choices.');
  return v.map((raw): LinkChoice => {
    const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const start = Number(o.start);
    const end = Number(o.end);
    const action = o.action === 'unlink' || o.action === 'retarget' ? o.action : 'keep';
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || typeof o.raw !== 'string') throw bad('Bad link choice.');
    if (action === 'retarget' && (typeof o.to !== 'string' || !o.to.trim() || o.to.length > 255)) throw bad('Give a target for each retargeted link.');
    return { start, end, raw: o.raw, action, to: typeof o.to === 'string' ? o.to : undefined };
  });
}

function refPicks(v: unknown): { raw: string; replacement: string }[] {
  if (!Array.isArray(v) || v.length > 100) throw bad('Give at most 100 references.');
  return v.map((x) => {
    const o = x && typeof x === 'object' ? (x as Record<string, unknown>) : {};
    const raw = typeof o.raw === 'string' ? o.raw : '';
    const replacement = typeof o.replacement === 'string' ? o.replacement.trim() : '';
    if (!raw || raw.length > 4000 || !replacement || replacement.length > 8000) throw bad('Bad reference change.');
    if (!/^<ref\b/i.test(replacement) || !/<\/ref\s*>$/i.test(replacement)) throw bad('A new reference must start with <ref> and end with </ref>.', 'badref');
    return { raw, replacement };
  });
}

function toolUse(v: unknown): ToolUse {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  const list = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string').map((s) => s.trim().slice(0, 80)).filter(Boolean).slice(0, 20) : []);
  return {
    links: count(o.links), catsAdded: count(o.catsAdded), catsRemoved: count(o.catsRemoved), catsChanged: count(o.catsChanged), catsSorted: o.catsSorted === true,
    defaultsort: o.defaultsort === true, refs: count(o.refs), tagsAdded: list(o.tagsAdded), tagsRemoved: list(o.tagsRemoved), rules: list(o.rules), dabs: count(o.dabs), translated: count(o.translated),
    files: count(o.files), redirects: count(o.redirects), imported: str(o.imported, 120) || undefined, ocr: o.ocr === true,
  };
}

const WATCH: WatchMode[] = ['watch', 'unwatch', 'preferences', 'nochange'];

export default async function wikieditRoutes(app: FastifyInstance) {
  app.post('/api/wikiedit/load', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    return loadForEdit(target, title(b.title));
  });

  app.get('/api/wikiedit/suggest', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    return { titles: await suggestTitles(target, str(q.q, 255)) };
  });

  app.post('/api/wikiedit/diff', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = str(b.title, 255) || 'Diff';
    const from = revid(b.fromRevid);
    return { html: await compareTexts(target, t, from ? { revid: from } : { text: sized(b.fromText ?? '') }, sized(b.text)) };
  });

  app.post('/api/wikiedit/fixlinks', async (req) => {
    const b = body(req);
    const [target, source] = await Promise.all([site(b.wiki), site(b.source)]);
    const auto = await interlanguageTemplates(target);
    const wrappers = [...new Set([...auto, ...names(b.extraWrappers)])];
    const kinds = ['link', 'category', 'template', 'wrapper'];
    const skip = (Array.isArray(b.skip) ? b.skip : []).slice(0, 500).flatMap((x: unknown) => {
      const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
      return kinds.includes(String(o.kind)) && typeof o.from === 'string' ? [{ kind: o.kind as 'link' | 'category' | 'template' | 'wrapper', from: o.from.slice(0, 300) }] : [];
    });
    const r = await analyze(sized(b.text), { source, target, wrappers, skip }, fixOptions(b.options));
    return { text: r.text, changes: r.changes, missing: r.missing };
  });

  app.post('/api/wikiedit/categories', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const content = sized(b.text);
    const ops = catOps(b.ops);
    const td = tidy(b.tidy);
    if (!ops.length && !td) return { ...(await textCategories(target, content)), edit: null };
    const edit = await editTextCategories(target, str(b.title, 255), content, ops, td);
    return { ...(await textCategories(target, edit.text)), edit };
  });

  app.post('/api/wikiedit/reffill', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const content = sized(b.text);
    if (b.picks !== undefined) return applyRefs(content, refPicks(b.picks));
    const templates = await citeTemplatesFor(target);
    const refs = await proposeRefs(target, content, templates, { accessDate: str(b.accessDate, 40) || null, max: 50 });
    return { refs, templates };
  });

  app.post('/api/wikiedit/tags', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const set = normalizeTagSet(b.set);
    if (!set.tags.length) throw bad('The tag set is empty.', 'emptyset');
    const aliases = await tagAliasesFor(target, set);
    return applyTags(target, sized(b.text), set, aliases, { add: names(b.add, 200), remove: names(b.remove, 200), date: str(b.date, 100), group: b.group !== false });
  });

  app.post('/api/wikiedit/rules', async (req) => {
    const b = body(req);
    let rules;
    try {
      rules = validateRules(b.rules);
    } catch (e) {
      throw bad((e as Error).message, 'badrules');
    }
    const target = rules.some((r) => r.kind === 'dupcats' && r.enabled !== false) ? await site(b.wiki) : undefined;
    try {
      return applyRulesLimited(sized(b.text), rules, { site: target });
    } catch (e) {
      throw bad((e as Error).message, 'slowrules');
    }
  });

  app.post('/api/wikiedit/disambig', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const content = sized(b.text);
    if (b.choices !== undefined) return applyLinkChoices(content, linkChoices(b.choices), target);
    return textDisambigLinks(target, content);
  });

  app.post('/api/wikiedit/redirects', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const content = sized(b.text);
    if (b.choices !== undefined) return applyLinkChoices(content, linkChoices(b.choices), target);
    return textRedirectLinks(target, content, str(b.title, 255));
  });

  app.post('/api/wikiedit/fileusage', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const from = str(b.from, 255);
    const to = str(b.to, 255);
    if (!from || !to) throw bad('Give the old and the new file name.');
    if (/[#<>[\]{}|\n]/.test(from + to)) throw bad('A file name has characters that cannot be in a file name.');
    return replaceFile(target, sized(b.text), from, to);
  });

  app.post('/api/wikiedit/translate', async (req) => {
    const b = body(req);
    const [target, source] = await Promise.all([site(b.wiki), site(b.source)]);
    const input = sized(b.text);
    if (!input.trim()) throw bad('Select some text to translate.', 'notext');
    if (input.length > 20_000) throw bad('Select at most 20,000 characters.', 'toolong');
    const eng = engine(b.engine ?? 'mint');
    const from = str(b.from, 20) || source.lang;
    const to = str(b.to, 20) || target.lang;
    const parts = input.split(/(\n+)/);
    const idx = parts.map((p, i) => (p.trim() && !/^\n+$/.test(p) ? i : -1)).filter((i) => i >= 0);
    const out = await translateTexts(idx.map((i) => parts[i]), from, to, eng === 'none' ? 'mint' : eng);
    idx.forEach((i, k) => { parts[i] = out[k] ?? parts[i]; });
    return { text: parts.join(''), from, to };
  });

  app.post('/api/wikiedit/item', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    return pageItem(target, title(b.title));
  });

  app.post('/api/wikiedit/summary', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    return { summary: toolSummary(target.lang, toolUse(b.use)) };
  });

  app.post('/api/wikiedit/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    const content = sized(b.text);
    const own = str(b.summary, 500);
    const sum = withSuffix(own || toolSummary(target.lang, toolUse(b.use)));
    if (sum.length > 500) throw bad('The summary is too long.');
    const watch = WATCH.find((w) => w === b.watch) || 'preferences';
    const isNew = b.isNew === true;
    const token = await tokenOf(req);
    try {
      const r = await saveEdit(target, token, {
        title: t, text: content, summary: sum, minor: b.minor === true, watch, isNew,
        baseRevid: revid(b.baseRevid), basetimestamp: stamp(b.basetimestamp), starttimestamp: stamp(b.starttimestamp),
      });
      await logEdit(req, { tool: 'wikiedit', wiki: target.dbname, title: r.title, revid: r.revid, summary: sum, changes: count(b.changes), nochange: r.nochange });
      return { conflict: false, revid: r.revid, nochange: r.nochange, title: r.title, timestamp: r.timestamp, summary: sum };
    } catch (e) {
      if (!(e instanceof WikiError) || (e.code !== 'editconflict' && e.code !== 'articleexists')) throw e;
      const current = await loadForEdit(target, t);
      return { conflict: true, code: e.code, current };
    }
  });
}
