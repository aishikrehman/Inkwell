import { call, chunks, WikiError } from './http';
import { config } from './config';
import { NS, apiOf, fullTitle, splitTitle, wiki, type SiteInfo } from './sites';
import { TtlCache, pmap } from './cache';

export type StubFrom = 'category' | 'template' | 'short' | 'list';

export interface StubDefaults { category: string | null; template: string | null; asbox: string | null }

export interface StubRow { title: string; size: number; touched: string; user: string; qid: string | null }

export interface StubFind {
  from: StubFrom;
  name?: string;
  titles?: string[];
  maxBytes?: number;
  depth?: number;
  limit?: number;
}

export interface StubFindResult { rows: StubRow[]; scanned: number; truncated: boolean; categories: number }

export interface StubSection { index: string; number: string; level: number; heading: string; anchor: string; size: number | null }

export interface StubSource {
  wiki: string;
  lang: string;
  url: string;
  title: string;
  size: number;
  lead: number | null;
  sections: StubSection[] | null;
  error?: string;
}

export interface StubFact { property: string; label: string; datatype: string; values: string[]; external: boolean }

export interface StubSources {
  title: string;
  size: number;
  qid: string | null;
  label: string;
  description: string;
  own: StubSection[];
  sources: StubSource[];
  others: number;
  facts: StubFact[];
}

const MAX_SCAN = 5000;
const SIZE_CACHE = new TtlCache<number | null>(10 * 60_000);
const OUTLINE_CACHE = new TtlCache<{ sections: StubSection[]; lead: number | null }>(10 * 60_000);
const LABEL_CACHE = new TtlCache<string>(30 * 60_000);
const DEFAULTS_CACHE = new TtlCache<StubDefaults>(60 * 60_000);

const ANCHORS = { template: 'Template:Stub', category: 'Category:Stubs', asbox: 'Template:Asbox' } as const;

export async function stubDefaults(site: SiteInfo): Promise<StubDefaults> {
  const hit = DEFAULTS_CACHE.get(site.dbname);
  if (hit) return hit;
  const d = await call(config.wikidataApi, {
    action: 'wbgetentities', sites: 'enwiki', titles: Object.values(ANCHORS).join('|'), props: 'sitelinks', sitefilter: `enwiki|${site.dbname}`,
  });
  const byEn = new Map<string, string>();
  for (const e of Object.values<any>(d.entities || {})) {
    const en = e?.sitelinks?.enwiki?.title;
    const local = e?.sitelinks?.[site.dbname]?.title;
    if (en && local) byEn.set(en, local);
  }
  const out: StubDefaults = {
    category: byEn.get(ANCHORS.category) || null,
    template: byEn.get(ANCHORS.template) || null,
    asbox: byEn.get(ANCHORS.asbox) || null,
  };
  DEFAULTS_CACHE.set(site.dbname, out);
  return out;
}

function inNs(site: SiteInfo, name: string, ns: number): string {
  const t = name.replace(/_/g, ' ').trim();
  const s = splitTitle(site, t);
  return s.ns === ns ? t : fullTitle(site, ns, t);
}

async function listAll(site: SiteInfo, params: Record<string, string | number>, key: string, max: number): Promise<{ items: any[]; more: boolean }> {
  const items: any[] = [];
  let cont: Record<string, string> = {};
  for (let guard = 0; guard < 100; guard++) {
    const d = await call(site.api, { action: 'query', ...params, ...cont });
    for (const x of d.query?.[key] || []) items.push(x);
    if (items.length >= max) return { items: items.slice(0, max), more: true };
    if (!d.continue) return { items, more: false };
    cont = d.continue;
  }
  return { items, more: true };
}

async function categoryTitles(site: SiteInfo, root: string, depth: number, max: number): Promise<{ titles: string[]; more: boolean; categories: number }> {
  const seen = new Set<string>([root]);
  const titles = new Set<string>();
  let level = [root];
  let more = false;
  for (let d = 0; d <= depth && level.length && titles.size < max; d++) {
    const next: string[] = [];
    const results = await pmap(level, 4, (cat) => listAll(site, { list: 'categorymembers', cmtitle: cat, cmlimit: 'max', cmprop: 'title|type', cmtype: d < depth ? 'page|subcat' : 'page' }, 'categorymembers', max));
    for (const r of results) {
      if (r.more) more = true;
      for (const m of r.items) {
        if (m.type === 'subcat' || m.ns === NS.category) {
          if (!seen.has(m.title) && seen.size < 300) { seen.add(m.title); next.push(m.title); }
        } else if (m.ns === NS.main) titles.add(m.title);
      }
    }
    level = next;
    if (seen.size >= 300) more = true;
  }
  const list = [...titles];
  return { titles: list.slice(0, max), more: more || list.length > max, categories: seen.size };
}

