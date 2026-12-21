import { SITE_NAME, SUMMARY_TAIL } from '@wi/shared';
import { applyCatOps, catSyntax, parseCategories, parseDefaultSort, topCategories, type CatOp } from './categories';
import { categoryStatus, defaultSortWord, tidyCategories, type TidyOptions, type TidyResult } from './catsync';
import { parseLinks, type LinkOccurrence } from './disambig';
import { call, chunks } from './http';
import { findCiteTemplates, type CiteTemplates } from './reffill';
import { siteInfo, type SiteInfo } from './sites';
import { templateAliases, type TagSet } from './tagger';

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

export interface RedirectLink extends LinkOccurrence { to: string }
export interface TextRedirects { links: RedirectLink[]; redirects: { from: string; to: string }[] }

export async function textRedirectLinks(site: SiteInfo, text: string, self = ''): Promise<TextRedirects> {
  const links = parseLinks(text, site);
  const keys = [...new Set(links.map((l) => l.key))];
  const map = new Map<string, { to: string; fragment: string }>();
  for (const part of chunks(keys)) {
    const d = await call(site.api, { action: 'query', titles: part.join('|'), redirects: true }, { post: true });
    const norm = new Map<string, string>((d.query?.normalized || []).map((x: any) => [x.from, x.to]));
    const redir = new Map<string, { to: string; fragment: string }>((d.query?.redirects || []).map((x: any) => [x.from, { to: String(x.to), fragment: x.tofragment ? String(x.tofragment) : '' }]));
    for (const k of part) {
      const r = redir.get(norm.get(k) || k);
      if (r && r.to !== self) map.set(k, r);
    }
  }
  const out = links.flatMap((l): RedirectLink[] => {
    const r = map.get(l.key);
    if (!r) return [];
    const hash = l.target.indexOf('#');
    const frag = hash >= 0 ? l.target.slice(hash + 1).trim() : r.fragment;
    return [{ ...l, to: frag ? `${r.to}#${frag}` : r.to }];
  });
  const pairs = new Map<string, string>();
  for (const l of out) pairs.set(l.key, map.get(l.key)!.to);
  return { links: out, redirects: [...pairs].map(([from, to]) => ({ from, to })).sort((a, b) => a.from.localeCompare(b.from)) };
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
  files?: number;
  redirects?: number;
  imported?: string;
  ocr?: boolean;
}

const PARTS: Record<string, Record<string, string>> = {
  en: {
    links: 'Fixed {n} links', catsAdded: '+{n} categories', catsRemoved: '−{n} categories', catsChanged: 'changed {n} categories', catsSorted: 'sorted categories',
    defaultsort: 'DEFAULTSORT', refs: 'filled {n} bare references', tagsAdded: '+{names}', tagsRemoved: '−{names}', rules: 'rules: {names}', dabs: 'fixed {n} links to disambiguation pages', translated: 'translated text',
    files: 'replaced {n} file uses', redirects: 'bypassed {n} redirects', imported: 'imported from {names}', ocr: 'OCR text, not proofread',
  },
  bn: {
    links: '{n}টি সংযোগ ঠিক করা হয়েছে', catsAdded: '+{n}টি বিষয়শ্রেণী', catsRemoved: '−{n}টি বিষয়শ্রেণী', catsChanged: '{n}টি বিষয়শ্রেণী পরিবর্তিত', catsSorted: 'বিষয়শ্রেণী সাজানো হয়েছে',
    defaultsort: 'DEFAULTSORT', refs: '{n}টি খালি তথ্যসূত্র পূরণ', tagsAdded: '+{names}', tagsRemoved: '−{names}', rules: 'নিয়ম: {names}', dabs: 'দ্ব্যর্থতা নিরসন পাতার {n}টি সংযোগ ঠিক করা হয়েছে', translated: 'লেখা অনুবাদ',
    files: '{n}টি চিত্রের ব্যবহার প্রতিস্থাপন', redirects: '{n}টি পুনর্নির্দেশ এড়ানো হয়েছে', imported: '{names} থেকে আমদানি', ocr: 'ওসিআর লেখা, মুদ্রণ সংশোধন হয়নি',
  },
};

export const SUMMARY_SUFFIX = SUMMARY_TAIL;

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
  if (use.files) out.push(n('files', use.files));
  if (use.redirects) out.push(n('redirects', use.redirects));
  if (use.imported) out.push(p.imported.replace('{names}', use.imported));
  if (use.ocr) out.push(p.ocr);
  if (!out.length) return '';
  const s = out.join('; ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function withSuffix(summary: string): string {
  const s = summary.trim();
  if (!s) return `${SITE_NAME}`;
  return s.endsWith(`${SITE_NAME}`) ? s : s + SUMMARY_SUFFIX;
}
