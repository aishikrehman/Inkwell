import { config } from './config';
import { call, chunks, WikiError } from './http';
import type { SiteInfo } from './sites';

export const SPARQL_ENDPOINT = 'https://query.wikidata.org/sparql';

export interface SparqlCell { type: string; value: string; 'xml:lang'?: string; datatype?: string }
export type SparqlRow = Record<string, SparqlCell>;
export interface SparqlResult { vars: string[]; rows: SparqlRow[] }

const ENTITY = /^https?:\/\/www\.wikidata\.org\/entity\/([QPL][1-9]\d*(?:-[FS][1-9]\d*)?)$/;
const ARTICLE = /^https?:\/\/([a-z0-9.-]+)\/wiki\/(.+)$/;

export function parseSparql(json: unknown): SparqlResult {
  const j = json as { head?: { vars?: unknown }; results?: { bindings?: unknown } } | null;
  const vars = Array.isArray(j?.head?.vars) ? (j!.head!.vars as unknown[]).filter((v): v is string => typeof v === 'string') : [];
  const rows = Array.isArray(j?.results?.bindings) ? (j!.results!.bindings as SparqlRow[]) : [];
  if (!j || !j.head) throw new WikiError('sparql', 'The query service sent an unreadable answer.');
  return { vars, rows };
}

export function cellEntity(c: SparqlCell | undefined): string | null {
  if (!c || c.type !== 'uri') return null;
  const m = c.value.match(ENTITY);
  return m ? m[1] : null;
}

export function cellArticle(c: SparqlCell | undefined): { host: string; title: string } | null {
  if (!c || c.type !== 'uri') return null;
  const m = c.value.match(ARTICLE);
  if (!m || m[1] === 'www.wikidata.org') return null;
  try {
    return { host: m[1], title: decodeURIComponent(m[2]).replace(/_/g, ' ') };
  } catch {
    return null;
  }
}

export function cellText(c: SparqlCell | undefined): string {
  if (!c) return '';
  return cellEntity(c) || c.value;
}

export function cellPoint(c: SparqlCell | undefined): { lat: number; lon: number } | null {
  if (!c || !/wktLiteral$/.test(c.datatype || '')) return null;
  const m = c.value.match(/Point\(\s*(-?[\d.]+)\s+(-?[\d.]+)\s*\)/i);
  if (!m) return null;
  const lon = Number(m[1]);
  const lat = Number(m[2]);
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

const csvCell = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

export function resultsCsv(r: SparqlResult): string {
  const lines = [r.vars.map(csvCell).join(',')];
  for (const row of r.rows) lines.push(r.vars.map((v) => csvCell(row[v]?.value ?? '')).join(','));
  return lines.join('\r\n') + '\r\n';
}

export function resultIds(r: SparqlResult, v: string): string[] {
  return [...new Set(r.rows.map((row) => cellEntity(row[v])).filter((x): x is string => !!x && x.startsWith('Q')))];
}

export function sparqlTitles(r: SparqlResult, v: string, host: string): string[] {
  const out = new Set<string>();
  for (const row of r.rows) {
    const a = cellArticle(row[v]);
    if (a && a.host === host) out.add(a.title);
    else if (row[v]?.type === 'literal' && row[v].value.trim()) out.add(row[v].value.trim());
  }
  return [...out];
}

export async function itemsToTitles(site: SiteInfo, ids: string[]): Promise<{ titles: string[]; missing: string[] }> {
  const titles: string[] = [];
  const missing: string[] = [];
  for (const part of chunks(ids.filter((x) => /^Q[1-9]\d*$/.test(x)), 50)) {
    const d = await call(config.wikidataApi, { action: 'wbgetentities', ids: part.join('|'), props: 'sitelinks', sitefilter: site.dbname });
    for (const id of part) {
      const t = d.entities?.[id]?.sitelinks?.[site.dbname]?.title;
      if (t) titles.push(t);
      else missing.push(id);
    }
  }
  return { titles, missing };
}

export async function runSparql(query: string, timeoutMs = 60_000): Promise<SparqlResult> {
  const q = query.trim();
  if (!q) throw new WikiError('sparql', 'Give a query.');
  let res: Response;
  try {
    res = await fetch(SPARQL_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/sparql-results+json', 'User-Agent': config.userAgent },
      body: new URLSearchParams({ query: q }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw new WikiError('sparql', `query.wikidata.org: ${(e as Error).message}`);
  }
  const body = await res.text();
  if (!res.ok) {
    const line = body.split('\n').find((l) => /Exception|error/i.test(l));
    throw new WikiError('sparql', (line || `HTTP ${res.status}`).slice(0, 400));
  }
  try {
    return parseSparql(JSON.parse(body));
  } catch (e) {
    if (e instanceof WikiError) throw e;
    throw new WikiError('sparql', 'The query service sent an unreadable answer.');
  }
}
