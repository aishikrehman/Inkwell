import type { MtEngine } from '@wi/shared';
import { authedCall, csrfToken, setSitelink, type Token } from './auth';
import { applyCatOps, catSyntax, DEFAULTSORT_FALLBACK, magicNames, normCat, parseCategories, parseDefaultSort, removeTopCategories, setDefaultSort, sortCategories, topCategories, type CatOp, type CatSyntax, type MagicWord } from './categories';
import { config } from './config';
import { call, chunks, WikiError } from './http';
import { resolve, sitelinks } from './resolve';
import { fullTitle, NS, splitTitle, type SiteInfo } from './sites';
import { translateTexts } from './translate';

export interface MissingCategory { sourceCategory: string; qid: string | null; suggested: string }

export interface CategoryAnalysis {
  title: string;
  revid: number;
  redirect: boolean;
  qid: string | null;
  sourceTitle: string | null;
  oldText: string;
  text: string;
  add: string[];
  remove: string[];
  existing: string[];
  extra: string[];
  missing: MissingCategory[];
}

export interface AnalyzeCategoryOptions {
  hidden?: boolean;
  remove?: boolean;
  follow?: boolean;
  skip?: RegExp | null;
  add?: string[];
  drop?: string[];
  engine?: MtEngine;
}

const translations = new Map<string, string>();

async function translateCached(texts: string[], from: string, to: string, engine: MtEngine): Promise<string[]> {
  const key = (t: string) => `${engine}|${from}|${to}|${t}`;
  const todo = [...new Set(texts.filter((t) => !translations.has(key(t))))];
  if (todo.length) {
    const done = await translateTexts(todo, from, to, engine);
    todo.forEach((t, i) => { if (translations.size > 20000) translations.clear(); translations.set(key(t), done[i] || t); });
  }
  return texts.map((t) => translations.get(key(t)) || t);
}

export async function counterpart(from: SiteInfo, to: SiteInfo, title: string, qid?: string | null): Promise<{ qid: string | null; title: string | null }> {
  if (qid) return { qid, title: (await sitelinks([qid], to.dbname)).get(qid) || null };
  const d = await call(config.wikidataApi, { action: 'wbgetentities', sites: from.dbname, titles: title, props: 'sitelinks', sitefilter: to.dbname });
  for (const [id, e] of Object.entries<any>(d.entities || {})) {
    if (e.missing !== undefined || id.startsWith('-')) continue;
    return { qid: id, title: e.sitelinks?.[to.dbname]?.title || null };
  }
  return { qid: null, title: null };
}

async function sourceCategories(source: SiteInfo, title: string): Promise<{ title: string; hidden: boolean }[]> {
  const out: { title: string; hidden: boolean }[] = [];
  let cont: Record<string, string> = {};
  for (let i = 0; i < 20; i++) {
    const d = await call(source.api, { action: 'query', titles: title, redirects: true, prop: 'categories', clprop: 'hidden', cllimit: 'max', ...cont });
    for (const c of d.query?.pages?.[0]?.categories || []) out.push({ title: c.title, hidden: c.hidden === true || c.hidden === '' });
    if (!d.continue) break;
    cont = d.continue;
  }
  return out;
}

export function localCategory(target: SiteInfo, input: string): string {
  return `${catSyntax(target).prefix}:${normCat(catSyntax(target), input)}`;
}

