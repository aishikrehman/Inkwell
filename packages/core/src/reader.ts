import type { WikiRef } from '@wi/shared';
import { call, WikiError } from './http';
import { nsName, splitTitle, wikis, type SiteInfo } from './sites';

export interface ReaderLangLink { lang: string; name: string; autonym: string; title: string; host: string; href: string }
export interface ReaderCategory { title: string; name: string; hidden: boolean; href: string }
export interface ReaderPage {
  host: string;
  dbname: string;
  title: string;
  displaytitle: string;
  ns: number;
  revid: number;
  oldid: number | null;
  redirectedFrom: string | null;
  mainpage: boolean;
  html: string;
  styles: string;
  lang: string;
  dir: 'ltr' | 'rtl';
  langlinks: ReaderLangLink[];
  categories: ReaderCategory[];
  item: string | null;
}
export interface ReaderRev { revid: number; parentid: number; user: string; timestamp: string; comment: string; size: number; delta: number | null; minor: boolean }
export interface ReaderSide { revid: number; user: string; timestamp: string; comment: string; size: number }
export interface ReaderDiff { host: string; dbname: string; title: string; from: ReaderSide | null; to: ReaderSide; html: string; styles: string }
export interface ReaderHit { title: string; snippet: string; href: string }

export const READER_SKIN = 'vector-2022';
const CONTENT_MODULES = ['skins.vector.styles', 'site.styles'];

const wikiHost = (w: WikiRef) => new URL(w.url).host;

export async function readerWiki(host: string): Promise<WikiRef> {
  const h = String(host || '').trim().toLowerCase();
  for (const w of (await wikis()).values()) if (wikiHost(w) === h) return w;
  throw new WikiError('unknownwiki', `${host} is not a Wikimedia wiki.`);
}

export async function readerHosts(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const w of (await wikis()).values()) out.set(wikiHost(w), w.dbname);
  return out;
}

export function readerTitlePath(title: string): string {
  return encodeURIComponent(title.replace(/ /g, '_')).replace(/%2F/gi, '/').replace(/%3A/gi, ':').replace(/%2C/gi, ',');
}

export function readerHref(host: string, title: string, query: Record<string, string> = {}, hash = ''): string {
  const q = new URLSearchParams(query).toString();
  return `/read/${host}/${readerTitlePath(title)}${q ? `?${q}` : ''}${hash}`;
}

export function wikiEditHref(dbname: string, title: string, section?: string | null): string {
  const q = new URLSearchParams({ wiki: dbname, title: title.replace(/_/g, ' ') });
  if (section && /^(\d+|T-\d+|new)$/.test(section)) q.set('section', section);
  return `/tool/wikiedit?${q}`;
}

export function readerStylesUrl(host: string, lang: string, modules: string[]): string {
  const list = [...new Set(modules.filter((m) => /^[\w.-]+$/.test(m)))].sort();
  const q = new URLSearchParams({ lang, modules: list.join('|'), only: 'styles', skin: READER_SKIN });
  return `https://${host}/w/load.php?${q}`;
}

const decodeTitle = (s: string) => {
  try {
    return decodeURIComponent(s).replace(/_/g, ' ');
  } catch {
    return s.replace(/_/g, ' ');
  }
};
const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

