import { call, chunks, WikiError } from './http';
import { config } from './config';
import { fetchList } from './lists';
import { languageSites } from './sitelinks';
import { pmap, TtlCache } from './cache';
import { NS, type SiteInfo } from './sites';

export const WDQS_URL = 'https://query.wikidata.org/sparql';
export const MISSING_MAX = 2000;

export interface MissingRow {
  title: string;
  qid: string | null;
  sitelinks: number | null;
  views: number | null;
  label: string;
  labelLang: string;
  description: string;
  descriptionLang: string;
}

export type MissingSort = 'sitelinks' | 'views' | 'title';

export type MissingSource =
  | { from: 'category'; category: string; depth: number }
  | { from: 'list'; titles: string[] }
  | { from: 'sparql'; query: string }
  | { from: 'class'; cls?: string; prop?: string; value?: string; subclasses?: boolean };

export interface MissingResult { rows: MissingRow[]; checked: number; truncated: boolean }

export interface ItemSuggestion {
  qid: string;
  label: string;
  description: string;
  linked: string | null;
  via: ('langlinks' | 'search' | 'search-en')[];
  matches: number;
}

export interface UnconnectedRow { title: string; exists: boolean; qid: string | null; disambig: boolean; langlinks: number; suggestions: ItemSuggestion[] }

const QID = /^Q[1-9]\d*$/;
const PID = /^P[1-9]\d*$/;
const searchCache = new TtlCache<string[]>(10 * 60_000);

const norm = (t: string) => {
  const s = t.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

function pickText(obj: any, langs: string[]): [string, string] {
  for (const l of langs) if (obj?.[l]?.value) return [obj[l].value, l];
  return ['', ''];
}

const siteUrl = (s: SiteInfo) => `${s.server.startsWith('//') ? 'https:' + s.server : s.server.replace(/^http:/, 'https:')}/`;

export function buildMissingQuery(o: { cls?: string; prop?: string; value?: string; subclasses?: boolean }, source: SiteInfo, target: SiteInfo, limit = 500): string {
  const cls = (o.cls || '').trim().toUpperCase();
  const prop = (o.prop || '').trim().toUpperCase();
  const value = (o.value || '').trim().toUpperCase();
  if (cls && !QID.test(cls)) throw new WikiError('badparams', 'The class must be a Q-id.');
  if (prop && !PID.test(prop)) throw new WikiError('badparams', 'The property must be a P-id.');
  if (value && !QID.test(value)) throw new WikiError('badparams', 'The value must be a Q-id.');
  if (!cls && !(prop && value)) throw new WikiError('badparams', 'Give a class, or a property with a value.');
  if (!!prop !== !!value) throw new WikiError('badparams', 'Give both the property and its value.');
  const lines = [
    cls ? `?item wdt:P31${o.subclasses ? '/wdt:P279*' : ''} wd:${cls} .` : '',
    prop ? `?item wdt:${prop} wd:${value} .` : '',
    `?src schema:about ?item ; schema:isPartOf <${siteUrl(source)}> .`,
    `FILTER NOT EXISTS { ?tgt schema:about ?item ; schema:isPartOf <${siteUrl(target)}> . }`,
    '?item wikibase:sitelinks ?links .',
  ].filter(Boolean);
  return `SELECT DISTINCT ?item ?links WHERE {\n  ${lines.join('\n  ')}\n}\nORDER BY DESC(?links)\nLIMIT ${Math.max(1, Math.min(MISSING_MAX, limit))}`;
}

export function qidsFromBindings(bindings: any[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const b of bindings || []) {
    const cells = b.item ? [b.item, ...Object.values<any>(b)] : Object.values<any>(b);
    for (const c of cells) {
      const m = c?.type === 'uri' ? /\/entity\/(Q[1-9]\d*)$/.exec(c.value) : null;
      if (m) { if (!seen.has(m[1])) { seen.add(m[1]); out.push(m[1]); } break; }
    }
  }
  return out;
}

export async function queryWdqs(query: string): Promise<any[]> {
  const q = query.trim();
  if (!q) throw new WikiError('badparams', 'Give a query.');
  if (q.length > 20000) throw new WikiError('badparams', 'The query is too long.');
  let res: Response;
  try {
    res = await fetch(WDQS_URL, {
      method: 'POST',
      headers: { 'User-Agent': config.userAgent, 'Api-User-Agent': config.userAgent, Accept: 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ query: q }),
      signal: AbortSignal.timeout(65_000),
    });
  } catch (e) {
    throw new WikiError('sparql', `Wikidata Query Service: ${(e as Error).message}`);
  }
  if (res.status === 400) throw new WikiError('sparqlsyntax', 'The query has an error.');
  if (res.status === 429) throw new WikiError('sparqlbusy', 'The Wikidata Query Service is busy. Try again in a minute.');
  if (!res.ok) throw new WikiError('sparqltimeout', 'The Wikidata query failed or timed out. Narrow it.');
  const d = (await res.json().catch(() => null)) as any;
  if (!d) throw new WikiError('sparql', 'The Wikidata Query Service sent no data.');
  return d.results?.bindings || [];
}