export async function analyzeCategories(source: SiteInfo, target: SiteInfo, title: string, opts: AnalyzeCategoryOptions = {}): Promise<CategoryAnalysis> {
  const syn = catSyntax(target);
  const d = await call(target.api, {
    action: 'query', titles: title, redirects: opts.follow || undefined,
    prop: 'revisions|pageprops|categories|info', rvprop: 'content|ids', rvslots: 'main', ppprop: 'wikibase_item', cllimit: 'max',
  });
  const p = d.query?.pages?.[0];
  if (!p || p.missing || p.invalid) throw new WikiError('missingtitle', `${title} was not found on ${target.dbname}.`);
  const rev = p.revisions?.[0];
  const oldText: string = rev?.slots?.main?.content ?? '';
  const current = new Set<string>((p.categories || []).map((c: any) => normCat(syn, c.title)));
  const inText = new Set(parseCategories(syn, oldText).map((l) => l.name));
  const skip = (name: string) => !!opts.skip && opts.skip.test(name);
  const base: CategoryAnalysis = {
    title: p.title, revid: rev?.revid || 0, redirect: p.redirect === true || p.redirect === '', qid: p.pageprops?.wikibase_item || null, sourceTitle: null,
    oldText, text: oldText, add: [], remove: [], existing: [], extra: [], missing: [],
  };
  const cp = await counterpart(target, source, p.title, base.qid);
  base.qid = cp.qid;
  base.sourceTitle = cp.title;

  const ops: CatOp[] = [];
  const mapped = new Set<string>();
  if (cp.title) {
    const all = await sourceCategories(source, cp.title);
    const sourceKeys = new Set(all.map((c) => splitTitle(source, c.title).rest));
    const wanted = all.filter((c) => opts.hidden || !c.hidden).map((c) => c.title);
    const res = await resolve(source, target, wanted);
    const missing: { title: string; qid: string | null }[] = [];
    for (const c of wanted) {
      const r = res.get(c);
      if (r?.target) {
        const name = normCat(syn, r.target);
        if (skip(name)) continue;
        mapped.add(name);
        if (current.has(name) || inText.has(name)) base.existing.push(`${syn.prefix}:${name}`);
        else base.add.push(`${syn.prefix}:${name}`);
      } else {
        missing.push({ title: c, qid: r?.qid || null });
      }
    }
    if (missing.length) {
      const plain = missing.map((m) => splitTitle(source, m.title).rest);
      const done = await translateCached(plain, source.lang, target.lang, opts.engine || 'none');
      base.missing = missing.map((m, i) => ({ sourceCategory: m.title, qid: m.qid, suggested: `${syn.prefix}:${normCat(syn, done[i] || plain[i])}` }));
    }
    const others = [...inText].filter((n) => !mapped.has(n));
    if (opts.remove && others.length) {
      const back = await resolve(target, source, others.map((n) => `${syn.prefix}:${n}`));
      for (const n of others) {
        const r = back.get(`${syn.prefix}:${n}`);
        if (r?.target && !sourceKeys.has(splitTitle(source, r.target).rest) && !skip(n)) base.remove.push(`${syn.prefix}:${n}`);
      }
    }
    for (const n of current) if (!mapped.has(n) && !base.remove.includes(`${syn.prefix}:${n}`)) base.extra.push(`${syn.prefix}:${n}`);
  }
  for (const a of opts.add || []) {
    const name = normCat(syn, a);
    if (name && !current.has(name) && !inText.has(name) && !base.add.includes(`${syn.prefix}:${name}`)) base.add.push(`${syn.prefix}:${name}`);
  }
  for (const r of opts.drop || []) {
    const name = normCat(syn, r);
    if (name && inText.has(name) && !base.remove.includes(`${syn.prefix}:${name}`)) base.remove.push(`${syn.prefix}:${name}`);
  }
  base.extra = base.extra.filter((e) => !base.remove.includes(e));
  ops.push(...base.remove.map((name) => ({ op: 'remove' as const, name })), ...base.add.map((name) => ({ op: 'add' as const, name })));
  base.text = applyCatOps(syn, oldText, ops).text;
  return base;
}

export interface PopulateResult { title: string; qid: string | null; sourceTitle: string | null; add: string[]; present: string[]; truncated: boolean }

