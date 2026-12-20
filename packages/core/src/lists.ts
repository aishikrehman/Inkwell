import { authedCall, type Token } from './auth';
import { call, WikiError, type Params } from './http';
import { NS, fullTitle, splitTitle, type SiteInfo } from './sites';
import { config } from './config';

export type ListKind =
  | 'category' | 'intersection' | 'embeddedin' | 'backlinks' | 'linksfrom' | 'search' | 'prefix'
  | 'usercontribs' | 'newpages' | 'recentchanges' | 'random' | 'fileusage' | 'filesonpage' | 'templatesonpage'
  | 'categoriesonpage' | 'special' | 'petscan' | 'wanted' | 'watchlist';

export const LIST_KINDS: ListKind[] = ['category', 'intersection', 'embeddedin', 'backlinks', 'linksfrom', 'search', 'prefix', 'usercontribs', 'newpages', 'recentchanges', 'random', 'fileusage', 'filesonpage', 'templatesonpage', 'categoriesonpage', 'special', 'petscan', 'wanted', 'watchlist'];

export const SPECIAL_PAGES = ['UnconnectedPages', 'Uncategorizedpages', 'Uncategorizedcategories', 'Uncategorizedtemplates', 'Uncategorizedimages', 'Lonelypages', 'Deadendpages', 'Ancientpages', 'Shortpages', 'Longpages', 'Withoutinterwiki', 'Mostlinked', 'Mostlinkedtemplates', 'Mostlinkedcategories', 'Fewestrevisions', 'Unusedcategories', 'Unusedtemplates', 'BrokenRedirects', 'DoubleRedirects'] as const;
export type SpecialPage = (typeof SPECIAL_PAGES)[number];

export interface ListFilter { exclude?: string; include?: string; redirects?: 'only' | 'none' | 'any' }

export interface ListParams {
  title?: string;
  query?: string;
  user?: string;
  depth?: number;
  days?: number;
  from?: string;
  to?: string;
  onlyNew?: boolean;
  psid?: string;
  wanted?: 'templates' | 'categories' | 'pages';
  special?: SpecialPage;
  titles?: string[];
  namespaces?: number[];
  filter?: ListFilter;
}

export interface ListResult { titles: string[]; truncated: boolean }

export const MAX_LIST = 5000;

async function paged(site: SiteInfo, params: Params, key: string, limit: number, pick: (row: any) => string | null, token?: Token): Promise<ListResult> {
  const out: string[] = [];
  const seen = new Set<string>();
  let cont: Record<string, string> = {};
  for (let i = 0; i < 200; i++) {
    const p: Params = { action: 'query', ...params, ...cont };
    const data = token ? await authedCall(site.api, p, token) : await call(site.api, p);
    const rows = key.split('.').reduce((o: any, k) => (o ? o[k] : undefined), data.query) || [];
    for (const row of rows) {
      const t = pick(row);
      if (t && !seen.has(t)) {
        seen.add(t);
        out.push(t);
        if (out.length >= limit) return { titles: out, truncated: true };
      }
    }
    if (!data.continue) return { titles: out, truncated: false };
    const { continue: _c, ...rest } = data.continue;
    cont = { ...rest, continue: data.continue.continue };
  }
  return { titles: out, truncated: true };
}

const nsParam = (ns?: number[]) => (ns && ns.length ? ns.join('|') : undefined);
const byTitle = (row: any) => row.title as string;

function need(v: string | undefined, what: string): string {
  const s = (v || '').trim();
  if (!s) throw new WikiError('badparams', `Missing ${what}.`);
  return s;
}

async function category(site: SiteInfo, title: string, depth: number, namespaces: number[] | undefined, limit: number): Promise<ListResult> {
  const root = fullTitle(site, NS.category, splitTitle(site, title).ns === NS.category ? splitTitle(site, title).rest : title);
  const out = new Set<string>();
  const visited = new Set<string>([root]);
  let level = [root];
  const wantNs = namespaces && namespaces.length ? new Set(namespaces) : null;
  for (let d = 0; d <= depth && level.length; d++) {
    const next: string[] = [];
    for (const cat of level) {
      const r = await paged(site, { list: 'categorymembers', cmtitle: cat, cmlimit: 'max', cmprop: 'title|type' }, 'categorymembers', MAX_LIST * 2, (row) => `${row.ns}\u0000${row.title}`);
      for (const k of r.titles) {
        const [nsStr, t] = k.split('\u0000');
        const ns = Number(nsStr);
        if (ns === NS.category && d < depth && !visited.has(t)) { visited.add(t); next.push(t); }
        if (!wantNs || wantNs.has(ns)) out.add(t);
        if (out.size >= limit) return { titles: [...out].slice(0, limit), truncated: true };
      }
    }
    level = next;
  }
  return { titles: [...out], truncated: false };
}

