import { authedCall, csrfToken, type Token } from './auth';
import { pageChanged } from './cache';
import { applyCatOps, catSyntax, parseCategories, parseDefaultSort, topCategories, type CatOp } from './categories';
import { categoryStatus, defaultSortWord, tidyCategories, type TidyOptions, type TidyResult } from './catsync';
import { parseLinks, type LinkOccurrence } from './disambig';
import { call, chunks, WikiError } from './http';
import { findCiteTemplates, type CiteTemplates } from './reffill';
import { siteInfo, type SiteInfo } from './sites';
import { templateAliases, type TagSet } from './tagger';
import { config } from './config';

export interface EditPage {
  title: string;
  exists: boolean;
  text: string;
  revid: number;
  timestamp: string | null;
  starttimestamp: string;
  qid: string | null;
  redirect: boolean;
  contentmodel: string;
  rtl: boolean;
  lang: string;
  protection: { type: string; level: string }[];
}

export async function loadForEdit(site: SiteInfo, title: string): Promise<EditPage> {
  const d = await call(site.api, {
    action: 'query', titles: title, prop: 'revisions|pageprops|info', rvprop: 'content|ids|timestamp', rvslots: 'main', ppprop: 'wikibase_item',
    inprop: 'protection', curtimestamp: true, meta: 'siteinfo', siprop: 'general',
  });
  const p = d.query?.pages?.[0];
  if (!p || p.invalid) throw new WikiError('invalidtitle', p?.invalidreason || `${title} is not a valid title.`);
  const general = d.query?.general || {};
  const rtl = general.rtl === true || general.rtl === '';
  const lang = String(general.lang || site.lang);
  const starttimestamp = String(d.curtimestamp || new Date().toISOString().replace(/\.\d+Z$/, 'Z'));
  const protection = (p.protection || []).filter((x: any) => x.type === 'edit' || x.type === 'create').map((x: any) => ({ type: String(x.type), level: String(x.level) }));
  if (p.missing) {
    return { title: p.title, exists: false, text: '', revid: 0, timestamp: null, starttimestamp, qid: null, redirect: false, contentmodel: p.contentmodel || 'wikitext', rtl, lang, protection };
  }
  const rev = p.revisions?.[0];
  if (!rev) throw new WikiError('norevision', `No revision for ${title}`);
  return {
    title: p.title, exists: true, text: rev.slots?.main?.content ?? '', revid: rev.revid, timestamp: rev.timestamp, starttimestamp,
    qid: p.pageprops?.wikibase_item || null, redirect: p.redirect === true, contentmodel: p.contentmodel || 'wikitext', rtl, lang, protection,
  };
}

export async function suggestTitles(site: SiteInfo, q: string, limit = 10): Promise<string[]> {
  const s = q.trim();
  if (!s) return [];
  const d = await call(site.api, { action: 'opensearch', search: s, limit, namespace: '*', redirects: 'return' });
  return Array.isArray(d) && Array.isArray(d[1]) ? (d[1] as unknown[]).map(String) : [];
}

export type WatchMode = 'watch' | 'unwatch' | 'preferences' | 'nochange';

export interface SaveInput {
  title: string;
  text: string;
  summary: string;
  minor?: boolean;
  watch?: WatchMode;
  isNew?: boolean;
  baseRevid?: number;
  basetimestamp?: string;
  starttimestamp?: string;
}

export interface SaveResult { revid: number | null; nochange: boolean; title: string; timestamp: string | null }

export async function saveEdit(site: SiteInfo, token: Token, input: SaveInput): Promise<SaveResult> {
  const csrf = await csrfToken(site.api, token);
  const d = await authedCall(site.api, {
    action: 'edit',
    title: input.title,
    text: input.text,
    summary: input.summary,
    minor: input.minor || undefined,
    notminor: input.minor ? undefined : true,
    watchlist: input.watch || 'preferences',
    createonly: input.isNew || undefined,
    nocreate: input.isNew ? undefined : true,
    baserevid: input.isNew ? undefined : input.baseRevid,
    basetimestamp: input.isNew ? undefined : input.basetimestamp,
    starttimestamp: input.starttimestamp,
    assert: 'user',
    token: csrf,
  }, token, true);
  const e = d.edit || {};
  if (e.result !== 'Success') throw new WikiError(e.captcha ? 'captcha' : 'editfailed', e.info || 'Edit failed');
  pageChanged(site.api, e.title || input.title);
  return { revid: e.newrevid ?? null, nochange: e.nochange !== undefined, title: e.title || input.title, timestamp: e.newtimestamp ?? null };
}

