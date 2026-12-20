import { call } from './http';
import { config } from './config';
import { resolve } from './resolve';
import { fullTitle, NS, splitTitle, type SiteInfo } from './sites';

export type CiteKind = 'web' | 'news' | 'journal' | 'book';
export interface BareRef { start: number; end: number; raw: string; open: string; url: string; label: string }
export interface CiteTemplate { kind: CiteKind; name: string; found: boolean; params: Record<string, string> }
export interface CiteTemplates { templates: Record<CiteKind, CiteTemplate> }
export interface Citation { [key: string]: unknown }
export interface RefProposal { raw: string; url: string; kind: CiteKind | null; template: string | null; replacement: string | null; title: string | null; error: string | null }
export interface RefFillOptions { accessDate: string | null; max?: number }

export const CITE_EN: Record<CiteKind, string> = {
  web: 'Template:Cite web',
  news: 'Template:Cite news',
  journal: 'Template:Cite journal',
  book: 'Template:Cite book',
};

const FIELDS = ['url', 'title', 'last', 'first', 'author', 'date', 'website', 'work', 'newspaper', 'journal', 'publisher', 'place', 'volume', 'issue', 'pages', 'doi', 'isbn', 'issn', 'pmid', 'language', 'access-date'] as const;
const ALT: Record<string, string[]> = { 'access-date': ['accessdate'], website: ['work'], newspaper: ['work'], journal: ['work'], last: ['last1', 'author-last'], first: ['first1', 'author-first'], place: ['location'], pages: ['page'] };

export function findBareRefs(text: string): BareRef[] {
  const masked = text.replace(/<!--[\s\S]*?(?:-->|$)|<(nowiki|pre)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, (m) => ' '.repeat(m.length));
  const re = /(<ref\b[^>/]*>)\s*(?:(https?:\/\/[^\s<>\[\]{}|]+)|\[\s*(https?:\/\/[^\s<>\[\]{}|]+)(?:\s+([^\]\n]*))?\])\s*\.?\s*(<\/ref\s*>)/gi;
  const out: BareRef[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(masked))) {
    const raw = text.slice(m.index, m.index + m[0].length);
    const url = (m[2] || m[3]).replace(/[.,;:]+$/, '');
    out.push({ start: m.index, end: m.index + m[0].length, raw, open: text.slice(m.index, m.index + m[1].length), url, label: (m[4] || '').trim() });
  }
  return out;
}

function host(site: SiteInfo): string {
  return new URL(site.api).host;
}

export async function citoid(site: SiteInfo, url: string): Promise<Citation | null> {
  const endpoint = `https://${host(site)}/api/rest_v1/data/citation/mediawiki/${encodeURIComponent(url)}`;
  let res: Response;
  try {
    res = await fetch(endpoint, { headers: { 'User-Agent': config.userAgent, 'Api-User-Agent': config.userAgent, Accept: 'application/json', 'Accept-Language': site.lang }, signal: AbortSignal.timeout(30_000) });
  } catch (err) {
    throw new Error(`Citoid: ${(err as Error).message}`);
  }
  if (res.status === 404 || res.status === 415) return null;
  if (!res.ok) throw new Error(`Citoid: HTTP ${res.status}`);
  const data = (await res.json().catch(() => null)) as unknown;
  const first = Array.isArray(data) ? data[0] : null;
  return first && typeof first === 'object' ? (first as Citation) : null;
}

export function mapParams(td: any): Record<string, string> {
  const out: Record<string, string> = {};
  const params = td?.params && typeof td.params === 'object' ? td.params : {};
  const index = new Map<string, string>();
  for (const [name, p] of Object.entries<any>(params)) {
    index.set(name.toLowerCase(), name);
    for (const a of Array.isArray(p?.aliases) ? p.aliases : []) if (typeof a === 'string' && !index.has(a.toLowerCase())) index.set(a.toLowerCase(), name);
  }
  const want: string[] = [...FIELDS];
  for (let n = 1; n <= 9; n++) want.push(`last${n}`, `first${n}`, `author${n}`);
  for (const f of want) {
    const hit = [f, ...(ALT[f] || [])].map((x) => index.get(x)).find(Boolean);
    if (hit) out[f] = hit;
  }
  return out;
}

export async function findCiteTemplates(source: SiteInfo, target: SiteInfo): Promise<CiteTemplates> {
  const kinds = Object.keys(CITE_EN) as CiteKind[];
  const res = await resolve(source, target, kinds.map((k) => CITE_EN[k]));
  const local = new Map<CiteKind, string>();
  for (const k of kinds) {
    const t = res.get(CITE_EN[k])?.target;
    if (t) local.set(k, splitTitle(target, t).rest);
  }
  const tds = new Map<string, any>();
  if (local.size) {
    const titles = [...local.values()].map((n) => fullTitle(target, NS.template, n));
    const d = await call(target.api, { action: 'templatedata', titles: titles.join('|'), redirects: true, lang: target.lang, includeMissingTitles: true }).catch(() => null);
    const pages = d?.pages ? (Array.isArray(d.pages) ? d.pages : Object.values(d.pages)) : [];
    const norm = new Map<string, string>([...(d?.normalized || []), ...(d?.redirects || [])].map((x: any) => [x.to, x.from]));
    for (const p of pages as any[]) {
      if (!p?.title || p.missing) continue;
      const rest = splitTitle(target, p.title).rest;
      tds.set(rest, p);
      const from = norm.get(p.title);
      if (from) tds.set(splitTitle(target, from).rest, p);
    }
  }
  const templates = {} as Record<CiteKind, CiteTemplate>;
  for (const k of kinds) {
    const name = local.get(k);
    templates[k] = name ? { kind: k, name, found: true, params: mapParams(tds.get(name)) } : { kind: k, name: splitTitle(source, CITE_EN[k]).rest, found: false, params: {} };
  }
  return { templates };
}

