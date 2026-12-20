import { call, chunks, WikiError } from './http';
import { readPage } from './pages';
import { fullTitle, splitTitle, NS, type SiteInfo } from './sites';

export interface IndexFile {
  title: string;
  exists: boolean;
  shared: boolean;
  mime: string;
  pages: number;
  size: number;
  width: number;
  height: number;
  url: string | null;
  thumb: string | null;
  metadata: Record<string, string>;
}

export interface QualityLevel { level: number; name: string }
export interface IndexField { key: string; label: string; type: string; values: { value: string; label: string }[]; default: string; header: boolean }
export interface ProofreadConfig {
  indexNs: number;
  pageNs: number;
  indexPrefix: string;
  pagePrefix: string;
  levels: QualityLevel[];
  fields: IndexField[];
  fieldsFrom: string | null;
}

export interface PageRow {
  title: string;
  n: number | null;
  label: string;
  exists: boolean;
  quality: number | null;
  transcludedIn: string[];
}

export interface IndexStatus {
  index: string;
  exists: boolean;
  file: string;
  pageCount: number;
  rows: PageRow[];
  counts: { total: number; missing: number; notTranscluded: number; byQuality: Record<string, number> };
  truncated: boolean;
}

export const FALLBACK_FIELDS: IndexField[] = ['Title', 'Author', 'Year', 'Publisher', 'Source', 'Image', 'Pages', 'Progress'].map((key) => ({
  key,
  label: key,
  type: key === 'Pages' ? 'pagelist' : key === 'Progress' ? 'select' : key === 'Year' || key === 'Image' ? 'number' : 'string',
  values: key === 'Progress' ? [['C', 'To be proofread'], ['MS', 'Ready for match and split'], ['OCR', 'Needs OCR'], ['L', 'Source file is incorrect'], ['X', 'Not ready'], ['T', 'Done'], ['V', 'Validated']].map(([value, label]) => ({ value, label })) : [],
  default: '',
  header: key === 'Title' || key === 'Author',
}));

const flat = (v: unknown): string | null => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : null);

export function pdfMetadata(list: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (items: unknown) => {
    if (!Array.isArray(items)) return;
    for (const m of items) {
      if (!m || typeof m !== 'object') continue;
      const { name, value } = m as { name?: unknown; value?: unknown };
      if (typeof name !== 'string') continue;
      const s = flat(value);
      if (s !== null) { if (s && !(name in out)) out[name] = s.slice(0, 500); }
      else walk(value);
    }
  };
  walk(list);
  return out;
}

export function fileName(site: SiteInfo, input: string): string {
  const t = input.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  const { ns, rest } = splitTitle(site, t);
  return fullTitle(site, NS.file, ns === NS.file || ns === 0 ? rest : t);
}

export async function indexFile(site: SiteInfo, input: string): Promise<IndexFile> {
  const title = fileName(site, input);
  const d = await call(site.api, { action: 'query', titles: title, prop: 'imageinfo', iiprop: 'size|mime|metadata|url', iiurlwidth: 300, iimetadataversion: 'latest' });
  const p = d.query?.pages?.[0];
  const ii = p?.imageinfo?.[0];
  if (!p || !ii) return { title: p?.title || title, exists: false, shared: false, mime: '', pages: 0, size: 0, width: 0, height: 0, url: null, thumb: null, metadata: {} };
  return {
    title: p.title,
    exists: true,
    shared: p.imagerepository === 'shared',
    mime: ii.mime || '',
    pages: Number(ii.pagecount) || 0,
    size: ii.size || 0,
    width: ii.width || 0,
    height: ii.height || 0,
    url: ii.url || null,
    thumb: ii.thumburl || null,
    metadata: pdfMetadata(ii.metadata),
  };
}

