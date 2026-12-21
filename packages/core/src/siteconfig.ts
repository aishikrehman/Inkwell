import { SITE_NAME } from '@wi/shared';
import { TtlCache, onPageChanged } from './cache';
import { call } from './http';
import type { SiteInfo } from './sites';

export const SITE_CONFIG_PAGE = `MediaWiki:${SITE_NAME}.json`;

export interface SiteConfig {
  stubTemplates: string[];
  redlinkTemplates: string[];
  welcomeTemplates: string[];
  disabledTools: string[];
  belowCategories: string[];
}

export interface SiteConfigResult {
  page: string;
  exists: boolean;
  revid: number | null;
  config: SiteConfig;
  warnings: string[];
  extra?: Record<string, unknown>;
}

export const SITE_CONFIG_EXTRA_KEYS = new Set(['deletion', 'patrol']);

const KEYS: (keyof SiteConfig)[] = ['stubTemplates', 'redlinkTemplates', 'welcomeTemplates', 'disabledTools', 'belowCategories'];
const MAX_ITEMS = 500;
const MAX_LEN = 255;

export const emptySiteConfig = (): SiteConfig => ({ stubTemplates: [], redlinkTemplates: [], welcomeTemplates: [], disabledTools: [], belowCategories: [] });

const cache = new TtlCache<SiteConfigResult>(10 * 60_000);
onPageChanged((api, title) => { if (title.replace(/_/g, ' ') === SITE_CONFIG_PAGE) cache.dropPrefix(api); });

export function parseSiteConfig(raw: string): { config: SiteConfig; warnings: string[]; extra?: Record<string, unknown> } {
  const config = emptySiteConfig();
  const warnings: string[] = [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    return { config, warnings: [`The page is not valid JSON: ${(e as Error).message}`] };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { config, warnings: ['The page must hold a JSON object.'] };
  const obj = data as Record<string, unknown>;
  const extra: Record<string, unknown> = {};
  for (const key of Object.keys(obj)) {
    if (SITE_CONFIG_EXTRA_KEYS.has(key)) extra[key] = obj[key];
    else if (!(KEYS as string[]).includes(key)) warnings.push(`Unknown key "${key}" was ignored.`);
  }
  for (const key of KEYS) {
    const v = obj[key];
    if (v === undefined) continue;
    if (!Array.isArray(v)) { warnings.push(`"${key}" must be a list of strings.`); continue; }
    const seen = new Set<string>();
    for (const item of v) {
      if (typeof item !== 'string') { warnings.push(`"${key}" has an item that is not a string.`); continue; }
      const s = item.replace(/_/g, ' ').trim();
      if (!s) continue;
      if (s.length > MAX_LEN) { warnings.push(`"${key}" has an item longer than ${MAX_LEN} characters.`); continue; }
      const k = key === 'disabledTools' ? s.toLowerCase() : s;
      if (seen.has(k)) continue;
      if (seen.size >= MAX_ITEMS) { warnings.push(`"${key}" has more than ${MAX_ITEMS} items; the rest were ignored.`); break; }
      seen.add(k);
    }
    config[key] = [...seen];
  }
  return Object.keys(extra).length ? { config, warnings, extra } : { config, warnings };
}

export async function readSiteConfig(site: SiteInfo, opts: { fresh?: boolean } = {}): Promise<SiteConfigResult> {
  const key = `${site.api}|config`;
  if (!opts.fresh) {
    const hit = cache.get(key);
    if (hit) return hit;
  }
  const d = await call(site.api, { action: 'query', titles: SITE_CONFIG_PAGE, prop: 'revisions', rvprop: 'content|ids', rvslots: 'main' });
  const p = d.query?.pages?.[0];
  const rev = p && !p.missing && !p.invalid ? p.revisions?.[0] : null;
  const out: SiteConfigResult = rev
    ? { page: p.title || SITE_CONFIG_PAGE, exists: true, revid: rev.revid ?? null, ...parseSiteConfig(String(rev.slots?.main?.content ?? '')) }
    : { page: p?.title || SITE_CONFIG_PAGE, exists: false, revid: null, config: emptySiteConfig(), warnings: [] };
  cache.set(key, out);
  return out;
}