export async function populateFromSource(source: SiteInfo, target: SiteInfo, category: string, namespaces: number[] = [], limit = 5000): Promise<PopulateResult> {
  const local = localCategory(target, category);
  if (splitTitle(target, local).ns !== NS.category) throw new WikiError('notcategory', `${category} is not a category.`);
  const d = await call(target.api, { action: 'query', titles: local, prop: 'pageprops', ppprop: 'wikibase_item' });
  const page = d.query?.pages?.[0];
  const title: string = page?.title || local;
  const cp = await counterpart(target, source, title, page?.pageprops?.wikibase_item || null);
  const out: PopulateResult = { title, qid: cp.qid, sourceTitle: cp.title, add: [], present: [], truncated: false };
  if (!cp.title) return out;
  const ns = namespaces.length ? namespaces.join('|') : undefined;
  const qids: string[] = [];
  let cont: Record<string, string> = {};
  for (;;) {
    const r = await call(source.api, { action: 'query', generator: 'categorymembers', gcmtitle: cp.title, gcmnamespace: ns, gcmlimit: 'max', prop: 'pageprops', ppprop: 'wikibase_item', ...cont });
    for (const m of r.query?.pages || []) if (m.pageprops?.wikibase_item) qids.push(m.pageprops.wikibase_item);
    if (!r.continue || qids.length >= limit) { out.truncated = !!r.continue; break; }
    cont = r.continue;
  }
  const locals = [...new Set((await sitelinks(qids, target.dbname)).values())];
  const members = new Set<string>();
  cont = {};
  for (;;) {
    const r = await call(target.api, { action: 'query', list: 'categorymembers', cmtitle: title, cmlimit: 'max', cmprop: 'title', ...cont });
    for (const m of r.query?.categorymembers || []) members.add(m.title);
    if (!r.continue || members.size >= 50000) break;
    cont = r.continue;
  }
  for (const t of locals.sort((a, b) => a.localeCompare(b))) {
    if (t === title) continue;
    (members.has(t) ? out.present : out.add).push(t);
  }
  return out;
}

export async function categoryPageText(source: SiteInfo, target: SiteInfo, sourceCategory: string): Promise<string> {
  const parents = (await sourceCategories(source, sourceCategory)).filter((c) => !c.hidden).map((c) => c.title);
  if (!parents.length) return '';
  const res = await resolve(source, target, parents);
  const syn = catSyntax(target);
  const names = parents.map((c) => res.get(c)?.target).filter((t): t is string => !!t).map((t) => normCat(syn, t));
  return applyCatOps(syn, '', [...new Set(names)].map((name) => ({ op: 'add' as const, name }))).text;
}

async function labelIfMissing(token: Token, qid: string, lang: string, label: string): Promise<void> {
  const d = await call(config.wikidataApi, { action: 'wbgetentities', ids: qid, props: 'labels', languages: lang });
  if (d.entities?.[qid]?.labels?.[lang]) return;
  const csrf = await csrfToken(config.wikidataApi, token);
  await authedCall(config.wikidataApi, { action: 'wbsetlabel', id: qid, language: lang, value: label, assert: 'user', token: csrf }, token, true);
}

export async function linkToItem(token: Token, target: SiteInfo, title: string, qid: string): Promise<void> {
  await setSitelink(token, qid, target.dbname, title);
  try { await labelIfMissing(token, qid, target.lang, splitTitle(target, title).rest); } catch {}
}

export async function createItem(token: Token, source: SiteInfo, target: SiteInfo, sourceTitle: string, localTitle: string): Promise<string> {
  const csrf = await csrfToken(config.wikidataApi, token);
  const labels: Record<string, { language: string; value: string }> = {
    [source.lang]: { language: source.lang, value: splitTitle(source, sourceTitle).rest },
    [target.lang]: { language: target.lang, value: splitTitle(target, localTitle).rest },
  };
  const data = {
    labels,
    sitelinks: { [source.dbname]: { site: source.dbname, title: sourceTitle }, [target.dbname]: { site: target.dbname, title: localTitle } },
  };
  const d = await authedCall(config.wikidataApi, { action: 'wbeditentity', new: 'item', data: JSON.stringify(data), assert: 'user', token: csrf }, token, true);
  const id = d.entity?.id;
  if (!id) throw new WikiError('wikidata', 'Wikidata did not return a new item.');
  return id;
}
export interface PageCategories {
  title: string;
  revid: number;
  text: string;
  inText: { name: string; sortkey: string | null }[];
  other: { name: string; hidden: boolean }[];
  missing: string[];
  keptRed: string[];
  redirects: Record<string, { to: string; kind: 'soft' | 'hard' }>;
  defaultsort: { word: string; key: string | null };
}