export async function compareTexts(site: SiteInfo, title: string, from: { revid?: number; text?: string }, to: string): Promise<string> {
  const base = from.revid ? { fromrev: from.revid } : { fromslots: 'main', 'fromtext-main': from.text ?? '', 'fromcontentmodel-main': 'wikitext', fromtitle: title || 'Diff' };
  const d = await call(site.api, { action: 'compare', ...base, toslots: 'main', 'totext-main': to, 'tocontentmodel-main': 'wikitext', totitle: title || 'Diff', topst: true, prop: 'diff' }, { post: true });
  return d.compare?.body || '';
}

export interface TextCategory { name: string; sortkey: string | null; raw: string; inTemplate: boolean; exists: boolean | null; redirect: { to: string; kind: 'soft' | 'hard' } | null }
export interface TextCategories { prefix: string; categories: TextCategory[]; defaultsort: string | null; defaultsortWord: string }

export async function textCategories(site: SiteInfo, text: string): Promise<TextCategories> {
  const syn = catSyntax(site);
  const all = parseCategories(syn, text);
  const top = new Set(topCategories(syn, text).map((l) => l.start));
  const word = await defaultSortWord(site).catch(() => null);
  const status = all.length ? await categoryStatus(site, all.map((l) => l.name)).catch(() => null) : null;
  const seen = new Set<string>();
  const categories: TextCategory[] = [];
  for (const l of all) {
    if (seen.has(l.name)) continue;
    seen.add(l.name);
    const st = status?.get(l.name);
    categories.push({ name: l.name, sortkey: l.sortkey, raw: l.raw, inTemplate: !top.has(l.start), exists: st ? st.exists : null, redirect: st?.redirect || null });
  }
  const ds = word ? parseDefaultSort(word, text)[0] : undefined;
  return { prefix: syn.prefix, categories, defaultsort: ds ? ds.key : null, defaultsortWord: word?.aliases[0] || 'DEFAULTSORT:' };
}

export interface CategoryEdit extends Omit<TidyResult, 'text'> { text: string; applied: CatOp[]; skipped: CatOp[] }

export async function editTextCategories(site: SiteInfo, title: string, text: string, ops: CatOp[], tidy: TidyOptions | null): Promise<CategoryEdit> {
  const r = applyCatOps(catSyntax(site), text, ops);
  if (!tidy) return { text: r.text, applied: r.applied, skipped: r.skipped, red: [], sorted: false, defaultsort: null };
  const td = await tidyCategories(site, title || 'Page', r.text, tidy);
  return { ...td, applied: r.applied, skipped: r.skipped };
}

export interface TextDisambig { links: LinkOccurrence[]; dabs: string[] }

export async function textDisambigLinks(site: SiteInfo, text: string): Promise<TextDisambig> {
  const links = parseLinks(text, site);
  const keys = [...new Set(links.map((l) => l.key))];
  const map = new Map<string, string>();
  for (const part of chunks(keys)) {
    const d = await call(site.api, { action: 'query', titles: part.join('|'), prop: 'pageprops', ppprop: 'disambiguation', redirects: true });
    const norm = new Map<string, string>((d.query?.normalized || []).map((x: any) => [x.from, x.to]));
    const redir = new Map<string, string>((d.query?.redirects || []).map((x: any) => [x.from, x.to]));
    const dabs = new Set<string>();
    for (const p of d.query?.pages || []) if (p.pageprops && 'disambiguation' in p.pageprops) dabs.add(p.title);
    for (const k of part) {
      const n = norm.get(k) || k;
      const f = redir.get(n) || n;
      if (dabs.has(f)) map.set(k, f);
    }
  }
  const out = links.flatMap((l) => {
    const dab = map.get(l.key);
    return dab ? [{ ...l, dab }] : [];
  });
  return { links: out, dabs: [...new Set(out.map((l) => l.dab!))].sort((a, b) => a.localeCompare(b)) };
}

const citeCache = new Map<string, { at: number; value: Promise<CiteTemplates> }>();

export function citeTemplatesFor(target: SiteInfo): Promise<CiteTemplates> {
  const hit = citeCache.get(target.dbname);
  if (hit && Date.now() - hit.at < 3600_000) return hit.value;
  const value = siteInfo('enwiki').then((en) => findCiteTemplates(en, target));
  citeCache.set(target.dbname, { at: Date.now(), value });
  value.catch(() => citeCache.delete(target.dbname));
  return value;
}

const aliasCache = new Map<string, { at: number; map: Promise<Map<string, string>> }>();

export function tagAliasesFor(target: SiteInfo, set: TagSet): Promise<Map<string, string>> {
  const list = [...new Set([...set.tags.map((t) => t.name), set.multiple, ...set.above].filter(Boolean))].sort();
  const key = `${target.dbname}|${list.join('|')}`;
  const hit = aliasCache.get(key);
  if (hit && Date.now() - hit.at < 3600_000) return hit.map;
  if (aliasCache.size > 200) aliasCache.clear();
  const map = templateAliases(target, list);
  aliasCache.set(key, { at: Date.now(), map });
  map.catch(() => aliasCache.delete(key));
  return map;
}

