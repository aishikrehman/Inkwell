import type { WikiRef } from '@wi/shared';
import { call, WikiError } from './http';
import { config } from './config';

export interface Namespace { id: number; name: string; canonical: string; firstLetter: boolean }

export interface SiteInfo {
  dbname: string;
  api: string;
  lang: string;
  server: string;
  articlePath: string;
  namespaces: Map<number, Namespace>;
  lookup: Map<string, number>;
  interwiki: { prefix: string; url: string; language?: boolean }[];
}

const DAY = 24 * 3600 * 1000;
let matrix: { at: number; wikis: Map<string, WikiRef> } | null = null;
let matrixLoading: Promise<Map<string, WikiRef>> | null = null;

async function loadMatrix(): Promise<Map<string, WikiRef>> {
  const data = await call(config.matrixApi, { action: 'sitematrix', smsiteprop: 'url|dbname|code|sitename', smlangprop: 'code|site|localname' });
  const wikis = new Map<string, WikiRef>();
  const add = (s: any, lang: string, langName: string) => {
    if (s.closed || s.private || s.fishbowl || s.nonglobal) return;
    wikis.set(s.dbname, { dbname: s.dbname, url: s.url, lang, name: langName ? `${langName} ${s.sitename}` : s.sitename });
  };
  for (const [key, group] of Object.entries<any>(data.sitematrix)) {
    if (key === 'count') continue;
    if (key === 'specials') for (const s of group) add(s, s.lang || s.code || 'en', '');
    else for (const s of group.site || []) add(s, group.code, group.localname || group.code);
  }
  return wikis;
}

export async function wikis(): Promise<Map<string, WikiRef>> {
  if (matrix && Date.now() - matrix.at < DAY) return matrix.wikis;
  matrixLoading ||= loadMatrix().finally(() => { matrixLoading = null; });
  const loaded = await matrixLoading;
  matrix = { at: Date.now(), wikis: loaded };
  return loaded;
}

const known = new Map<string, WikiRef>();

export function addWikis(list: WikiRef[], complete = false): void {
  if (complete) matrix = { at: Date.now(), wikis: new Map(list.map((w) => [w.dbname, w])) };
  else for (const w of list) known.set(w.dbname, w);
}

export async function wiki(dbname: string): Promise<WikiRef> {
  const db = String(dbname || '').trim();
  const w = known.get(db) || (await wikis()).get(db);
  if (!w) throw new WikiError('unknownwiki', `Unknown wiki: ${dbname}`);
  return w;
}

export const apiOf = (w: WikiRef) => `${w.url}/w/api.php`;

const infos = new Map<string, { at: number; info: Promise<SiteInfo> }>();
const key = (s: string) => s.replace(/_/g, ' ').trim().toLowerCase();

async function loadInfo(dbname: string): Promise<SiteInfo> {
  const w = await wiki(dbname);
  const api = apiOf(w);
  const data = await call(api, { action: 'query', meta: 'siteinfo', siprop: 'general|namespaces|namespacealiases|interwikimap' });
  const q = data.query;
  const namespaces = new Map<number, Namespace>();
  const lookup = new Map<string, number>();
  for (const ns of Object.values<any>(q.namespaces)) {
    namespaces.set(ns.id, { id: ns.id, name: ns.name, canonical: ns.canonical || '', firstLetter: ns.case === 'first-letter' });
    if (ns.id === 0) continue;
    lookup.set(key(ns.name), ns.id);
    if (ns.canonical) lookup.set(key(ns.canonical), ns.id);
  }
  for (const a of q.namespacealiases || []) lookup.set(key(a.alias), a.id);
  return {
    dbname,
    api,
    lang: q.general.lang,
    server: q.general.server,
    articlePath: q.general.articlepath,
    namespaces,
    lookup,
    interwiki: (q.interwikimap || []).map((i: any) => ({ prefix: i.prefix, url: i.url, language: i.language === true || i.language === '' })),
  };
}

export function siteInfo(dbname: string): Promise<SiteInfo> {
  const hit = infos.get(dbname);
  if (hit && Date.now() - hit.at < DAY) return hit.info;
  const info = loadInfo(dbname);
  infos.set(dbname, { at: Date.now(), info });
  info.catch(() => infos.delete(dbname));
  return info;
}

export function splitTitle(site: SiteInfo, title: string): { ns: number; rest: string } {
  const t = title.replace(/_/g, ' ').trim();
  const i = t.indexOf(':');
  if (i > 0) {
    const ns = site.lookup.get(key(t.slice(0, i)));
    if (ns !== undefined) return { ns, rest: t.slice(i + 1).trim() };
  }
  return { ns: 0, rest: t };
}

export function nsName(site: SiteInfo, ns: number): string {
  return site.namespaces.get(ns)?.name || '';
}

export function fullTitle(site: SiteInfo, ns: number, rest: string): string {
  const name = nsName(site, ns);
  return name ? `${name}:${rest}` : rest;
}

export function isNs(site: SiteInfo, title: string, ns: number): boolean {
  return splitTitle(site, title).ns === ns;
}

export function sourcePrefixes(target: SiteInfo, source: SiteInfo): Set<string> {
  const want = (source.server + source.articlePath).replace(/^https?:/, '');
  return new Set(target.interwiki.filter((i) => i.url.replace(/^https?:/, '') === want).map((i) => i.prefix.toLowerCase()));
}

export function interwikiPrefix(target: SiteInfo, source: SiteInfo): string | null {
  const all = [...sourcePrefixes(target, source)];
  if (!all.length) return null;
  return all.find((p) => p === source.lang) || all.sort((a, b) => a.length - b.length)[0];
}

export function sourceLink(target: SiteInfo, source: SiteInfo, title: string): string {
  const prefix = interwikiPrefix(target, source);
  if (prefix) return `[[:${prefix}:${title}]]`;
  const server = source.server.startsWith('//') ? 'https:' + source.server : source.server;
  return `[${server}${source.articlePath.replace('$1', encodeURIComponent(title.replace(/ /g, '_')))} ${title}]`;
}

export const NS = { main: 0, file: 6, template: 10, category: 14, module: 828 } as const;
