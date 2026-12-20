import { authedCall, csrfToken, type Token } from './auth';
import { call, chunks, WikiError } from './http';
import { config } from './config';
import { splitTitle, wikis, type SiteInfo } from './sites';

export interface LangLink { lang: string; title: string; site: string | null }

export interface Candidate {
  qid: string;
  label: string;
  description: string;
  via: ('langlinks' | 'search')[];
  langlinks: number;
  linkedTitle: string | null;
}

export interface PageLinkStatus {
  title: string;
  input: string;
  exists: boolean;
  redirect: boolean;
  disambig: boolean;
  qid: string | null;
  label: string;
  description: string;
  langlinks: LangLink[];
  candidates: Candidate[];
}

export interface Removable { prefix: string; title: string; site: string | null; itemTitle: string | null; covered: boolean; differs: boolean }

export interface StripPlan { title: string; revid: number; qid: string | null; oldText: string; text: string; removed: Removable[]; kept: Removable[] }

export type CheckState = 'ok' | 'missing' | 'redirect' | 'disambig' | 'notdisambig' | 'otheritem' | 'unknownwiki' | 'error';

export interface SitelinkCheck { site: string; title: string; url: string | null; state: CheckState; target?: string; pageQid?: string | null; message?: string }

export interface ItemCheck { qid: string; redirectTo: string | null; label: string; description: string; isDisambig: boolean; links: SitelinkCheck[] }

export const DISAMBIG_ITEM = 'Q4167410';
const NON_ARTICLE_SITES = new Set(['commonswiki', 'metawiki', 'specieswiki', 'wikidatawiki', 'mediawikiwiki', 'sourceswiki', 'incubatorwiki', 'outreachwiki', 'wikimaniawiki', 'foundationwiki']);