async function petscan(psid: string, limit: number): Promise<ListResult> {
  if (!/^\d+$/.test(psid)) throw new WikiError('badparams', 'PetScan id must be a number.');
  const res = await fetch(`https://petscan.wmcloud.org/?psid=${psid}&format=json&output_compatability=quick-intersection&doit=1`, { headers: { 'User-Agent': config.userAgent }, signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new WikiError('http', `PetScan: HTTP ${res.status}`);
  const data = (await res.json()) as any;
  const pages: any[] = data.pages || data['*']?.[0]?.a?.['*'] || [];
  const titles: string[] = [];
  for (const p of pages) {
    const raw = typeof p === 'string' ? p : p.page_title || p.title;
    if (!raw) continue;
    const ns = typeof p === 'object' ? p.nstext || p.page_namespace_text || '' : '';
    titles.push(((ns ? ns + ':' : '') + raw).replace(/_/g, ' '));
    if (titles.length >= limit) return { titles, truncated: true };
  }
  return { titles, truncated: false };
}

async function raw(site: SiteInfo, kind: ListKind, params: ListParams, limit = 500, token?: Token): Promise<ListResult> {
  const lim = Math.max(1, Math.min(MAX_LIST, Math.floor(limit) || 500));
  const ns = nsParam(params.namespaces);
  switch (kind) {
    case 'category':
      return category(site, need(params.title, 'category'), Math.max(0, Math.min(3, params.depth || 0)), params.namespaces, lim);
    case 'embeddedin': {
      const t = need(params.title, 'template');
      const title = splitTitle(site, t).ns === 0 && !t.includes(':') ? fullTitle(site, NS.template, t) : t;
      return paged(site, { list: 'embeddedin', eititle: title, einamespace: ns, eilimit: 'max' }, 'embeddedin', lim, byTitle);
    }
    case 'backlinks':
      return paged(site, { list: 'backlinks', bltitle: need(params.title, 'page'), blnamespace: ns, bllimit: 'max' }, 'backlinks', lim, byTitle);
    case 'search':
      return paged(site, { list: 'search', srsearch: need(params.query, 'search'), srnamespace: ns ?? '0', srlimit: 'max', srprop: '', srwhat: 'text' }, 'search', Math.min(lim, 10000), byTitle);
    case 'prefix': {
      const { ns: pns, rest } = splitTitle(site, need(params.title, 'prefix'));
      return paged(site, { list: 'allpages', apprefix: rest, apnamespace: pns, aplimit: 'max', apfilterredir: 'nonredirects' }, 'allpages', lim, byTitle);
    }
    case 'usercontribs':
      return paged(site, {
        list: 'usercontribs',
        ucuser: need(params.user, 'user'),
        ucnamespace: ns,
        uclimit: 'max',
        ucprop: 'title',
        ucshow: params.onlyNew ? 'new' : undefined,
        ucstart: params.to ? new Date(params.to).toISOString() : undefined,
        ucend: params.from ? new Date(params.from).toISOString() : undefined,
      }, 'usercontribs', lim, byTitle);
    case 'newpages': {
      const days = Math.max(1, Math.min(30, params.days || 7));
      return paged(site, { list: 'recentchanges', rctype: 'new', rcnamespace: ns ?? '0', rclimit: 'max', rcprop: 'title', rcshow: '!redirect', rcend: new Date(Date.now() - days * 86400_000).toISOString() }, 'recentchanges', lim, byTitle);
    }
    case 'petscan':
      return petscan(need(params.psid, 'PetScan id'), lim);
    case 'wanted': {
      const page = params.wanted === 'templates' ? 'Wantedtemplates' : params.wanted === 'categories' ? 'Wantedcategories' : 'Wantedpages';
      return paged(site, { list: 'querypage', qppage: page, qplimit: 'max' }, 'querypage.results', lim, (row) => row.title);
    }
    case 'intersection': {
      const cats = (params.titles || []).map((t) => t.trim()).filter(Boolean).slice(0, 5);
      if (cats.length < 2) throw new WikiError('badparams', 'Give at least two categories.');
      const lists = [];
      for (const c of cats) lists.push(new Set((await category(site, c, Math.max(0, Math.min(3, params.depth || 0)), params.namespaces, MAX_LIST * 4)).titles));
      const [first, ...rest] = lists;
      const titles = [...first].filter((t) => rest.every((l) => l.has(t)));
      return { titles: titles.slice(0, lim), truncated: titles.length > lim };
    }
    case 'linksfrom':
      return linksOf(site, 'links', 'pl', need(params.title, 'page'), ns, lim);
    case 'filesonpage':
      return linksOf(site, 'images', 'im', need(params.title, 'page'), undefined, lim);
    case 'templatesonpage':
      return linksOf(site, 'templates', 'tl', need(params.title, 'page'), ns, lim);
    case 'categoriesonpage':
      return linksOf(site, 'categories', 'cl', need(params.title, 'page'), undefined, lim);
    case 'fileusage': {
      const t = need(params.title, 'file');
      const title = splitTitle(site, t).ns === NS.file ? t : fullTitle(site, NS.file, t);
      return paged(site, { list: 'imageusage', iutitle: title, iunamespace: ns, iulimit: 'max' }, 'imageusage', lim, byTitle);
    }
    case 'recentchanges': {
      const days = Math.max(1, Math.min(30, params.days || 1));
      return paged(site, { list: 'recentchanges', rctype: 'edit|new', rcnamespace: ns ?? '0', rclimit: 'max', rcprop: 'title', rcshow: params.user ? undefined : '!bot', rcuser: params.user || undefined, rcend: new Date(Date.now() - days * 86400_000).toISOString() }, 'recentchanges', lim, byTitle);
    }
    case 'random':
      return paged(site, { list: 'random', rnnamespace: ns ?? '0', rnlimit: 'max', rnfilterredir: 'nonredirects' }, 'random', lim, byTitle).then((r) => ({ titles: r.titles, truncated: false }));
    case 'special': {
      const page = params.special;
      if (!page || !(SPECIAL_PAGES as readonly string[]).includes(page)) throw new WikiError('badparams', 'Choose a special page.');
      return paged(site, { list: 'querypage', qppage: page, qplimit: 'max' }, 'querypage.results', lim, (row) => (ns && !ns.split('|').includes(String(row.ns)) ? null : row.title));
    }
    case 'watchlist':
      if (!token) throw new WikiError('login', 'Log in first.');
      return paged(site, { list: 'watchlistraw', wrnamespace: ns, wrlimit: 'max' }, 'watchlistraw', lim, byTitle, token);
  }
  throw new WikiError('badparams', `Unknown list: ${kind}`);
}

export function toSourceTitles(target: SiteInfo, source: SiteInfo, titles: string[]): string[] {
  return titles.map((t) => {
    const { ns, rest } = splitTitle(target, t);
    return fullTitle(source, ns, rest);
  });
}

async function linksOf(site: SiteInfo, prop: string, prefix: string, title: string, ns: string | undefined, limit: number): Promise<ListResult> {
  const out: string[] = [];
  let cont: Record<string, string> = {};
  for (let i = 0; i < 100; i++) {
    const data = await call(site.api, { action: 'query', prop, titles: title, [prefix + 'limit']: 'max', [prefix + 'namespace']: ns, ...cont });
    for (const row of data.query?.pages?.[0]?.[prop] || []) {
      out.push(row.title);
      if (out.length >= limit) return { titles: out, truncated: true };
    }
    if (!data.continue) break;
    const { continue: c, ...rest } = data.continue;
    cont = { ...rest, continue: c };
  }
  return { titles: out, truncated: false };
}

async function redirectFlags(site: SiteInfo, titles: string[]): Promise<Map<string, boolean>> {
  const out = new Map<string, boolean>();
  for (let i = 0; i < titles.length; i += 50) {
    const data = await call(site.api, { action: 'query', titles: titles.slice(i, i + 50).join('|'), prop: 'info' });
    for (const p of data.query?.pages || []) out.set(p.title, !!p.redirect);
  }
  return out;
}

function safeRegex(src: string | undefined): RegExp | null {
  if (!src) return null;
  if (src.length > 200) throw new WikiError('badparams', 'Filter is too long.');
  try { return new RegExp(src, 'u'); } catch { throw new WikiError('badparams', 'The filter is not a valid regular expression.'); }
}

export async function fetchList(site: SiteInfo, kind: ListKind, params: ListParams, limit = 500, token?: Token): Promise<ListResult> {
  const r = await raw(site, kind, params, limit, token);
  const f = params.filter;
  if (!f) return r;
  const inc = safeRegex(f.include);
  const exc = safeRegex(f.exclude);
  let titles = r.titles.filter((t) => (!inc || inc.test(t)) && (!exc || !exc.test(t)));
  if (f.redirects === 'only' || f.redirects === 'none') {
    const flags = await redirectFlags(site, titles);
    titles = titles.filter((t) => (f.redirects === 'only' ? flags.get(t) : !flags.get(t)));
  }
  return { titles, truncated: r.truncated };
}