export async function pageCategories(target: SiteInfo, title: string): Promise<PageCategories> {
  const syn = catSyntax(target);
  const d = await call(target.api, { action: 'query', titles: title, prop: 'revisions|categories', rvprop: 'content|ids', rvslots: 'main', clprop: 'hidden', cllimit: 'max' });
  const p = d.query?.pages?.[0];
  if (!p || p.missing || p.invalid) throw new WikiError('missingtitle', `${title} was not found on ${target.dbname}.`);
  const rev = p.revisions?.[0];
  const text: string = rev?.slots?.main?.content ?? '';
  const links = parseCategories(syn, text);
  const names = new Set(links.map((l) => l.name));
  const own = new Set(topCategories(syn, text).map((l) => l.name));
  const other: { name: string; hidden: boolean }[] = (p.categories || []).map((c: any) => ({ name: normCat(syn, c.title), hidden: c.hidden === true || c.hidden === '' })).filter((c: { name: string }) => !names.has(c.name));
  const [status, word] = await Promise.all([
    categoryStatus(target, [...names, ...other.filter((c) => !c.hidden).map((c) => c.name)]).catch(() => new Map<string, CatStatus>()),
    defaultSortWord(target).catch(() => DEFAULTSORT_FALLBACK),
  ]);
  const ds = parseDefaultSort(word, text)[0];
  const red = (n: string) => status.get(n)?.exists === false;
  const redirects: PageCategories['redirects'] = {};
  for (const n of names) { const r = status.get(n)?.redirect; if (r) redirects[n] = r; }
  return {
    title: p.title, revid: rev?.revid || 0, text, inText: links.map((l) => ({ name: l.name, sortkey: l.sortkey })), other,
    missing: [...own].filter(red),
    keptRed: [...[...names].filter((n) => !own.has(n)), ...other.map((c) => c.name)].filter(red),
    redirects,
    defaultsort: { word: ds?.word || magicNames(word)[0] || 'DEFAULTSORT', key: ds ? ds.key : null },
  };
}

export interface CatStatus { name: string; exists: boolean; redirect: { to: string; kind: 'soft' | 'hard' } | null }

const REDIRECT_ANCHOR = { site: 'enwiki', title: 'Template:Category redirect' };
let redirectQid: Promise<string | null> | null = null;
const redirectNames = new Map<string, { at: number; names: Promise<string[]> }>();

async function loadRedirectTemplates(target: SiteInfo): Promise<string[]> {
  redirectQid ||= call(config.wikidataApi, { action: 'wbgetentities', sites: REDIRECT_ANCHOR.site, titles: REDIRECT_ANCHOR.title, props: 'info' })
    .then((d) => Object.keys(d.entities || {}).find((k) => /^Q\d+$/.test(k)) || null)
    .catch(() => { redirectQid = null; return null; });
  const qid = await redirectQid;
  if (!qid) return [];
  const local = (await sitelinks([qid], target.dbname)).get(qid);
  if (!local) return [];
  const d = await call(target.api, { action: 'query', titles: local, prop: 'redirects', rdnamespace: NS.template, rdlimit: 'max' });
  const names = [local, ...(d.query?.pages?.[0]?.redirects || []).map((r: any) => r.title)];
  return [...new Set(names.map((n) => splitTitle(target, n).rest))];
}