const norm = (t: string) => {
  const s = t.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

let hostMap: { at: number; map: Map<string, string> } | null = null;

async function dbnameByHost(): Promise<Map<string, string>> {
  if (hostMap && Date.now() - hostMap.at < 3600_000) return hostMap.map;
  const map = new Map<string, string>();
  for (const w of (await wikis()).values()) {
    try { map.set(new URL(w.url.startsWith('//') ? 'https:' + w.url : w.url).host, w.dbname); } catch {}
  }
  hostMap = { at: Date.now(), map };
  return map;
}

export async function languageSites(site: SiteInfo): Promise<Map<string, string>> {
  const hosts = await dbnameByHost();
  const out = new Map<string, string>();
  for (const iw of site.interwiki) {
    if (!iw.language) continue;
    try {
      const host = new URL(iw.url.replace('$1', 'X').replace(/^\/\//, 'https://')).host;
      const db = hosts.get(host);
      if (db) out.set(iw.prefix.toLowerCase(), db);
    } catch {}
  }
  return out;
}

function pick(obj: any, lang: string): string {
  return obj?.[lang]?.value || obj?.en?.value || (obj && Object.values<any>(obj)[0]?.value) || '';
}

async function itemInfo(qids: string[], lang: string, dbname: string): Promise<Map<string, { label: string; description: string; linked: string | null }>> {
  const out = new Map<string, { label: string; description: string; linked: string | null }>();
  for (const part of chunks([...new Set(qids)])) {
    const d = await call(config.wikidataApi, { action: 'wbgetentities', ids: part.join('|'), props: 'labels|descriptions|sitelinks', languages: [...new Set([lang, 'en'])].join('|'), sitefilter: dbname });
    for (const [id, e] of Object.entries<any>(d.entities || {})) {
      if (e.missing !== undefined) continue;
      out.set(id, { label: pick(e.labels, lang), description: pick(e.descriptions, lang), linked: e.sitelinks?.[dbname]?.title ?? null });
    }
  }
  return out;
}

async function itemsBySitelink(site: string, titles: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const part of chunks([...new Set(titles)])) {
    const d = await call(config.wikidataApi, { action: 'wbgetentities', sites: site, titles: part.join('|'), props: 'sitelinks', sitefilter: site });
    for (const [id, e] of Object.entries<any>(d.entities || {})) {
      const t = e?.sitelinks?.[site]?.title;
      if (t && /^Q\d+$/.test(id)) out.set(norm(t), id);
    }
  }
  return out;
}

async function searchItems(text: string, lang: string, limit = 5): Promise<string[]> {
  if (!text.trim()) return [];
  const d = await call(config.wikidataApi, { action: 'wbsearchentities', search: text, language: lang, uselang: lang, type: 'item', limit });
  return (d.search || []).map((s: any) => s.id).filter((id: string) => /^Q\d+$/.test(id));
}

export async function pageStatus(site: SiteInfo, titles: string[], opts: { search?: boolean } = {}): Promise<PageLinkStatus[]> {
  const pages = new Map<string, PageLinkStatus>();
  const inputs: { input: string; title: string }[] = [];
  for (const part of chunks([...new Set(titles)])) {
    let cont: Record<string, string> = {};
    for (let round = 0; round < 50; round++) {
      const d = await call(site.api, { action: 'query', titles: part.join('|'), prop: 'info|pageprops|langlinks', ppprop: 'wikibase_item|disambiguation', lllimit: 'max', ...cont });
      const q = d.query || {};
      if (round === 0) {
        const nmap = new Map<string, string>((q.normalized || []).map((n: any) => [n.from, n.to]));
        for (const t of part) inputs.push({ input: t, title: nmap.get(t) || t });
      }
      for (const p of q.pages || []) {
        let s = pages.get(p.title);
        if (!s) {
          s = { title: p.title, input: p.title, exists: !p.missing && !p.invalid, redirect: !!p.redirect, disambig: p.pageprops?.disambiguation !== undefined, qid: p.pageprops?.wikibase_item || null, label: '', description: '', langlinks: [], candidates: [] };
          pages.set(p.title, s);
        }
        for (const ll of p.langlinks || []) if (!s.langlinks.some((x) => x.lang === ll.lang)) s.langlinks.push({ lang: ll.lang, title: ll.title, site: null });
      }
      if (!d.continue) break;
      cont = d.continue;
    }
  }
  const langSites = await languageSites(site);
  for (const s of pages.values()) for (const ll of s.langlinks) ll.site = langSites.get(ll.lang.toLowerCase()) || null;

  const bySite = new Map<string, string[]>();
  for (const s of pages.values()) {
    if (s.qid || !s.exists) continue;
    for (const ll of s.langlinks) if (ll.site) (bySite.get(ll.site) || bySite.set(ll.site, []).get(ll.site)!).push(ll.title);
  }
  const found = new Map<string, Map<string, string>>();
  for (const [db, list] of bySite) {
    try { found.set(db, await itemsBySitelink(db, list)); } catch {}
  }

  const cands = new Map<string, Map<string, Candidate>>();
  const add = (title: string, qid: string, via: 'langlinks' | 'search') => {
    const m = cands.get(title) || cands.set(title, new Map()).get(title)!;
    const c = m.get(qid) || { qid, label: '', description: '', via: [], langlinks: 0, linkedTitle: null };
    if (!c.via.includes(via)) c.via.push(via);
    if (via === 'langlinks') c.langlinks++;
    m.set(qid, c);
  };
  for (const s of pages.values()) {
    if (s.qid || !s.exists) continue;
    for (const ll of s.langlinks) {
      const qid = ll.site ? found.get(ll.site)?.get(norm(ll.title)) : undefined;
      if (qid) add(s.title, qid, 'langlinks');
    }
    if (opts.search !== false && !s.redirect) {
      try { for (const qid of await searchItems(splitTitle(site, s.title).rest, site.lang)) add(s.title, qid, 'search'); } catch {}
    }
  }

  const allIds = [...[...pages.values()].map((s) => s.qid).filter((x): x is string => !!x), ...[...cands.values()].flatMap((m) => [...m.keys()])];
  const info = allIds.length ? await itemInfo(allIds, site.lang, site.dbname) : new Map();
  for (const s of pages.values()) {
    if (s.qid) {
      const i = info.get(s.qid);
      if (i) { s.label = i.label; s.description = i.description; }
    }
    const m = cands.get(s.title);
    if (m) {
      s.candidates = [...m.values()].map((c) => {
        const i = info.get(c.qid);
        return { ...c, label: i?.label || '', description: i?.description || '', linkedTitle: i?.linked ?? null };
      }).sort((x, y) => y.langlinks - x.langlinks || (x.via.includes('langlinks') ? -1 : 0) - (y.via.includes('langlinks') ? -1 : 0));
    }
  }

  const out: PageLinkStatus[] = [];
  const seen = new Set<string>();
  for (const { input, title } of inputs) {
    const s = pages.get(title);
    if (!s || seen.has(title)) continue;
    seen.add(title);
    out.push({ ...s, input });
  }
  return out;
}

async function wd(token: Token, params: Record<string, string | undefined>): Promise<any> {
  const csrf = await csrfToken(config.wikidataApi, token);
  return authedCall(config.wikidataApi, { ...params, assert: 'user', token: csrf }, token, true);
}

export async function currentItem(site: SiteInfo, title: string): Promise<{ title: string; qid: string | null; exists: boolean }> {
  const d = await call(site.api, { action: 'query', titles: title, prop: 'pageprops', ppprop: 'wikibase_item' });
  const p = d.query?.pages?.[0];
  return { title: p?.title || title, qid: p?.pageprops?.wikibase_item || null, exists: !!p && !p.missing && !p.invalid };
}

export async function connectPage(token: Token, site: SiteInfo, title: string, qid: string, summary?: string): Promise<{ revid: number | null; labelAdded: boolean }> {
  const d = await wd(token, { action: 'wbsetsitelink', id: qid, linksite: site.dbname, linktitle: title, summary });
  let revid: number | null = d.entity?.lastrevid ?? null;
  let labelAdded = false;
  try {
    const e = await call(config.wikidataApi, { action: 'wbgetentities', ids: qid, props: 'labels', languages: site.lang });
    if (!e.entities?.[qid]?.labels?.[site.lang]) {
      const r = await wd(token, { action: 'wbsetlabel', id: qid, language: site.lang, value: splitTitle(site, title).rest, summary });
      revid = r.entity?.lastrevid ?? revid;
      labelAdded = true;
    }
  } catch {}
  return { revid, labelAdded };
}

export async function moveSitelink(token: Token, site: SiteInfo, title: string, from: string, to: string, summary?: string): Promise<{ removedRevid: number | null; revid: number | null }> {
  if (from === to) throw new WikiError('badinput', 'The two items are the same.');
  const now = await itemInfo([from], site.lang, site.dbname);
  const linked = now.get(from)?.linked;
  if (!linked || norm(linked) !== norm(title)) throw new WikiError('notlinked', `${from} is not linked to ${title} on ${site.dbname}.`);
  const r1 = await wd(token, { action: 'wbsetsitelink', id: from, linksite: site.dbname, linktitle: '', summary });
  try {
    const r2 = await wd(token, { action: 'wbsetsitelink', id: to, linksite: site.dbname, linktitle: linked, summary });
    return { removedRevid: r1.entity?.lastrevid ?? null, revid: r2.entity?.lastrevid ?? null };
  } catch (err) {
    try { await wd(token, { action: 'wbsetsitelink', id: from, linksite: site.dbname, linktitle: linked, summary }); } catch {}
    throw err;
  }
}

export async function createItemForPage(token: Token, site: SiteInfo, title: string, opts: { label?: string; description?: string; summary?: string } = {}): Promise<{ qid: string; revid: number | null }> {
  const label = (opts.label || splitTitle(site, title).rest).trim();
  const data: Record<string, unknown> = {
    labels: { [site.lang]: { language: site.lang, value: label } },
    sitelinks: { [site.dbname]: { site: site.dbname, title } },
  };
  if (opts.description?.trim()) data.descriptions = { [site.lang]: { language: site.lang, value: opts.description.trim() } };
  const d = await wd(token, { action: 'wbeditentity', new: 'item', data: JSON.stringify(data), summary: opts.summary });
  const qid = d.entity?.id;
  if (!qid) throw new WikiError('wikidata', 'Wikidata did not return a new item.');
  return { qid, revid: d.entity?.lastrevid ?? null };
}

const LANGLINK_RE = /\[\[\s*([a-zA-Z][a-zA-Z0-9-]*)\s*:\s*([^\[\]|{}\n]+?)\s*\]\]/g;

export function findLanglinks(text: string, prefixes: Set<string>): { prefix: string; title: string; start: number; end: number }[] {
  const out: { prefix: string; title: string; start: number; end: number }[] = [];
  const masked = text.replace(/<!--[\s\S]*?-->|<nowiki>[\s\S]*?<\/nowiki>/gi, (m) => ' '.repeat(m.length));
  for (const m of masked.matchAll(LANGLINK_RE)) {
    const prefix = m[1].toLowerCase();
    if (!prefixes.has(prefix)) continue;
    out.push({ prefix, title: m[2], start: m.index!, end: m.index! + m[0].length });
  }
  return out;
}

export function stripLanglinks(text: string, langSites: Map<string, string>, itemLinks: Record<string, string>, loose = false): { text: string; removed: Removable[]; kept: Removable[] } {
  const found = findLanglinks(text, new Set(langSites.keys()));
  const removed: Removable[] = [];
  const kept: Removable[] = [];
  let out = '';
  let pos = 0;
  for (const f of found) {
    const site = langSites.get(f.prefix) || null;
    const itemTitle = site ? itemLinks[site] ?? null : null;
    const covered = itemTitle !== null;
    const differs = covered && norm(itemTitle!) !== norm(f.title);
    const r: Removable = { prefix: f.prefix, title: f.title, site, itemTitle, covered, differs };
    if (!covered || (differs && !loose)) { kept.push(r); continue; }
    removed.push(r);
    let start = f.start;
    let end = f.end;
    const lineStart = text.lastIndexOf('\n', start - 1) + 1;
    const nl = text.indexOf('\n', end);
    const lineEnd = nl === -1 ? text.length : nl;
    if (!text.slice(lineStart, start).trim() && !text.slice(end, lineEnd).trim()) {
      start = lineStart;
      end = nl === -1 ? lineEnd : nl + 1;
    }
    out += text.slice(pos, start);
    pos = end;
  }
  out += text.slice(pos);
  out = text.endsWith('\n') ? out.replace(/\s+$/, '') + '\n' : out.replace(/\s+$/, '');
  return { text: removed.length ? out : text, removed, kept };
}

export async function planStrip(site: SiteInfo, title: string, loose = false): Promise<StripPlan> {
  const d = await call(site.api, { action: 'query', titles: title, prop: 'revisions|pageprops', rvprop: 'content|ids', rvslots: 'main', ppprop: 'wikibase_item' });
  const p = d.query?.pages?.[0];
  if (!p || p.missing || p.invalid) throw new WikiError('missingtitle', `${title} was not found on ${site.dbname}.`);
  const rev = p.revisions?.[0];
  if (!rev) throw new WikiError('norevision', `No revision for ${title}`);
  const oldText: string = rev.slots.main.content;
  const qid: string | null = p.pageprops?.wikibase_item || null;
  const langSites = await languageSites(site);
  let itemLinks: Record<string, string> = {};
  if (qid) {
    const e = await call(config.wikidataApi, { action: 'wbgetentities', ids: qid, props: 'sitelinks' });
    for (const [s, v] of Object.entries<any>(e.entities?.[qid]?.sitelinks || {})) itemLinks[s] = v.title;
  }
  const r = stripLanglinks(oldText, langSites, itemLinks, loose);
  return { title: p.title, revid: rev.revid, qid, oldText, text: r.text, removed: r.removed, kept: r.kept };
}

async function mapLimit<T, R>(list: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(list.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (i < list.length) {
      const k = i++;
      out[k] = await fn(list[k]);
    }
  }));
  return out;
}