export async function stubPageFacts(site: SiteInfo, titles: string[]): Promise<StubRow[]> {
  const parts = await pmap(chunks(titles, 50), 4, async (part) => {
    const d = await call(site.api, { action: 'query', prop: 'info|pageprops|revisions', ppprop: 'wikibase_item', rvprop: 'timestamp|user', titles: part.join('|') });
    const rows: StubRow[] = [];
    for (const p of d.query?.pages || []) {
      if (p.missing !== undefined || p.invalid !== undefined || p.redirect !== undefined) continue;
      const rev = p.revisions?.[0];
      rows.push({ title: p.title, size: p.length || 0, touched: rev?.timestamp || p.touched || '', user: rev?.user || '', qid: p.pageprops?.wikibase_item || null });
    }
    return rows;
  });
  return parts.flat();
}

export async function findStubs(site: SiteInfo, o: StubFind): Promise<StubFindResult> {
  const limit = Math.min(MAX_SCAN, Math.max(1, o.limit || 500));
  const maxBytes = Math.max(0, o.maxBytes ?? 0);
  let titles: string[] = [];
  let more = false;
  let categories = 0;
  if (o.from === 'category') {
    if (!o.name?.trim()) throw new WikiError('badinput', 'Give a category.');
    const r = await categoryTitles(site, inNs(site, o.name, NS.category), Math.min(3, Math.max(0, o.depth ?? 0)), MAX_SCAN);
    titles = r.titles;
    more = r.more;
    categories = r.categories;
  } else if (o.from === 'template') {
    if (!o.name?.trim()) throw new WikiError('badinput', 'Give a template.');
    const r = await listAll(site, { list: 'embeddedin', eititle: inNs(site, o.name, NS.template), einamespace: NS.main, eilimit: 'max' }, 'embeddedin', MAX_SCAN);
    titles = r.items.map((x) => x.title);
    more = r.more;
  } else if (o.from === 'short') {
    const res = await shortPages(site, MAX_SCAN);
    titles = res.titles;
    more = res.more;
  } else {
    titles = [...new Set((o.titles || []).map((t) => t.replace(/_/g, ' ').trim()).filter(Boolean))].slice(0, MAX_SCAN);
  }
  const rows = (await stubPageFacts(site, titles)).filter((r) => !maxBytes || r.size <= maxBytes).sort((a, b) => a.size - b.size || a.title.localeCompare(b.title));
  return { rows: rows.slice(0, limit), scanned: titles.length, truncated: more || rows.length > limit, categories };
}

async function shortPages(site: SiteInfo, max: number): Promise<{ titles: string[]; more: boolean }> {
  const titles: string[] = [];
  let cont: Record<string, string> = {};
  for (let guard = 0; guard < 20; guard++) {
    const d = await call(site.api, { action: 'query', list: 'querypage', qppage: 'Shortpages', qplimit: 'max', ...cont });
    for (const r of d.query?.querypage?.results || []) if (r.title && (r.ns ?? 0) === NS.main && !titles.includes(r.title)) titles.push(r.title);
    if (titles.length >= max) return { titles: titles.slice(0, max), more: true };
    if (!d.continue) return { titles, more: false };
    cont = d.continue;
  }
  return { titles, more: true };
}

const stripHtml = (s: string) => s.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").trim();

export function stubOutline(raw: any[], length: number, title: string): { sections: StubSection[]; lead: number | null } {
  const own = (raw || []).filter((s) => !s.fromtitle || s.fromtitle === title || s.fromtitle === title.replace(/ /g, '_'));
  const offsets = own.map((s) => (typeof s.byteoffset === 'number' ? s.byteoffset : null));
  const sections = (raw || []).map((s): StubSection => {
    const i = own.indexOf(s);
    let size: number | null = null;
    if (i >= 0 && offsets[i] !== null) {
      const next = offsets.slice(i + 1).find((x) => x !== null) ?? length;
      size = Math.max(0, (next as number) - (offsets[i] as number));
    }
    return { index: String(s.index ?? ''), number: String(s.number ?? ''), level: Number(s.toclevel) || 1, heading: stripHtml(String(s.line ?? '')), anchor: String(s.anchor ?? ''), size };
  });
  const first = offsets.find((x) => x !== null);
  return { sections, lead: first === undefined ? (raw?.length ? null : length) : first };
}