export function readerLink(raw: string, host: string, dbOf: (host: string) => string | undefined): string {
  if (!raw || /^(#|javascript:|data:|mailto:|tel:)/i.test(raw)) return /^javascript:/i.test(raw) ? '#' : raw;
  let u: URL;
  try {
    u = new URL(raw.replace(/&amp;/g, '&'), `https://${host}/wiki/`);
  } catch {
    return raw;
  }
  const db = dbOf(u.host);
  if (!db) return u.href;
  let title: string | null = null;
  if (u.pathname.startsWith('/wiki/')) title = decodeTitle(u.pathname.slice(6));
  else if (u.pathname === '/w/index.php') title = u.searchParams.get('title');
  if (title === null) return u.href;
  title = title.replace(/_/g, ' ');
  const action = u.searchParams.get('action') || '';
  if (action === 'edit' || action === 'submit' || u.searchParams.get('veaction')) return wikiEditHref(db, title, u.searchParams.get('section'));
  if (action === 'history') return readerHref(u.host, title, { action: 'history' }, u.hash);
  if (action && action !== 'view') return u.href;
  const keep: Record<string, string> = {};
  for (const k of ['oldid', 'diff', 'search']) {
    const v = u.searchParams.get(k);
    if (v) keep[k] = v;
  }
  const extra = [...u.searchParams.keys()].filter((k) => !['title', 'action', 'oldid', 'diff', 'search', 'redlink'].includes(k));
  if (extra.length) return u.href;
  return readerHref(u.host, title, keep, u.hash);
}

export function readerRewrite(html: string, host: string, dbOf: (host: string) => string | undefined): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/\son[a-z]+="[^"]*"/gi, '')
    .replace(/(\s(?:href|src|srcset|poster|action))="([^"]*)"/gi, (_m, name: string, value: string) => {
      const a = name.trim().toLowerCase();
      if (a === 'href' || a === 'action') return `${name}="${attr(readerLink(value, host, dbOf))}"`;
      const fixed = value.replace(/&amp;/g, '&').replace(/(^|[\s,])\/\/(?=[a-z0-9])/gi, '$1https://').replace(/(^|[\s,])\/(?=[a-z])/gi, `$1https://${host}/`);
      return `${name}="${attr(fixed)}"`;
    });
}

function dirOf(html: string, fallback: 'ltr' | 'rtl' = 'ltr'): 'ltr' | 'rtl' {
  const m = html.match(/class="[^"]*\bmw-content-(ltr|rtl)\b/);
  return m ? (m[1] as 'ltr' | 'rtl') : fallback;
}

async function mainPage(site: SiteInfo): Promise<string> {
  const d = await call(site.api, { action: 'query', meta: 'siteinfo', siprop: 'general' });
  return String(d.query?.general?.mainpage || 'Main Page');
}

export async function readerPage(site: SiteInfo, host: string, title: string, opts: { oldid?: number; dbOf: (host: string) => string | undefined }): Promise<ReaderPage> {
  let want = title.replace(/_/g, ' ').trim();
  const main = !want && !opts.oldid ? await mainPage(site) : '';
  if (main) want = main;
  const params: Record<string, string | number | boolean> = {
    action: 'parse', prop: 'text|langlinks|categories|displaytitle|revid|modulestyles|properties', useskin: READER_SKIN, disablelimitreport: true, redirects: true,
  };
  if (opts.oldid) params.oldid = opts.oldid;
  else params.page = want;
  const p: any = (await call(site.api, params)).parse;
  const html = readerRewrite(String(p.text || ''), host, opts.dbOf);
  const props: Record<string, string> = {};
  for (const x of Array.isArray(p.properties) ? p.properties : []) props[x.name] = x.value;
  if (p.properties && !Array.isArray(p.properties)) Object.assign(props, p.properties);
  const catNs = nsName(site, 14) || 'Category';
  const langlinks: ReaderLangLink[] = (p.langlinks || []).map((l: any) => {
    let h = '';
    try { h = new URL(String(l.url)).host; } catch { h = ''; }
    return { lang: l.lang, name: l.langname || l.lang, autonym: l.autonym || l.langname || l.lang, title: l.title, host: h, href: h ? readerHref(h, l.title) : String(l.url || '') };
  });
  const categories: ReaderCategory[] = (p.categories || []).map((c: any) => {
    const name = String(c.category).replace(/_/g, ' ');
    const full = `${catNs}:${name}`;
    return { title: full, name, hidden: c.hidden !== undefined && c.hidden !== false, href: readerHref(host, full) };
  });
  const t = String(p.title || want);
  return {
    host,
    dbname: site.dbname,
    title: t,
    displaytitle: String(p.displaytitle || t),
    ns: splitTitle(site, t).ns,
    revid: Number(p.revid) || 0,
    oldid: opts.oldid || null,
    redirectedFrom: p.redirects?.[0]?.from || null,
    mainpage: !!main || (!!want && want === main),
    html,
    styles: readerStylesUrl(host, site.lang, [...CONTENT_MODULES, ...(p.modulestyles || [])]),
    lang: site.lang,
    dir: dirOf(html),
    langlinks,
    categories,
    item: props.wikibase_item || null,
  };
}