export interface PageItem { qid: string | null; label: string | null; description: string | null; sitelinks: { site: string; title: string; url: string | null }[] }

export async function pageItem(site: SiteInfo, title: string): Promise<PageItem> {
  const d = await call(site.api, { action: 'query', titles: title, prop: 'pageprops', ppprop: 'wikibase_item', redirects: true });
  const qid: string | null = d.query?.pages?.[0]?.pageprops?.wikibase_item || null;
  if (!qid) return { qid: null, label: null, description: null, sitelinks: [] };
  const w = await call(config.wikidataApi, { action: 'wbgetentities', ids: qid, props: 'labels|descriptions|sitelinks/urls', languages: site.lang, languagefallback: true });
  const e = w.entities?.[qid] || {};
  const sitelinks = Object.values<any>(e.sitelinks || {}).map((s) => ({ site: String(s.site), title: String(s.title), url: s.url ? String(s.url) : null })).sort((a, b) => a.site.localeCompare(b.site));
  return { qid, label: e.labels?.[site.lang]?.value ?? Object.values<any>(e.labels || {})[0]?.value ?? null, description: e.descriptions?.[site.lang]?.value ?? Object.values<any>(e.descriptions || {})[0]?.value ?? null, sitelinks };
}

export interface ToolUse {
  links?: number;
  catsAdded?: number;
  catsRemoved?: number;
  catsChanged?: number;
  catsSorted?: boolean;
  defaultsort?: boolean;
  refs?: number;
  tagsAdded?: string[];
  tagsRemoved?: string[];
  rules?: string[];
  dabs?: number;
  translated?: number;
}

const PARTS: Record<string, Record<string, string>> = {
  en: {
    links: 'Fixed {n} links', catsAdded: '+{n} categories', catsRemoved: '−{n} categories', catsChanged: 'changed {n} categories', catsSorted: 'sorted categories',
    defaultsort: 'DEFAULTSORT', refs: 'filled {n} bare references', tagsAdded: '+{names}', tagsRemoved: '−{names}', rules: 'rules: {names}', dabs: 'fixed {n} links to disambiguation pages', translated: 'translated text',
  },
  bn: {
    links: '{n}টি সংযোগ ঠিক করা হয়েছে', catsAdded: '+{n}টি বিষয়শ্রেণী', catsRemoved: '−{n}টি বিষয়শ্রেণী', catsChanged: '{n}টি বিষয়শ্রেণী পরিবর্তিত', catsSorted: 'বিষয়শ্রেণী সাজানো হয়েছে',
    defaultsort: 'DEFAULTSORT', refs: '{n}টি খালি তথ্যসূত্র পূরণ', tagsAdded: '+{names}', tagsRemoved: '−{names}', rules: 'নিয়ম: {names}', dabs: 'দ্ব্যর্থতা নিরসন পাতার {n}টি সংযোগ ঠিক করা হয়েছে', translated: 'লেখা অনুবাদ',
  },
};

export const SUMMARY_SUFFIX = ' · Wikimedia ToolKIT';

export function toolSummary(lang: string, use: ToolUse): string {
  const p = PARTS[lang] || PARTS.en;
  const n = (k: string, v: number) => p[k].replace('{n}', String(v));
  const names = (k: string, v: string[]) => p[k].replace('{names}', v.slice(0, 8).map((x) => (k === 'rules' ? x : `{{${x}}}`)).join(', '));
  const out: string[] = [];
  if (use.links) out.push(n('links', use.links));
  if (use.catsAdded) out.push(n('catsAdded', use.catsAdded));
  if (use.catsRemoved) out.push(n('catsRemoved', use.catsRemoved));
  if (use.catsChanged) out.push(n('catsChanged', use.catsChanged));
  if (use.catsSorted) out.push(p.catsSorted);
  if (use.defaultsort) out.push(p.defaultsort);
  if (use.refs) out.push(n('refs', use.refs));
  if (use.tagsAdded?.length) out.push(names('tagsAdded', use.tagsAdded));
  if (use.tagsRemoved?.length) out.push(names('tagsRemoved', use.tagsRemoved));
  if (use.rules?.length) out.push(names('rules', use.rules));
  if (use.dabs) out.push(n('dabs', use.dabs));
  if (use.translated) out.push(p.translated);
  if (!out.length) return '';
  const s = out.join('; ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function withSuffix(summary: string): string {
  const s = summary.trim();
  if (!s) return 'Wikimedia ToolKIT';
  return s.endsWith('Wikimedia ToolKIT') ? s : s + SUMMARY_SUFFIX;
}
