import type { MtEngine } from '@wi/shared';
import { authedCall, csrfToken, setSitelink, type Token } from './auth';
import { applyCatOps, catSyntax, normCat, parseCategories, type CatOp } from './categories';
import { config } from './config';
import { call, chunks, WikiError } from './http';
import { resolve, sitelinks } from './resolve';
import { NS, splitTitle, type SiteInfo } from './sites';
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

export interface PageCategories { title: string; revid: number; text: string; inText: { name: string; sortkey: string | null }[]; other: { name: string; hidden: boolean }[] }

export async function pageCategories(target: SiteInfo, title: string): Promise<PageCategories> {
  const syn = catSyntax(target);
  const d = await call(target.api, { action: 'query', titles: title, prop: 'revisions|categories', rvprop: 'content|ids', rvslots: 'main', clprop: 'hidden', cllimit: 'max' });
  const p = d.query?.pages?.[0];
  if (!p || p.missing || p.invalid) throw new WikiError('missingtitle', `${title} was not found on ${target.dbname}.`);
  const rev = p.revisions?.[0];
  const text: string = rev?.slots?.main?.content ?? '';
  const links = parseCategories(syn, text);
  const names = new Set(links.map((l) => l.name));
  const other = (p.categories || []).map((c: any) => ({ name: normCat(syn, c.title), hidden: c.hidden === true || c.hidden === '' })).filter((c: { name: string }) => !names.has(c.name));
  return { title: p.title, revid: rev?.revid || 0, text, inText: links.map((l) => ({ name: l.name, sortkey: l.sortkey })), other };
}

export async function suggestCategories(target: SiteInfo, prefix: string, limit = 15): Promise<{ name: string; exists: boolean }[]> {
  const syn = catSyntax(target);
  const name = normCat(syn, prefix);
  if (!name) return [];
  const d = await call(target.api, { action: 'query', list: 'allpages', apnamespace: NS.category, apprefix: name, aplimit: limit });
  const out = (d.query?.allpages || []).map((p: any) => ({ name: normCat(syn, p.title), exists: true }));
  if (out.length < limit) {
    const o = await call(target.api, { action: 'opensearch', search: `${syn.prefix}:${name}`, namespace: NS.category, limit, redirects: 'resolve' }).catch(() => null);
    for (const t of (Array.isArray(o) ? o[1] : []) as string[]) {
      const n = normCat(syn, t);
      if (!out.some((x: { name: string }) => x.name === n)) out.push({ name: n, exists: true });
    }
  }
  return out.slice(0, limit);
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