export function categoryRedirectTemplates(target: SiteInfo): Promise<string[]> {
  const hit = redirectNames.get(target.dbname);
  if (hit && Date.now() - hit.at < 24 * 3600 * 1000) return hit.names;
  const names = loadRedirectTemplates(target).catch(() => [] as string[]);
  redirectNames.set(target.dbname, { at: Date.now(), names });
  return names;
}

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function softRedirectTarget(syn: CatSyntax, templates: string[], text: string): string | null {
  if (!templates.length) return null;
  const alts = templates.map((n) => {
    const t = escRe(n).replace(/ /g, '[ _]+');
    return `[${escRe(t[0].toUpperCase())}${escRe(t[0].toLowerCase())}]${t.slice(1)}`;
  }).join('|');
  const m = text.match(new RegExp(`\\{\\{\\s*(?:${alts})\\s*\\|([^{}]*)\\}\\}`, 'u'));
  if (!m) return null;
  const first = m[1].split('|').map((x) => x.trim()).find((x) => x && !/^[^=]+=/.test(x)) || m[1].split('|').map((x) => x.trim()).find((x) => /^1\s*=/.test(x))?.replace(/^1\s*=\s*/, '');
  const name = first ? normCat(syn, first) : '';
  return name || null;
}

export async function categoryStatus(target: SiteInfo, names: string[]): Promise<Map<string, CatStatus>> {
  const syn = catSyntax(target);
  const out = new Map<string, CatStatus>();
  const list = [...new Set(names.map((n) => normCat(syn, n)).filter(Boolean))];
  if (!list.length) return out;
  const templates = await categoryRedirectTemplates(target);
  for (const part of chunks(list)) {
    const d = await call(target.api, { action: 'query', titles: part.map((n) => `${syn.prefix}:${n}`).join('|'), prop: 'revisions|info', rvprop: 'content', rvslots: 'main' });
    const norm = new Map<string, string>((d.query?.normalized || []).map((x: any) => [x.to, x.from]));
    for (const p of d.query?.pages || []) {
      const name = normCat(syn, norm.get(p.title) || p.title);
      if (p.missing || p.invalid) { out.set(name, { name, exists: false, redirect: null }); continue; }
      const text: string = p.revisions?.[0]?.slots?.main?.content ?? '';
      let redirect: CatStatus['redirect'] = null;
      if (p.redirect) {
        const m = text.match(/\[\[\s*:?([^\]|]+)/);
        if (m) redirect = { to: normCat(syn, m[1]), kind: 'hard' };
      } else {
        const to = softRedirectTarget(syn, templates, text);
        if (to && to !== name) redirect = { to, kind: 'soft' };
      }
      out.set(name, { name, exists: true, redirect });
    }
  }
  return out;
}

export async function suggestCategories(target: SiteInfo, prefix: string, limit = 15): Promise<CatStatus[]> {
  const syn = catSyntax(target);
  const name = normCat(syn, prefix);
  if (!name) return [];
  const d = await call(target.api, { action: 'query', list: 'allpages', apnamespace: NS.category, apprefix: name, aplimit: limit });
  const found: string[] = (d.query?.allpages || []).map((p: any) => normCat(syn, p.title));
  if (found.length < limit) {
    const o = await call(target.api, { action: 'opensearch', search: `${syn.prefix}:${name}`, namespace: NS.category, limit, redirects: 'return' }).catch(() => null);
    for (const t of (Array.isArray(o) ? o[1] : []) as string[]) {
      const n = normCat(syn, t);
      if (!found.includes(n)) found.push(n);
    }
  }
  const names = [...new Set([name, ...found])].slice(0, limit + 1);
  const status = await categoryStatus(target, names).catch(() => new Map<string, CatStatus>());
  const list = names.map((n) => status.get(n) || { name: n, exists: n !== name, redirect: null });
  return list.filter((s) => s.exists || s.name === name);
}

export async function categoryTree(target: SiteInfo, input: string, dir: 'sub' | 'parent'): Promise<{ category: string; items: CatStatus[] }> {
  const syn = catSyntax(target);
  const category = `${syn.prefix}:${normCat(syn, input)}`;
  let names: string[] = [];
  if (dir === 'sub') {
    const d = await call(target.api, { action: 'query', list: 'categorymembers', cmtitle: category, cmtype: 'subcat', cmlimit: 200 });
    names = (d.query?.categorymembers || []).map((m: any) => normCat(syn, m.title));
  } else {
    const d = await call(target.api, { action: 'query', titles: category, prop: 'categories', cllimit: 'max' });
    names = (d.query?.pages?.[0]?.categories || []).map((c: any) => normCat(syn, c.title));
  }
  const status = names.length ? await categoryStatus(target, names).catch(() => new Map<string, CatStatus>()) : new Map<string, CatStatus>();
  return { category, items: names.map((n) => status.get(n) || { name: n, exists: true, redirect: null }) };
}

export async function categoriesExist(target: SiteInfo, names: string[]): Promise<Set<string>> {
  const syn = catSyntax(target);
  const have = new Set<string>();
  for (const part of chunks(names.map((n) => `${syn.prefix}:${normCat(syn, n)}`))) {
    const d = await call(target.api, { action: 'query', titles: part.join('|') });
    for (const p of d.query?.pages || []) if (!p.missing && !p.invalid) have.add(normCat(syn, p.title));
  }
  return have;
}

const magicWords = new Map<string, { at: number; word: Promise<MagicWord> }>();

export function defaultSortWord(target: SiteInfo): Promise<MagicWord> {
  const hit = magicWords.get(target.dbname);
  if (hit && Date.now() - hit.at < 24 * 3600 * 1000) return hit.word;
  const word = call(target.api, { action: 'query', meta: 'siteinfo', siprop: 'magicwords' }).then((d) => {
    const mw = (d.query?.magicwords || []).find((w: any) => w.name === 'defaultsort');
    if (!mw || !Array.isArray(mw.aliases) || !mw.aliases.length) return DEFAULTSORT_FALLBACK;
    return { aliases: mw.aliases.map(String), caseSensitive: mw['case-sensitive'] === true || mw['case-sensitive'] === '' };
  });
  magicWords.set(target.dbname, { at: Date.now(), word });
  word.catch(() => magicWords.delete(target.dbname));
  return word;
}

export interface TidyOptions { sort?: boolean; keepInPlace?: boolean; removeRed?: boolean; defaultsort?: string | null; below?: string[] }
export interface TidyResult { text: string; red: string[]; keptRed?: string[]; sorted: boolean; defaultsort: { from: string | null; to: string | null } | null }

export async function tidyCategories(target: SiteInfo, title: string, text: string, opts: TidyOptions): Promise<TidyResult> {
  const syn = catSyntax(target);
  let out = text;
  let red: string[] = [];
  let keptRed: string[] = [];
  if (opts.removeRed) {
    const own = [...new Set(topCategories(syn, out).map((l) => l.name))];
    const inTemplates = parseCategories(syn, out).map((l) => l.name).filter((n) => !own.includes(n));
    const d = await call(target.api, { action: 'query', titles: title, prop: 'categories', clprop: 'hidden', cllimit: 'max' }).catch(() => null);
    const fromPage = ((d?.query?.pages?.[0]?.categories || []) as any[]).filter((c) => !(c.hidden === true || c.hidden === '')).map((c) => normCat(syn, c.title)).filter((n) => !own.includes(n));
    const all = [...new Set([...own, ...inTemplates, ...fromPage])];
    const have = all.length ? await categoriesExist(target, all) : new Set<string>();
    red = own.filter((n) => !have.has(n));
    keptRed = all.filter((n) => !own.includes(n) && !have.has(n));
    if (red.length) out = removeTopCategories(syn, out, red);
  }
  let ds: TidyResult['defaultsort'] = null;
  const word = opts.defaultsort !== undefined || opts.sort ? await defaultSortWord(target).catch(() => DEFAULTSORT_FALLBACK) : null;
  if (word && opts.defaultsort !== undefined) {
    const from = parseDefaultSort(word, out)[0]?.key ?? null;
    const r = setDefaultSort(syn, word, out, opts.defaultsort);
    if (r.changed) {
      out = r.text;
      ds = { from, to: parseDefaultSort(word, out)[0]?.key ?? null };
    }
  }
  let sorted = false;
  if (opts.sort) {
    const r = sortCategories(syn, out, { eponym: splitTitle(target, title).rest, lang: target.lang, keepInPlace: opts.keepInPlace, magic: word, below: opts.below });
    out = r.text;
    sorted = r.changed;
  }
  return { text: out, red, keptRed, sorted, defaultsort: ds };
}

export type MemberType = 'page' | 'subcat' | 'file';
export interface CatMember {
  pageid: number;
  title: string;
  ns: number;
  type: MemberType;
  sortkey: string;
  description: string | null;
  lastEdit: string | null;
  lastUser: string | null;
  talk: string | null;
  talkExists: boolean;
}
export interface CatBrowse { category: string; exists: boolean; counts: { pages: number; subcats: number; files: number } | null; members: CatMember[]; truncated: boolean }

function pairTitle(target: SiteInfo, ns: number, title: string): string | null {
  if (ns < 0) return null;
  const rest = ns === 0 ? title : title.slice(title.indexOf(':') + 1);
  const other = ns % 2 === 0 ? ns + 1 : ns - 1;
  if (!target.namespaces.has(other)) return null;
  return fullTitle(target, other, rest);
}

export async function browseCategory(target: SiteInfo, input: string, limit = 5000): Promise<CatBrowse> {
  const syn = catSyntax(target);
  const category = `${syn.prefix}:${normCat(syn, input)}`;
  const max = Math.max(1, Math.min(5000, Math.floor(limit) || 5000));
  const members: CatMember[] = [];
  let exists = false;
  let counts: CatBrowse['counts'] = null;
  let cont: Record<string, string> = {};
  let truncated = false;
  for (let first = true; ; first = false) {
    const d = await call(target.api, {
      action: 'query', list: 'categorymembers', cmtitle: category, cmprop: 'ids|title|sortkeyprefix|type', cmlimit: 'max',
      ...(first ? { titles: category, prop: 'categoryinfo' } : {}), ...cont,
    });
    if (first) {
      const p = d.query?.pages?.[0];
      exists = !!p && !p.missing && !p.invalid;
      const ci = p?.categoryinfo;
      if (ci) counts = { pages: Number(ci.pages) || 0, subcats: Number(ci.subcats) || 0, files: Number(ci.files) || 0 };
    }
    const batch: any[] = d.query?.categorymembers || [];
    let used = 0;
    for (const m of batch) {
      if (members.length >= max) break;
      used++;
      members.push({ pageid: m.pageid, title: m.title, ns: m.ns, type: m.type === 'subcat' || m.type === 'file' ? m.type : 'page', sortkey: m.sortkeyprefix || '', description: null, lastEdit: null, lastUser: null, talk: pairTitle(target, m.ns, m.title), talkExists: false });
    }
    const more = !!d.continue?.cmcontinue;
    if (members.length >= max) { truncated = more || used < batch.length; break; }
    if (!more) break;
    cont = d.continue;
  }
  const byId = new Map(members.map((m) => [m.pageid, m]));
  const groups = chunks(members.map((m) => m.pageid));
  for (let i = 0; i < groups.length; i += 4) {
    await Promise.all(groups.slice(i, i + 4).map(async (ids) => {
      const d = await call(target.api, { action: 'query', pageids: ids.join('|'), prop: 'info|description|revisions', inprop: 'talkid|subjectid', rvprop: 'timestamp|user' });
      for (const p of d.query?.pages || []) {
        const m = byId.get(p.pageid);
        if (!m) continue;
        m.description = typeof p.description === 'string' && p.description ? p.description : null;
        const rev = p.revisions?.[0];
        m.lastEdit = rev?.timestamp || p.touched || null;
        m.lastUser = rev?.user || null;
        m.talkExists = m.ns % 2 === 0 ? !!p.talkid : !!p.subjectid;
      }
    }));
  }
  return { category, exists, counts, members, truncated };
}

export interface CatChange { page: string | null; added: boolean | null; bundled: boolean; user: string; timestamp: string; revid: number; comment: string }

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const CHANGE_MSGS = ['recentchanges-page-added-to-category', 'recentchanges-page-removed-from-category', 'recentchanges-page-added-to-category-bundled', 'recentchanges-page-removed-from-category-bundled'];

export function changeMatcher(message: string): RegExp | null {
  if (!message || !message.includes('$1')) return null;
  const marked = message.replace(/\{\{PLURAL:[^{}]*\}\}/gi, '\u0001').replace(/\$1/g, '\u0002').replace(/\$\d/g, '\u0001');
  const body = esc(marked).replace(/\u0001/g, '.*?').replace(/\u0002/g, '(.+?)');
  return new RegExp(`^\\s*${body}\\s*$`, 'u');
}

export function readChange(matchers: { re: RegExp; added: boolean; bundled: boolean }[], comment: string): { page: string | null; added: boolean | null; bundled: boolean } {
  for (const m of matchers) {
    const hit = comment.match(m.re);
    if (hit) return { page: hit[1].replace(/^\[\[:?|\]\]$/g, '').trim(), added: m.added, bundled: m.bundled };
  }
  const link = comment.match(/\[\[:?([^\]|]+)/);
  return { page: link ? link[1].trim() : null, added: null, bundled: false };
}

export async function categoryChanges(target: SiteInfo, input: string, days = 30): Promise<{ category: string; changes: CatChange[]; truncated: boolean }> {
  const syn = catSyntax(target);
  const category = `${syn.prefix}:${normCat(syn, input)}`;
  const span = Math.max(1, Math.min(90, Math.floor(days) || 30));
  const msgs = await call(target.api, { action: 'query', meta: 'allmessages', ammessages: CHANGE_MSGS.join('|'), amlang: target.lang }).catch(() => null);
  const matchers: { re: RegExp; added: boolean; bundled: boolean }[] = [];
  for (const m of msgs?.query?.allmessages || []) {
    const re = changeMatcher(typeof m.content === 'string' ? m.content : '');
    if (re) matchers.push({ re, added: String(m.name).includes('-added-'), bundled: String(m.name).endsWith('-bundled') });
  }
  matchers.sort((a, b) => Number(b.bundled) - Number(a.bundled));
  const end = new Date(Date.now() - span * 24 * 3600 * 1000).toISOString();
  const changes: CatChange[] = [];
  let cont: Record<string, string> = {};
  let truncated = false;
  for (let i = 0; ; i++) {
    const d = await call(target.api, { action: 'query', list: 'recentchanges', rctype: 'categorize', rctitle: category, rcend: end, rcprop: 'title|user|timestamp|comment|ids', rclimit: 'max', ...cont });
    for (const rc of d.query?.recentchanges || []) {
      const comment = String(rc.comment || '');
      changes.push({ ...readChange(matchers, comment), user: rc.user || '', timestamp: rc.timestamp, revid: rc.revid || 0, comment });
    }
    if (!d.continue) break;
    if (i >= 9) { truncated = true; break; }
    cont = d.continue;
  }
  return { category, changes, truncated };
}

export async function watchPages(target: SiteInfo, token: Token, titles: string[], unwatch: boolean): Promise<number> {
  if (!titles.length) return 0;
  const t = await authedCall(target.api, { action: 'query', meta: 'tokens', type: 'watch' }, token);
  const wt = t.query?.tokens?.watchtoken;
  if (!wt) throw new WikiError('notoken', 'No watch token.');
  let n = 0;
  for (const part of chunks(titles, 50)) {
    const d = await authedCall(target.api, { action: 'watch', titles: part.join('|'), unwatch: unwatch || undefined, token: wt }, token, true);
    n += (d.watch || []).filter((w: any) => (unwatch ? w.unwatched !== undefined : w.watched !== undefined)).length;
  }
  return n;
}
