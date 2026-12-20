import { call, chunks } from './http';
import { config } from './config';
import { TtlCache, onPageChanged, pmap } from './cache';
import type { SiteInfo } from './sites';

export interface Existence { title: string; exists: boolean; redirect: boolean }
export interface Resolution { qid: string; sourceTitle: string; viaRedirect: boolean; target: string | null }

const PARALLEL = 4;
const exists = new TtlCache<Existence>();
const items = new TtlCache<{ final: string; qid: string | null; viaRedirect: boolean }>();
const links = new TtlCache<string | null>();

onPageChanged((api, title) => {
  exists.dropPrefix(`${api}|${title}`);
  items.dropPrefix(`${api}|${title}`);
  if (/^Q\d+$/.test(title)) links.dropPrefix(`${title}|`);
});

function followMaps(q: any) {
  const norm = new Map<string, string>();
  const redir = new Map<string, string>();
  for (const n of q.normalized || []) norm.set(n.from, n.to);
  for (const r of q.redirects || []) redir.set(r.from, r.to);
  return (orig: string) => {
    const n = norm.get(orig) || orig;
    let t = n;
    for (let i = 0; i < 5 && redir.has(t); i++) t = redir.get(t)!;
    return { normalized: n, final: t };
  };
}

export async function existence(site: SiteInfo, titles: string[]): Promise<Map<string, Existence>> {
  const out = new Map<string, Existence>();
  const todo: string[] = [];
  for (const t of new Set(titles)) {
    const hit = exists.get(`${site.api}|${t}`);
    if (hit) out.set(t, hit);
    else todo.push(t);
  }
  await pmap(chunks(todo), PARALLEL, async (part) => {
    const data = await call(site.api, { action: 'query', titles: part.join('|'), prop: 'info' });
    const q = data.query || {};
    const norm = new Map<string, string>();
    for (const n of q.normalized || []) norm.set(n.from, n.to);
    const pages = new Map<string, any>();
    for (const p of q.pages || []) pages.set(p.title, p);
    for (const t of part) {
      const title = norm.get(t) || t;
      const p = pages.get(title);
      const e = { title, exists: !!p && !p.missing && !p.invalid, redirect: !!p?.redirect };
      exists.set(`${site.api}|${t}`, e);
      out.set(t, e);
    }
  });
  return out;
}

export async function sitelinks(qids: string[], dbname: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const todo: string[] = [];
  for (const q of new Set(qids)) {
    const hit = links.get(`${q}|${dbname}`);
    if (hit === undefined) todo.push(q);
    else if (hit) out.set(q, hit);
  }
  await pmap(chunks(todo), PARALLEL, async (part) => {
    const data = await call(config.wikidataApi, { action: 'wbgetentities', ids: part.join('|'), props: 'sitelinks', sitefilter: dbname });
    for (const q of part) {
      const link: string | undefined = data.entities?.[q]?.sitelinks?.[dbname]?.title;
      links.set(`${q}|${dbname}`, link || null);
      if (link) out.set(q, link);
    }
  });
  return out;
}

export async function resolve(source: SiteInfo, target: SiteInfo, titles: string[]): Promise<Map<string, Resolution>> {
  const out = new Map<string, Resolution>();
  const found: { orig: string; final: string; qid: string; viaRedirect: boolean }[] = [];
  const todo: string[] = [];
  for (const t of new Set(titles)) {
    const hit = items.get(`${source.api}|${t}`);
    if (!hit) todo.push(t);
    else if (hit.qid) found.push({ orig: t, final: hit.final, qid: hit.qid, viaRedirect: hit.viaRedirect });
  }
  await pmap(chunks(todo), PARALLEL, async (part) => {
    const data = await call(source.api, { action: 'query', titles: part.join('|'), redirects: true, prop: 'pageprops', ppprop: 'wikibase_item' });
    const q = data.query || {};
    const follow = followMaps(q);
    const qidOf = new Map<string, string>();
    for (const p of q.pages || []) if (p.pageprops?.wikibase_item) qidOf.set(p.title, p.pageprops.wikibase_item);
    for (const orig of part) {
      const { normalized, final } = follow(orig);
      const qid = qidOf.get(final) || null;
      const viaRedirect = final !== normalized;
      items.set(`${source.api}|${orig}`, { final, qid, viaRedirect });
      if (qid) found.push({ orig, final, qid, viaRedirect });
    }
  });
  const map = await sitelinks(found.map((f) => f.qid), target.dbname);
  for (const f of found) out.set(f.orig, { qid: f.qid, sourceTitle: f.final, viaRedirect: f.viaRedirect, target: map.get(f.qid) || null });
  return out;
}

export async function itemFor(site: SiteInfo, title: string): Promise<string | null> {
  const data = await call(site.api, { action: 'query', titles: title, redirects: true, prop: 'pageprops', ppprop: 'wikibase_item' });
  return data.query?.pages?.[0]?.pageprops?.wikibase_item || null;
}

export function clearResolveCache(): void {
  exists.clear();
  items.clear();
  links.clear();
}
