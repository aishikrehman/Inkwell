import { TtlCache } from './cache';
import { config } from './config';
import { WikiError } from './http';
import type { SiteInfo } from './sites';

export const COPYVIO_API = 'https://copyvios.toolforge.org/api.json';
const FAMILIES = new Set(['wikipedia', 'wiktionary', 'wikibooks', 'wikiquote', 'wikisource', 'wikinews', 'wikiversity', 'wikivoyage']);

export type CvVerdict = 'suspected' | 'possible' | 'none';
export interface CvSegment { t: string; hl: boolean }
export interface CvSource { url: string; confidence: number; verdict: CvVerdict; skipped: boolean; excluded: boolean }
export interface CopyvioResult {
  title: string;
  url: string;
  oldid: number | null;
  best: CvSource | null;
  sources: CvSource[];
  article: CvSegment[];
  source: CvSegment[];
  matched: number;
  total: number;
  time: number | null;
  cached: boolean;
  checkUrl: string;
}
export interface CopyvioInput { title?: string; oldid?: number; url?: string; engine?: boolean; links?: boolean; noCache?: boolean }

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', copy: '©', reg: '®' };

export function decodeHtmlEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

export function highlightSegments(html: string, max = 120_000): CvSegment[] {
  const out: CvSegment[] = [];
  const stack: boolean[] = [];
  let total = 0;
  const push = (t: string) => {
    if (!t) return;
    const hl = stack.includes(true);
    const last = out[out.length - 1];
    if (last && last.hl === hl) last.t += t;
    else out.push({ t, hl });
  };
  const re = /<(\/?)([a-z0-9]+)([^>]*)>|([^<]+)/gi;
  let m: RegExpExecArray | null;
  const src = html.slice(0, max * 2);
  while ((m = re.exec(src))) {
    if (m[4] !== undefined) {
      const t = decodeHtmlEntities(m[4]);
      total += t.length;
      push(t);
      if (total > max) break;
      continue;
    }
    const tag = m[2].toLowerCase();
    if (tag === 'br') { push('\n'); continue; }
    if (tag === 'span' || tag === 'mark') {
      if (m[1]) stack.pop();
      else if (!/\/\s*$/.test(m[3])) stack.push(tag === 'mark' || /class\s*=\s*["'][^"']*\bcv-hl\b/i.test(m[3]));
    }
  }
  return out;
}

export function copyvioProject(site: SiteInfo): { lang: string; project: string } {
  const host = site.server.replace(/^(https?:)?\/\//, '');
  const [lang, family, ...rest] = host.split('.');
  if (rest.join('.') !== 'org' || !FAMILIES.has(family)) throw new WikiError('copyvio-badwiki', `The copyvio detector covers language editions of Wikipedia and its sister projects, not ${host}.`);
  return { lang, project: family };
}

export const verdictOf = (v: unknown, confidence: number): CvVerdict =>
  v === 'suspected' || v === 'possible' || v === 'none' ? v : confidence >= 0.75 ? 'suspected' : confidence >= 0.4 ? 'possible' : 'none';

function source(x: any): CvSource {
  const confidence = Math.max(0, Math.min(1, Number(x?.confidence) || 0));
  return { url: String(x?.url || ''), confidence, verdict: verdictOf(x?.violation, confidence), skipped: !!x?.skipped, excluded: !!x?.excluded };
}

export function copyvioParams(site: SiteInfo, input: CopyvioInput): Record<string, string> {
  const { lang, project } = copyvioProject(site);
  const title = input.title?.replace(/_/g, ' ').trim() || '';
  const oldid = input.oldid && Number.isInteger(input.oldid) && input.oldid > 0 ? input.oldid : 0;
  if (!title && !oldid) throw new WikiError('badinput', 'Give a page title or a revision id.');
  const p: Record<string, string> = { version: '1', lang, project, detail: 'true' };
  if (oldid) p.oldid = String(oldid);
  else p.title = title;
  const url = input.url?.trim() || '';
  if (url) {
    if (!/^https?:\/\/[^\s]+$/i.test(url)) throw new WikiError('badinput', 'The URL must start with http:// or https://.');
    Object.assign(p, { action: 'compare', url });
  } else {
    Object.assign(p, { action: 'search', use_engine: input.engine ? '1' : '0', use_links: input.links === false ? '0' : '1' });
  }
  if (input.noCache) p.nocache = 'true';
  return p;
}

const cache = new TtlCache<CopyvioResult>(30 * 60_000);

export async function checkCopyvio(site: SiteInfo, input: CopyvioInput): Promise<CopyvioResult> {
  const params = copyvioParams(site, input);
  const qs = new URLSearchParams(params).toString();
  if (!input.noCache) {
    const hit = cache.get(qs);
    if (hit) return hit;
  }
  let res: Response;
  try {
    res = await fetch(`${COPYVIO_API}?${qs}`, { headers: { 'User-Agent': config.userAgent, Accept: 'application/json' }, signal: AbortSignal.timeout(150_000) });
  } catch (e) {
    throw new WikiError('copyvio-unreachable', (e as Error).name === 'TimeoutError' ? 'The copyvio detector took too long. Try again in a minute; finished checks are cached.' : `Could not reach the copyvio detector: ${(e as Error).message}`);
  }
  const j = (await res.json().catch(() => null)) as any;
  if (!res.ok || !j) throw new WikiError('copyvio-http', `The copyvio detector answered HTTP ${res.status}.`);
  if (j.status === 'error') throw new WikiError('copyvio-error', String(j.error?.info || j.error?.code || 'The copyvio detector reported an error.'));
  const article = typeof j.detail?.article === 'string' ? highlightSegments(j.detail.article) : [];
  const sources = (Array.isArray(j.sources) ? j.sources : j.best ? [j.best] : []).map(source);
  const out: CopyvioResult = {
    title: String(j.page?.title || input.title || ''),
    url: String(j.page?.url || ''),
    oldid: input.oldid || null,
    best: j.best ? source(j.best) : sources[0] || null,
    sources,
    article,
    source: typeof j.detail?.source === 'string' ? highlightSegments(j.detail.source) : [],
    matched: article.filter((s) => s.hl).reduce((n, s) => n + s.t.length, 0),
    total: article.reduce((n, s) => n + s.t.length, 0),
    time: typeof j.meta?.time === 'number' ? j.meta.time : null,
    cached: !!j.meta?.cached,
    checkUrl: `https://copyvios.toolforge.org/?${new URLSearchParams(Object.entries(params).filter(([k]) => k !== 'version' && k !== 'detail')).toString()}`,
  };
  cache.set(qs, out);
  return out;
}