export async function readerHistory(site: SiteInfo, title: string, cont?: string, limit = 50): Promise<{ title: string; revs: ReaderRev[]; cont: string | null }> {
  const d = await call(site.api, {
    action: 'query', prop: 'revisions', titles: title, rvprop: 'ids|timestamp|user|comment|size|flags', rvlimit: Math.min(limit, 500) + 1, rvcontinue: cont || undefined,
  });
  const page = d.query?.pages?.[0];
  if (!page || page.missing) throw new WikiError('missingtitle', `${title} does not exist.`);
  const raw: any[] = page.revisions || [];
  const more = raw.length > limit;
  const list = more ? raw.slice(0, limit) : raw;
  const revs = list.map((r, i) => {
    const older = raw[i + 1];
    const size = Number(r.size) || 0;
    return {
      revid: r.revid, parentid: r.parentid || 0, user: r.userhidden ? '' : r.user || '', timestamp: r.timestamp, comment: r.commenthidden ? '' : r.comment || '', size,
      delta: older ? size - (Number(older.size) || 0) : r.parentid ? null : size, minor: !!r.minor,
    };
  });
  const next = more ? `${raw[limit].timestamp.replace(/\D/g, '').slice(0, 14)}|${raw[limit].revid}` : null;
  return { title: page.title, revs, cont: next };
}

const side = (c: any, p: string): ReaderSide | null => (c[`${p}revid`]
  ? { revid: c[`${p}revid`], user: c[`${p}user`] || '', timestamp: c[`${p}timestamp`] || '', comment: c[`${p}comment`] || '', size: Number(c[`${p}size`]) || 0 }
  : null);

export async function readerDiff(site: SiteInfo, host: string, to: number, from?: number): Promise<ReaderDiff> {
  let fromRev = from;
  if (!fromRev) {
    const d = await call(site.api, { action: 'query', prop: 'revisions', revids: to, rvprop: 'ids' });
    const r = d.query?.pages?.[0]?.revisions?.[0];
    if (!r) throw new WikiError('nosuchrevid', `Revision ${to} was not found.`);
    fromRev = r.parentid || 0;
  }
  const c = fromRev
    ? (await call(site.api, { action: 'compare', fromrev: fromRev, torev: to, prop: 'diff|ids|title|user|comment|timestamp|size' })).compare
    : null;
  const toSide = c ? side(c, 'to') : null;
  let title = c?.totitle || '';
  let last = toSide;
  if (!last) {
    const d = await call(site.api, { action: 'query', prop: 'revisions', revids: to, rvprop: 'ids|timestamp|user|comment|size' });
    const pg = d.query?.pages?.[0];
    const r = pg?.revisions?.[0];
    if (!r) throw new WikiError('nosuchrevid', `Revision ${to} was not found.`);
    title = pg.title;
    last = { revid: r.revid, user: r.user || '', timestamp: r.timestamp, comment: r.comment || '', size: Number(r.size) || 0 };
  }
  return {
    host,
    dbname: site.dbname,
    title,
    from: c ? side(c, 'from') : null,
    to: last,
    html: String(c?.body || ''),
    styles: readerStylesUrl(host, site.lang, ['mediawiki.diff.styles', 'mediawiki.interface.helpers.styles']),
  };
}

export async function readerSearch(site: SiteInfo, host: string, q: string, limit = 20): Promise<ReaderHit[]> {
  const d = await call(site.api, { action: 'query', list: 'search', srsearch: q, srlimit: limit, srprop: 'snippet' });
  return (d.query?.search || []).map((s: any) => ({ title: s.title, snippet: String(s.snippet || ''), href: readerHref(host, s.title) }));
}

export async function readerSuggest(site: SiteInfo, q: string, limit = 8): Promise<string[]> {
  if (!q.trim()) return [];
  const d = await call(site.api, { action: 'opensearch', search: q, limit, namespace: 0, redirects: 'resolve' });
  return Array.isArray(d) && Array.isArray(d[1]) ? d[1] : [];
}