async function entities(ids: string[], props: string, langs: string[]): Promise<Map<string, any>> {
  const out = new Map<string, any>();
  await pmap(chunks([...new Set(ids)], 50), 4, async (part) => {
    const d = await call(config.wikidataApi, { action: 'wbgetentities', ids: part.join('|'), props, languages: langs.join('|') });
    for (const [id, e] of Object.entries<any>(d.entities || {})) if (e && e.missing === undefined) out.set(id, e);
  });
  return out;
}

function rowOf(e: any, title: string, langs: string[]): MissingRow {
  const [label, labelLang] = pickText(e?.labels, langs);
  const [description, descriptionLang] = pickText(e?.descriptions, langs);
  return { title, qid: e?.id || null, sitelinks: e ? Object.keys(e.sitelinks || {}).length : 0, views: null, label, labelLang, description, descriptionLang };
}

const langsOf = (source: SiteInfo, target: SiteInfo) => [...new Set([target.lang, source.lang, 'en'])];

export async function missingFromItems(source: SiteInfo, target: SiteInfo, qids: string[]): Promise<MissingRow[]> {
  const langs = langsOf(source, target);
  const ents = await entities(qids, 'sitelinks|labels|descriptions', langs);
  const out: MissingRow[] = [];
  for (const id of qids) {
    const e = ents.get(id);
    const t = e?.sitelinks?.[source.dbname]?.title;
    if (!e || !t || e.sitelinks?.[target.dbname]) continue;
    out.push(rowOf(e, t, langs));
  }
  return out;
}

export async function missingFromTitles(source: SiteInfo, target: SiteInfo, titles: string[]): Promise<MissingRow[]> {
  const pages: { title: string; qid: string | null }[] = [];
  const seen = new Set<string>();
  const parts = await pmap(chunks([...new Set(titles.map(norm).filter(Boolean))], 50), 4, async (part) => {
    const d = await call(source.api, { action: 'query', titles: part.join('|'), prop: 'pageprops', ppprop: 'wikibase_item|disambiguation', redirects: true });
    return (d.query?.pages || []) as any[];
  });
  for (const list of parts) {
    for (const p of list) {
      if (p.missing !== undefined || p.invalid !== undefined || p.pageprops?.disambiguation !== undefined || seen.has(p.title)) continue;
      seen.add(p.title);
      pages.push({ title: p.title, qid: p.pageprops?.wikibase_item || null });
    }
  }
  const langs = langsOf(source, target);
  const ents = await entities(pages.map((p) => p.qid).filter((q): q is string => !!q), 'sitelinks|labels|descriptions', langs);
  const out: MissingRow[] = [];
  for (const p of pages) {
    const e = p.qid ? ents.get(p.qid) : null;
    if (e?.sitelinks?.[target.dbname]) continue;
    out.push(rowOf(e, p.title, langs));
  }
  return out;
}

export async function addPageviews(source: SiteInfo, rows: MissingRow[], days: number): Promise<void> {
  const d = Math.max(1, Math.min(60, Math.round(days)));
  const total = new Map<string, number>();
  await pmap(chunks(rows.map((r) => r.title), 50), 3, async (part) => {
    let cont: Record<string, string> = {};
    for (let guard = 0; guard < 20; guard++) {
      const r = await call(source.api, { action: 'query', prop: 'pageviews', pvipdays: d, pvipmetric: 'pageviews', titles: part.join('|'), ...cont });
      for (const p of r.query?.pages || []) {
        if (!p.pageviews) continue;
        const n = Object.values<number | null>(p.pageviews).reduce<number>((a, v) => a + (v || 0), 0);
        total.set(p.title, (total.get(p.title) || 0) + n);
      }
      if (!r.continue) break;
      cont = r.continue;
    }
  });
  for (const r of rows) r.views = total.get(r.title) ?? (total.size ? 0 : null);
}