export function parseIndexConfig(raw: string): IndexField[] {
  let j: unknown;
  try {
    j = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return [];
  const out: IndexField[] = [];
  for (const [key, def] of Object.entries(j as Record<string, unknown>)) {
    const o = def && typeof def === 'object' ? (def as Record<string, unknown>) : {};
    if (o.hidden === true) continue;
    const vals = o.values && typeof o.values === 'object' ? Object.entries(o.values as Record<string, unknown>).map(([value, label]) => ({ value, label: flat(label) || value })) : [];
    const type = typeof o.type === 'string' ? o.type : vals.length ? 'select' : 'string';
    out.push({ key, label: flat(o.label) || key, type: vals.length ? 'select' : type, values: vals, default: flat(o.default) || '', header: o.header === true });
  }
  return out;
}

export async function proofreadConfig(site: SiteInfo): Promise<ProofreadConfig> {
  let d: any;
  try {
    d = await call(site.api, { action: 'query', meta: 'proofreadinfo', piprop: 'namespaces|qualitylevels' });
  } catch (err) {
    if (err instanceof WikiError && (err.code === 'unknown_meta' || err.code === 'badvalue')) throw new WikiError('noproofread', `${site.dbname} does not have ProofreadPage.`);
    throw err;
  }
  const info = d.query?.proofreadnamespaces;
  if (!info?.index || !info?.page) throw new WikiError('noproofread', `${site.dbname} does not have ProofreadPage.`);
  const levels: QualityLevel[] = (d.query?.proofreadqualitylevels || []).map((q: any) => ({ level: Number(q.id), name: String(q.category || q.id) }));
  const indexNs = Number(info.index.id);
  const pageNs = Number(info.page.id);
  let fields: IndexField[] = [];
  let fieldsFrom: string | null = null;
  for (const t of ['MediaWiki:Proofreadpage index data config.json', 'MediaWiki:Proofreadpage index data config']) {
    const page = await readPage(site, t).catch(() => null);
    if (!page) continue;
    fields = parseIndexConfig(page.text);
    if (fields.length) { fieldsFrom = page.title; break; }
  }
  return {
    indexNs,
    pageNs,
    indexPrefix: site.namespaces.get(indexNs)?.name || String(info.index.name || 'Index'),
    pagePrefix: site.namespaces.get(pageNs)?.name || String(info.page.name || 'Page'),
    levels,
    fields: fields.length ? fields : FALLBACK_FIELDS,
    fieldsFrom,
  };
}

export function indexTitle(cfg: Pick<ProofreadConfig, 'indexPrefix'>, file: string): string {
  const i = file.indexOf(':');
  return `${cfg.indexPrefix}:${i > 0 ? file.slice(i + 1) : file}`;
}

export function indexWikitext(fields: Pick<IndexField, 'key'>[], values: Record<string, string>): string {
  const keys = [...fields.map((f) => f.key), ...Object.keys(values).filter((k) => !fields.some((f) => f.key === k))];
  const lines = keys.map((k) => `|${k}=${(values[k] ?? '').replace(/\r/g, '').trim()}`);
  return `{{:MediaWiki:Proofreadpage_index_template\n${lines.join('\n')}\n}}`;
}

async function pagesFromIndex(site: SiteInfo, index: string): Promise<{ title: string; n: number | null; label: string }[] | null> {
  try {
    const out: { title: string; n: number | null; label: string }[] = [];
    let cont: Record<string, string> = {};
    for (let i = 0; i < 40; i++) {
      const d = await call(site.api, { action: 'query', list: 'proofreadpagesinindex', prppiititle: index, prppiiprop: 'ids|title|formattedpagenumber', ...cont });
      for (const p of d.query?.proofreadpagesinindex || []) out.push({ title: p.title, n: Number.isInteger(p.pageoffset) ? p.pageoffset : null, label: flat(p.formattedpagenumber) || '' });
      if (!d.continue) break;
      cont = d.continue;
    }
    return out;
  } catch (err) {
    if (err instanceof WikiError && /unknown_list|badvalue|unrecognized/i.test(err.code)) return null;
    throw err;
  }
}

export async function indexStatus(site: SiteInfo, input: string, max = 2000): Promise<IndexStatus> {
  const cfg = await proofreadConfig(site);
  const raw = input.replace(/_/g, ' ').trim();
  const { ns, rest } = splitTitle(site, raw);
  const base = ns === cfg.indexNs || ns === NS.file ? rest : raw;
  const index = `${cfg.indexPrefix}:${base}`;
  const file = fullTitle(site, NS.file, base);
  const exists = !!(await call(site.api, { action: 'query', titles: index }).then((d) => d.query?.pages?.[0] && !d.query.pages[0].missing));
  let list = exists ? await pagesFromIndex(site, index) : null;
  let pageCount = 0;
  if (!list || !list.length) {
    const f = await indexFile(site, file);
    pageCount = f.pages;
    if (pageCount > 0) {
      list = Array.from({ length: pageCount }, (_, i) => ({ title: `${cfg.pagePrefix}:${base}/${i + 1}`, n: i + 1, label: String(i + 1) }));
    } else {
      list = [];
      let cont: Record<string, string> = {};
      for (let i = 0; i < 20; i++) {
        const d = await call(site.api, { action: 'query', list: 'allpages', apnamespace: cfg.pageNs, apprefix: base, aplimit: 'max', ...cont });
        for (const p of d.query?.allpages || []) {
          const tail = p.title.slice(p.title.indexOf(':') + 1).slice(base.length);
          const m = tail.match(/^\/(\d+)$/);
          if (tail === '' || m) list.push({ title: p.title, n: m ? Number(m[1]) : null, label: m ? m[1] : '' });
        }
        if (!d.continue) break;
        cont = d.continue;
      }
    }
  } else {
    pageCount = list.length;
  }
  const truncated = list.length > max;
  const wanted = list.slice(0, max);
  const info = new Map<string, { exists: boolean; quality: number | null; trans: Set<string> }>();
  for (const part of chunks(wanted.map((p) => p.title), 50)) {
    let cont: Record<string, string> = {};
    for (let i = 0; i < 50; i++) {
      const d = await call(site.api, { action: 'query', titles: part.join('|'), prop: 'proofread|transcludedin', tinamespace: NS.main, tilimit: 'max', ...cont });
      const alias = new Map<string, string>();
      for (const n of d.query?.normalized || []) alias.set(n.to, n.from);
      for (const p of d.query?.pages || []) {
        const key = alias.get(p.title) || p.title;
        const row = info.get(key) || { exists: !p.missing, quality: null, trans: new Set<string>() };
        if (p.proofread && p.proofread.quality !== undefined) row.quality = Number(p.proofread.quality);
        for (const ti of p.transcludedin || []) row.trans.add(ti.title);
        info.set(key, row);
      }
      if (!d.continue) break;
      cont = d.continue;
    }
  }
  const rows: PageRow[] = wanted.map((p) => {
    const r = info.get(p.title);
    return { title: p.title, n: p.n, label: p.label, exists: !!r?.exists, quality: r?.quality ?? null, transcludedIn: r ? [...r.trans].sort() : [] };
  });
  const byQuality: Record<string, number> = {};
  for (const r of rows) if (r.exists) byQuality[String(r.quality ?? '?')] = (byQuality[String(r.quality ?? '?')] || 0) + 1;
  return {
    index,
    exists,
    file,
    pageCount,
    rows,
    counts: {
      total: rows.length,
      missing: rows.filter((r) => !r.exists).length,
      notTranscluded: rows.filter((r) => r.exists && !r.transcludedIn.length && r.quality !== 0).length,
      byQuality,
    },
    truncated,
  };
}