async function outline(api: string, dbname: string, title: string, length: number): Promise<{ sections: StubSection[]; lead: number | null }> {
  const key = `${dbname}\u0000${title}\u0000${length}`;
  const hit = OUTLINE_CACHE.get(key);
  if (hit) return hit;
  const d = await call(api, { action: 'parse', page: title, prop: 'sections', redirects: true });
  const out = stubOutline(d.parse?.sections || [], length, d.parse?.title || title);
  OUTLINE_CACHE.set(key, out);
  return out;
}

async function sizeOn(api: string, dbname: string, title: string): Promise<number | null> {
  const key = `${dbname}\u0000${title}`;
  const hit = SIZE_CACHE.get(key);
  if (hit !== undefined) return hit;
  const d = await call(api, { action: 'query', prop: 'info', titles: title, redirects: true });
  const p = d.query?.pages?.[0];
  const v = p && p.missing === undefined && p.invalid === undefined ? Number(p.length) || 0 : null;
  SIZE_CACHE.set(key, v);
  return v;
}

function hostFamily(url: string): string {
  try { return new URL(url.startsWith('//') ? `https:${url}` : url).host.split('.').slice(1).join('.'); } catch { return ''; }
}

async function labelsOf(ids: string[], lang: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const need: string[] = [];
  for (const id of new Set(ids)) {
    const hit = LABEL_CACHE.get(`${lang}\u0000${id}`);
    if (hit !== undefined) out.set(id, hit); else need.push(id);
  }
  const langs = [...new Set([lang, 'en'])].join('|');
  await pmap(chunks(need, 50), 4, async (part) => {
    const d = await call(config.wikidataApi, { action: 'wbgetentities', ids: part.join('|'), props: 'labels', languages: langs, languagefallback: true });
    for (const id of part) {
      const ls = d.entities?.[id]?.labels || {};
      const v = ls[lang]?.value || ls.en?.value || (Object.values<any>(ls)[0]?.value as string | undefined) || id;
      LABEL_CACHE.set(`${lang}\u0000${id}`, v);
      out.set(id, v);
    }
  });
  return out;
}

function timeText(v: any): string {
  const raw = String(v?.time || '');
  const m = /^([+-])0*(\d+)-(\d\d)-(\d\d)/.exec(raw);
  if (!m) return raw;
  const year = m[1] === '-' ? `-${m[2]}` : m[2];
  const p = Number(v.precision);
  if (p >= 11) return `${year}-${m[3]}-${m[4]}`;
  if (p === 10) return `${year}-${m[3]}`;
  if (p === 9) return year;
  if (p === 8) return `${year.slice(0, -1)}0s`;
  return year;
}

function snakText(snak: any, labels: Map<string, string>): string | null {
  if (snak?.snaktype !== 'value') return null;
  const dv = snak.datavalue;
  if (!dv) return null;
  switch (dv.type) {
    case 'wikibase-entityid': { const id = dv.value?.id || `Q${dv.value?.['numeric-id']}`; return `${labels.get(id) || id} (${id})`; }
    case 'time': return timeText(dv.value);
    case 'quantity': {
      const amount = String(dv.value?.amount || '').replace(/^\+/, '');
      const unit = String(dv.value?.unit || '');
      const uid = /Q\d+$/.exec(unit)?.[0];
      return uid ? `${amount} ${labels.get(uid) || uid}` : amount;
    }
    case 'monolingualtext': return String(dv.value?.text || '');
    case 'globecoordinate': return `${dv.value?.latitude}, ${dv.value?.longitude}`;
    case 'string': return String(dv.value);
    default: return typeof dv.value === 'string' ? dv.value : JSON.stringify(dv.value);
  }
}

function pickStatements(list: any[]): any[] {
  const live = (list || []).filter((s) => s.rank !== 'deprecated');
  const preferred = live.filter((s) => s.rank === 'preferred');
  return preferred.length ? preferred : live;
}