export function sortMissing(rows: MissingRow[], by: MissingSort): MissingRow[] {
  const key = (r: MissingRow) => (by === 'views' ? r.views ?? -1 : r.sitelinks ?? -1);
  return [...rows].sort((a, b) => (by === 'title' ? a.title.localeCompare(b.title) : key(b) - key(a) || a.title.localeCompare(b.title)));
}

export async function findMissing(source: SiteInfo, target: SiteInfo, spec: MissingSource, opts: { limit?: number; views?: number; sort?: MissingSort } = {}): Promise<MissingResult> {
  if (source.dbname === target.dbname) throw new WikiError('badparams', 'The source and target wikis must differ.');
  const limit = Math.max(1, Math.min(MISSING_MAX, opts.limit || 500));
  let rows: MissingRow[];
  let checked: number;
  let truncated = false;
  if (spec.from === 'category') {
    const r = await fetchList(source, 'category', { title: spec.category, depth: Math.max(0, Math.min(5, spec.depth || 0)), namespaces: [NS.main] }, limit);
    checked = r.titles.length;
    truncated = r.truncated;
    rows = await missingFromTitles(source, target, r.titles);
  } else if (spec.from === 'list') {
    const list = [...new Set(spec.titles.map(norm).filter(Boolean))];
    truncated = list.length > limit;
    checked = Math.min(limit, list.length);
    rows = await missingFromTitles(source, target, list.slice(0, limit));
  } else {
    const query = spec.from === 'sparql' ? spec.query : buildMissingQuery(spec, source, target, limit);
    const qids = qidsFromBindings(await queryWdqs(query));
    truncated = qids.length > limit;
    checked = Math.min(limit, qids.length);
    rows = await missingFromItems(source, target, qids.slice(0, limit));
  }
  if (opts.views) await addPageviews(source, rows, opts.views);
  return { rows: sortMissing(rows, opts.sort || (opts.views ? 'views' : 'sitelinks')), checked, truncated };
}

export async function unconnectedTitles(target: SiteInfo, limit = 500): Promise<{ titles: string[]; cached: boolean; cachedAt: string | null }> {
  const titles: string[] = [];
  let cont: Record<string, string> = {};
  let cached = false;
  let cachedAt: string | null = null;
  for (let guard = 0; guard < 20 && titles.length < limit; guard++) {
    const d = await call(target.api, { action: 'query', list: 'querypage', qppage: 'UnconnectedPages', qplimit: Math.min(500, limit - titles.length), ...cont });
    const qp = d.query?.querypage || {};
    cached = qp.cached === true || qp.cached === '';
    cachedAt = qp.cachedtimestamp || cachedAt;
    for (const r of qp.results || []) if (r.title && r.ns === NS.main && !titles.includes(r.title)) titles.push(r.title);
    if (!d.continue) break;
    cont = d.continue;
  }
  return { titles: titles.slice(0, limit), cached, cachedAt };
}

async function searchItems(text: string, lang: string): Promise<string[]> {
  const key = `${lang}|${text}`;
  const hit = searchCache.get(key);
  if (hit) return hit;
  const d = await call(config.wikidataApi, { action: 'wbsearchentities', search: text, language: lang, uselang: lang, type: 'item', limit: 5 });
  const ids = (d.search || []).map((s: any) => s.id).filter((id: string) => QID.test(id));
  searchCache.set(key, ids);
  return ids;
}

async function itemsBySitelink(dbname: string, titles: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const part of chunks([...new Set(titles)], 50)) {
    const d = await call(config.wikidataApi, { action: 'wbgetentities', sites: dbname, titles: part.join('|'), props: 'sitelinks', sitefilter: dbname });
    for (const [id, e] of Object.entries<any>(d.entities || {})) {
      const t = e?.sitelinks?.[dbname]?.title;
      if (t && QID.test(id)) out.set(norm(t), id);
    }
  }
  return out;
}