export function citeKind(c: Citation): CiteKind {
  const t = String(c.itemType || '');
  if (t === 'newspaperArticle' || t === 'magazineArticle') return 'news';
  if (t === 'journalArticle' || t === 'conferencePaper') return 'journal';
  if (t === 'book' || t === 'bookSection') return 'book';
  return 'web';
}

function pickTemplate(set: CiteTemplates, kind: CiteKind): CiteTemplate {
  const t = set.templates[kind];
  return t.found || kind === 'web' ? t : set.templates.web.found ? set.templates.web : t;
}

function clean(v: unknown): string {
  const s = Array.isArray(v) ? String(v[0] ?? '') : v === null || v === undefined ? '' : String(v);
  return s.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().replace(/\|/g, '&#124;').replace(/\{\{/g, '&#123;&#123;').replace(/\}\}/g, '&#125;&#125;').replace(/\[/g, '&#91;').replace(/\]/g, '&#93;').slice(0, 500);
}

export function buildCite(c: Citation, tpl: CiteTemplate, url: string, opts: RefFillOptions): string | null {
  const title = clean(c.title);
  if (!title) return null;
  const name = (f: string) => tpl.params[f] || f;
  const parts: [string, string][] = [];
  const add = (f: string, v: unknown) => { const s = clean(v); if (s) parts.push([name(f), s]); };
  add('url', c.url || url);
  add('title', c.title);
  const authors = Array.isArray(c.author) ? (c.author as unknown[]).filter(Array.isArray).slice(0, 9) as string[][] : [];
  const numbered = (f: string, n: number) => (n === 1 ? tpl.params[f] || tpl.params[`${f}1`] || f : tpl.params[`${f}${n}`] || `${name(f).replace(/1$/, '')}${n}`);
  authors.forEach((a, i) => {
    const n = i + 1;
    const first = clean(a[0]);
    const last = clean(a[1]);
    if (last && first) {
      parts.push([numbered('last', n), last]);
      parts.push([numbered('first', n), first]);
    } else if (last || first) {
      parts.push([numbered('author', n), last || first]);
    }
  });
  add('date', c.date);
  const container = c.publicationTitle || c.websiteTitle;
  if (container) add(tpl.kind === 'news' ? 'newspaper' : tpl.kind === 'journal' ? 'journal' : 'website', container);
  if (c.publisher && clean(c.publisher) !== clean(container)) add('publisher', c.publisher);
  if (tpl.kind === 'book') add('place', c.place);
  if (tpl.kind === 'journal' || tpl.kind === 'book') {
    add('volume', c.volume);
    add('issue', c.issue);
    add('pages', c.pages);
  }
  add('doi', c.DOI);
  add('isbn', c.ISBN);
  if (tpl.kind === 'journal') add('pmid', c.PMID);
  const lang = clean(c.language);
  if (lang && /^[a-z]{2,3}(-[a-z]+)?$/i.test(lang)) parts.push([name('language'), lang]);
  if (opts.accessDate) parts.push([name('access-date'), opts.accessDate]);
  return `{{${tpl.name} ${parts.map(([k, v]) => `|${k}=${v}`).join(' ')}}}`;
}

export function replaceRef(ref: Pick<BareRef, 'open'>, cite: string): string {
  return `${ref.open}${cite}</ref>`;
}

export async function proposeRefs(target: SiteInfo, text: string, templates: CiteTemplates, opts: RefFillOptions): Promise<RefProposal[]> {
  const refs = findBareRefs(text);
  const seen = new Set<string>();
  const unique = refs.filter((r) => (seen.has(r.raw) ? false : (seen.add(r.raw), true))).slice(0, opts.max ?? 50);
  const cache = new Map<string, Promise<Citation | null>>();
  const out: RefProposal[] = new Array(unique.length);
  let next = 0;
  const worker = async () => {
    while (next < unique.length) {
      const i = next++;
      const r = unique[i];
      const base: RefProposal = { raw: r.raw, url: r.url, kind: null, template: null, replacement: null, title: null, error: null };
      try {
        if (!cache.has(r.url)) cache.set(r.url, citoid(target, r.url));
        const c = await cache.get(r.url)!;
        if (!c) { out[i] = { ...base, error: 'No citation data was found for this link.' }; continue; }
        const kind = citeKind(c);
        const tpl = pickTemplate(templates, kind);
        const cite = buildCite(c, tpl, r.url, opts);
        out[i] = cite ? { ...base, kind: tpl.kind, template: tpl.name, title: clean(c.title), replacement: replaceRef(r, cite) } : { ...base, error: 'The citation data has no title.' };
      } catch (err) {
        out[i] = { ...base, error: (err as Error).message };
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return out;
}

export function applyRefs(text: string, picks: { raw: string; replacement: string }[]): { text: string; applied: number } {
  let out = text;
  let applied = 0;
  for (const p of picks) {
    if (!p.raw || !p.replacement || p.raw === p.replacement || !out.includes(p.raw)) continue;
    out = out.split(p.raw).join(p.replacement);
    applied++;
  }
  return { text: out, applied };
}
