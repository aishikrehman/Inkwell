import { call } from './http';
import type { SiteInfo } from './sites';

export type SearchSort = 'relevance' | 'edited' | 'created' | 'title';
export interface SearchFilters {
  q: string;
  ns?: number[];
  category?: string;
  titleOnly?: boolean;
  sort?: SearchSort;
  after?: string;
  before?: string;
  minSize?: number;
  maxSize?: number;
  offset?: number;
  limit?: number;
}
export interface SearchHit { title: string; ns: number; snippet: string; size: number; words: number; timestamp: string }
export interface SearchResult { hits: SearchHit[]; total: number; next: number | null; dropped: number; suggestion: string | null }
export interface SearchNamespace { id: number; name: string }

const SORT: Record<SearchSort, string> = { relevance: 'relevance', edited: 'last_edit_desc', created: 'create_timestamp_desc', title: 'title_natural_asc' };

const quote = (s: string) => `"${s.replace(/"/g, ' ').trim()}"`;

export function searchQuery(f: SearchFilters): string {
  const q = f.q.replace(/\s+/g, ' ').trim();
  const parts: string[] = [];
  if (q) parts.push(f.titleOnly ? `intitle:${quote(q)}` : q);
  const cat = (f.category || '').replace(/^[^:]+:/, '').trim();
  if (cat) parts.push(`incategory:${quote(cat.replace(/ /g, '_'))}`);
  return parts.join(' ');
}

const day = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '');

export function keepHit(h: SearchHit, f: SearchFilters): boolean {
  const date = h.timestamp.slice(0, 10);
  const after = day(f.after);
  const before = day(f.before);
  if (after && date < after) return false;
  if (before && date > before) return false;
  if (f.minSize && h.size < f.minSize) return false;
  if (f.maxSize && h.size > f.maxSize) return false;
  return true;
}

export async function searchPages(site: SiteInfo, f: SearchFilters): Promise<SearchResult> {
  const srsearch = searchQuery(f);
  if (!srsearch) return { hits: [], total: 0, next: null, dropped: 0, suggestion: null };
  const ns = (f.ns || []).filter((n) => Number.isInteger(n) && site.namespaces.has(n));
  const limit = Math.min(Math.max(f.limit || 50, 1), 100);
  const filtered = !!(day(f.after) || day(f.before) || f.minSize || f.maxSize);
  const d = await call(site.api, {
    action: 'query', list: 'search', srsearch, srlimit: filtered ? 100 : limit, sroffset: Math.max(0, f.offset || 0),
    srnamespace: ns.length ? ns.join('|') : '0', srsort: SORT[f.sort || 'relevance'] || 'relevance',
    srprop: 'snippet|size|wordcount|timestamp', srinfo: 'totalhits|suggestion', srenablerewrites: 1,
  });
  const raw: SearchHit[] = ((d.query?.search || []) as Record<string, unknown>[]).map((s) => ({
    title: String(s.title ?? ''), ns: Number(s.ns) || 0, snippet: String(s.snippet ?? ''),
    size: Number(s.size) || 0, words: Number(s.wordcount) || 0, timestamp: String(s.timestamp ?? ''),
  }));
  const hits = raw.filter((h) => keepHit(h, f));
  const next = d.continue?.sroffset !== undefined ? Number(d.continue.sroffset) : null;
  return { hits, total: Number(d.query?.searchinfo?.totalhits) || 0, next, dropped: raw.length - hits.length, suggestion: d.query?.searchinfo?.suggestion ? String(d.query.searchinfo.suggestion) : null };
}

export function searchNamespaces(site: SiteInfo): SearchNamespace[] {
  return [...site.namespaces.values()].filter((n) => n.id >= 0).sort((a, b) => a.id - b.id).map((n) => ({ id: n.id, name: n.name }));
}

export interface TargetKind { kind: 'page' | 'user' | 'category' | 'file' | 'template' | 'item' | 'property' | 'lexeme' | 'url'; ns: number; title: string }

export function targetKind(site: SiteInfo, raw: string): TargetKind {
  const v = raw.trim();
  if (/^https?:\/\//i.test(v)) return { kind: 'url', ns: 0, title: v };
  if (/^Q\d+$/i.test(v)) return { kind: 'item', ns: 0, title: v.toUpperCase() };
  if (/^P\d+$/i.test(v)) return { kind: 'property', ns: 120, title: v.toUpperCase() };
  if (/^L\d+$/i.test(v)) return { kind: 'lexeme', ns: 146, title: v.toUpperCase() };
  const m = /^([^:]+):(.*)$/.exec(v);
  const ns = m ? site.lookup.get(m[1].trim().toLowerCase().replace(/_/g, ' ')) : undefined;
  const kind: TargetKind['kind'] = ns === 2 || ns === 3 ? 'user' : ns === 14 ? 'category' : ns === 6 ? 'file' : ns === 10 ? 'template' : 'page';
  return { kind, ns: ns ?? 0, title: v };
}