export async function suggestItems(target: SiteInfo, titles: string[], opts: { search?: boolean } = {}): Promise<UnconnectedRow[]> {
  const rows = new Map<string, UnconnectedRow & { links: { lang: string; title: string }[] }>();
  const inputs: string[] = [];
  for (const part of chunks([...new Set(titles.map(norm).filter(Boolean))], 50)) {
    let cont: Record<string, string> = {};
    for (let round = 0; round < 50; round++) {
      const d = await call(target.api, { action: 'query', titles: part.join('|'), prop: 'info|pageprops|langlinks', ppprop: 'wikibase_item|disambiguation', lllimit: 'max', redirects: true, ...cont });
      for (const p of d.query?.pages || []) {
        let r = rows.get(p.title);
        if (!r) {
          r = { title: p.title, exists: p.missing === undefined && p.invalid === undefined, qid: p.pageprops?.wikibase_item || null, disambig: p.pageprops?.disambiguation !== undefined, langlinks: 0, suggestions: [], links: [] };
          rows.set(p.title, r);
          inputs.push(p.title);
        }
        for (const ll of p.langlinks || []) if (!r.links.some((x) => x.lang === ll.lang)) r.links.push({ lang: ll.lang, title: ll.title });
      }
      if (!d.continue) break;
      cont = d.continue;
    }
  }
  const open = [...rows.values()].filter((r) => r.exists && !r.qid);
  for (const r of rows.values()) r.langlinks = r.links.length;

  const langSites = open.some((r) => r.links.length) ? await languageSites(target) : new Map<string, string>();
  const bySite = new Map<string, string[]>();
  for (const r of open) for (const ll of r.links) {
    const db = langSites.get(ll.lang.toLowerCase());
    if (db) (bySite.get(db) || bySite.set(db, []).get(db)!).push(ll.title);
  }
  const found = new Map<string, Map<string, string>>();
  await pmap([...bySite], 4, async ([db, list]) => {
    try { found.set(db, await itemsBySitelink(db, list)); } catch {}
  });

  const cands = new Map<string, Map<string, ItemSuggestion>>();
  const add = (title: string, qid: string, via: ItemSuggestion['via'][number]) => {
    const m = cands.get(title) || cands.set(title, new Map()).get(title)!;
    const c = m.get(qid) || { qid, label: '', description: '', linked: null, via: [], matches: 0 };
    if (!c.via.includes(via)) c.via.push(via);
    if (via === 'langlinks') c.matches++;
    m.set(qid, c);
  };
  for (const r of open) for (const ll of r.links) {
    const db = langSites.get(ll.lang.toLowerCase());
    const qid = db ? found.get(db)?.get(norm(ll.title)) : undefined;
    if (qid) add(r.title, qid, 'langlinks');
  }
  if (opts.search !== false) {
    const langs = [...new Set([target.lang, 'en'])];
    const jobs = open.filter((r) => !r.disambig).flatMap((r) => langs.map((lang) => ({ r, lang })));
    await pmap(jobs, 6, async ({ r, lang }) => {
      const text = r.title.replace(/\s*\([^)]*\)\s*$/, '').trim() || r.title;
      try { for (const qid of await searchItems(text, lang)) add(r.title, qid, lang === target.lang ? 'search' : 'search-en'); } catch {}
    });
  }

  const ids = [...cands.values()].flatMap((m) => [...m.keys()]);
  const langs = [...new Set([target.lang, 'en'])];
  const info = new Map<string, any>();
  await pmap(chunks([...new Set(ids)], 50), 4, async (part) => {
    const d = await call(config.wikidataApi, { action: 'wbgetentities', ids: part.join('|'), props: 'labels|descriptions|sitelinks', languages: langs.join('|'), sitefilter: target.dbname });
    for (const [id, e] of Object.entries<any>(d.entities || {})) if (e && e.missing === undefined) info.set(id, e);
  });
  const rank = (s: ItemSuggestion) => s.matches * 10 + (s.via.includes('search') ? 2 : 0) + (s.via.includes('search-en') ? 1 : 0) + (s.linked ? -100 : 0);
  for (const r of open) {
    const m = cands.get(r.title);
    if (!m) continue;
    r.suggestions = [...m.values()].filter((s) => info.has(s.qid)).map((s) => {
      const e = info.get(s.qid);
      return { ...s, label: pickText(e.labels, langs)[0], description: pickText(e.descriptions, langs)[0], linked: e.sitelinks?.[target.dbname]?.title ?? null };
    }).sort((a, b) => rank(b) - rank(a)).slice(0, 8);
  }
  return inputs.map((t) => { const { links: _l, ...r } = rows.get(t)!; return r; });
}

export async function itemLinkOn(qid: string, dbname: string): Promise<{ exists: boolean; linked: string | null }> {
  const d = await call(config.wikidataApi, { action: 'wbgetentities', ids: qid, props: 'sitelinks', sitefilter: dbname });
  const e = d.entities?.[qid];
  if (!e || e.missing !== undefined) return { exists: false, linked: null };
  return { exists: true, linked: e.sitelinks?.[dbname]?.title ?? null };
}