export async function stubItemFacts(entity: any, lang: string, maxProps = 80, maxValues = 5): Promise<StubFact[]> {
  const claims = entity?.claims || {};
  const props = Object.keys(claims).slice(0, maxProps);
  const ids: string[] = [...props];
  for (const p of props) {
    for (const s of pickStatements(claims[p]).slice(0, maxValues)) {
      const dv = s.mainsnak?.datavalue;
      if (dv?.type === 'wikibase-entityid') ids.push(dv.value?.id || `Q${dv.value?.['numeric-id']}`);
      if (dv?.type === 'quantity') { const u = /Q\d+$/.exec(String(dv.value?.unit || ''))?.[0]; if (u) ids.push(u); }
    }
  }
  const labels = await labelsOf(ids, lang);
  const facts: StubFact[] = [];
  for (const p of props) {
    const picked = pickStatements(claims[p]);
    const values = picked.slice(0, maxValues).map((s) => snakText(s.mainsnak, labels)).filter((x): x is string => !!x);
    if (!values.length) continue;
    const datatype = String(picked[0]?.mainsnak?.datatype || '');
    facts.push({ property: p, label: labels.get(p) || p, datatype, values, external: datatype === 'external-id' });
  }
  return facts.sort((a, b) => Number(a.external) - Number(b.external) || Number(a.property.slice(1)) - Number(b.property.slice(1)));
}

export interface StubSourcesOptions { top?: number; prefer?: string[]; probe?: number }

export async function stubSources(site: SiteInfo, title: string, o: StubSourcesOptions = {}): Promise<StubSources> {
  const top = Math.min(30, Math.max(1, o.top || 8));
  const d = await call(site.api, { action: 'query', prop: 'info|pageprops', ppprop: 'wikibase_item', titles: title, redirects: true });
  const p = d.query?.pages?.[0];
  if (!p || p.missing !== undefined || p.invalid !== undefined) throw new WikiError('missingtitle', `${title} does not exist.`);
  const size = Number(p.length) || 0;
  const qid: string | null = p.pageprops?.wikibase_item || null;
  const own = await outline(site.api, site.dbname, p.title, size).then((x) => x.sections).catch(() => []);
  const base: StubSources = { title: p.title, size, qid, label: '', description: '', own, sources: [], others: 0, facts: [] };
  if (!qid) return base;

  const e = await call(config.wikidataApi, { action: 'wbgetentities', ids: qid, props: 'labels|descriptions|claims|sitelinks', languages: [...new Set([site.lang, 'en'])].join('|'), languagefallback: true });
  const entity = e.entities?.[qid];
  if (!entity || entity.missing !== undefined) return base;
  base.label = entity.labels?.[site.lang]?.value || entity.labels?.en?.value || '';
  base.description = entity.descriptions?.[site.lang]?.value || entity.descriptions?.en?.value || '';

  const self = await wiki(site.dbname).catch(() => null);
  const family = self ? hostFamily(self.url) : hostFamily(site.server);
  const links = Object.values<any>(entity.sitelinks || {}).filter((l) => l.site !== site.dbname).slice(0, Math.min(400, o.probe || 400));
  const refs = (await pmap(links, 16, async (l) => {
    const w = await wiki(l.site).catch(() => null);
    return w && hostFamily(w.url) === family ? { w, title: String(l.title) } : null;
  })).filter((x): x is NonNullable<typeof x> => !!x);

  const [facts, sized] = await Promise.all([
    stubItemFacts(entity, site.lang),
    pmap(refs, 16, async (r) => ({ ...r, size: await sizeOn(apiOf(r.w), r.w.dbname, r.title).catch(() => null) })),
  ]);
  base.facts = facts;
  const prefer = new Set((o.prefer || []).map((x) => x.trim()).filter(Boolean));
  const ok = sized.filter((r) => r.size !== null).sort((a, b) => (b.size as number) - (a.size as number));
  const chosen = [...ok.slice(0, top)];
  for (const r of ok) if (!chosen.includes(r) && (prefer.has(r.w.dbname) || prefer.has(r.w.lang))) chosen.push(r);
  chosen.sort((a, b) => (b.size as number) - (a.size as number));
  base.others = ok.length;
  base.sources = await pmap(chosen, 6, async (r): Promise<StubSource> => {
    const row: StubSource = { wiki: r.w.dbname, lang: r.w.lang, url: r.w.url, title: r.title, size: r.size as number, lead: null, sections: null };
    try {
      const x = await outline(apiOf(r.w), r.w.dbname, r.title, r.size as number);
      row.sections = x.sections;
      row.lead = x.lead;
    } catch (err) {
      row.error = (err as Error).message;
    }
    return row;
  });
  return base;
}
