import { SURFACES, TOOL_IDS, type Where } from '@wi/shared';
import { readStore, writeStore } from './store';
import { toolById } from './tools';

export interface ReaderLangLink { lang: string; name: string; autonym: string; title: string; host: string; href: string }
export interface ReaderCategory { title: string; name: string; hidden: boolean; href: string }
export interface ReaderPage {
  host: string; dbname: string; title: string; displaytitle: string; ns: number; revid: number; oldid: number | null; redirectedFrom: string | null; mainpage: boolean;
  html: string; styles: string; lang: string; dir: 'ltr' | 'rtl'; langlinks: ReaderLangLink[]; categories: ReaderCategory[]; item: string | null;
}
export interface ReaderRev { revid: number; parentid: number; user: string; timestamp: string; comment: string; size: number; delta: number | null; minor: boolean }
export interface ReaderSide { revid: number; user: string; timestamp: string; comment: string; size: number }
export interface ReaderDiff { host: string; dbname: string; title: string; from: ReaderSide | null; to: ReaderSide; html: string; styles: string }
export interface ReaderHit { title: string; snippet: string; href: string }

export function titlePath(title: string): string {
  return encodeURIComponent(title.replace(/ /g, '_')).replace(/%2F/gi, '/').replace(/%3A/gi, ':').replace(/%2C/gi, ',');
}

export function readHref(host: string, title: string, query: Record<string, string> = {}): string {
  const q = new URLSearchParams(query).toString();
  return `/read/${host}/${titlePath(title)}${q ? `?${q}` : ''}`;
}

export function editHref(dbname: string, title: string): string {
  return `/tool/wikiedit?${new URLSearchParams({ wiki: dbname, title })}`;
}

export const hostOfUrl = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
};

export function titleFromParam(v: unknown): string {
  const raw = Array.isArray(v) ? v.join('/') : typeof v === 'string' ? v : '';
  return raw.replace(/_/g, ' ').trim();
}

export interface PageTool { id: string; label: string; icon: string; href: string }

function whereOf(p: ReaderPage): Where[] {
  const out: Where[] = ['any'];
  const wikidata = /(^|\.)wikidata\.org$/.test(p.host);
  if (wikidata && p.ns === 0) out.push('item');
  else if (p.ns === 0) out.push('article');
  if (p.ns === 14) out.push('category');
  if (p.ns === 6) out.push('file');
  if (p.ns === 3) out.push('usertalk');
  if (/wikisource\.org$/.test(p.host)) {
    if (p.html.includes('prp-page')) out.push('wspage');
    if (p.html.includes('prp-index')) out.push('wsindex');
  }
  return out;
}

export function pageTools(p: ReaderPage): PageTool[] {
  const where = new Set(whereOf(p));
  const out: PageTool[] = [];
  for (const id of TOOL_IDS) {
    if (id === 'wikiedit') continue;
    const w = SURFACES[id].wiki;
    if (!w || !w.where.some((x) => where.has(x))) continue;
    const tool = toolById(id);
    if (!tool) continue;
    const q = new URLSearchParams({ wiki: p.dbname, title: p.title });
    if (id === 'linkfixer') q.set('pages', p.title);
    out.push({ id, label: w.label, icon: tool.icon, href: `${tool.path}?${q}` });
  }
  return out;
}

const RECENT = 'wi-reader-recent';
export interface RecentRead { host: string; title: string; at: number }

export function recentReads(): RecentRead[] {
  return readStore<RecentRead[]>(RECENT, []).filter((r) => r && r.host && r.title);
}

export function noteRead(host: string, title: string): void {
  const list = recentReads().filter((r) => !(r.host === host && r.title === title));
  list.unshift({ host, title, at: Date.now() });
  writeStore(RECENT, list.slice(0, 30));
}