export async function checkItem(qid: string, lang: string): Promise<ItemCheck> {
  const d = await call(config.wikidataApi, { action: 'wbgetentities', ids: qid, props: 'labels|descriptions|sitelinks|claims', languages: [...new Set([lang, 'en'])].join('|') });
  const e = d.entities?.[qid] || Object.values<any>(d.entities || {})[0];
  if (!e || e.missing !== undefined) throw new WikiError('noitem', `${qid} does not exist.`);
  const isDisambig = (e.claims?.P31 || []).some((c: any) => c?.mainsnak?.datavalue?.value?.id === DISAMBIG_ITEM);
  const all = await wikis();
  const entries = Object.entries<any>(e.sitelinks || {}).map(([s, v]) => ({ site: s, title: String(v.title) }));
  const links = await mapLimit(entries, 24, async ({ site, title }): Promise<SitelinkCheck> => {
    const w = all.get(site);
    if (!w) return { site, title, url: null, state: 'unknownwiki' };
    const base = w.url.startsWith('//') ? 'https:' + w.url : w.url;
    const url = `${base}/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
    try {
      const r = await call(`${base}/w/api.php`, { action: 'query', titles: title, prop: 'info|pageprops', ppprop: 'wikibase_item|disambiguation', redirects: true });
      const q = r.query || {};
      const p = q.pages?.[0];
      if (!p || p.missing || p.invalid) return { site, title, url, state: 'missing' };
      if (q.redirects?.length) return { site, title, url, state: 'redirect', target: p.title, pageQid: p.pageprops?.wikibase_item || null };
      const pageQid = p.pageprops?.wikibase_item || null;
      if (pageQid && pageQid !== e.id) return { site, title, url, state: 'otheritem', pageQid };
      const pageDis = p.pageprops?.disambiguation !== undefined;
      if (pageDis && !isDisambig) return { site, title, url, state: 'disambig', pageQid };
      if (!pageDis && isDisambig && p.ns === 0 && /wiki$/.test(site) && !NON_ARTICLE_SITES.has(site)) return { site, title, url, state: 'notdisambig', pageQid };
      return { site, title, url, state: 'ok', pageQid };
    } catch (err) {
      return { site, title, url, state: 'error', message: (err as Error).message };
    }
  });
  links.sort((a, b) => (a.state === 'ok' ? 1 : 0) - (b.state === 'ok' ? 1 : 0) || a.site.localeCompare(b.site));
  return { qid: e.id || qid, redirectTo: e.redirects?.to || null, label: pick(e.labels, lang), description: pick(e.descriptions, lang), isDisambig, links };
}
