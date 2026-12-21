import { reactive } from 'vue';
import { get } from './api';

export interface SiteConfig {
  stubTemplates: string[];
  redlinkTemplates: string[];
  welcomeTemplates: string[];
  disabledTools: string[];
  belowCategories: string[];
}

export interface SiteConfigInfo { wiki: string; page: string; exists: boolean; revid: number | null; config: SiteConfig; warnings: string[]; extra?: Record<string, unknown> }

const loaded = reactive<Record<string, SiteConfigInfo | null>>({});
const pending = new Set<string>();

export function loadSiteConfig(dbname: string): void {
  const w = dbname.trim();
  if (!w || w in loaded || pending.has(w)) return;
  pending.add(w);
  get<SiteConfigInfo>(`/api/siteconfig?wiki=${encodeURIComponent(w)}`)
    .then((r) => { loaded[w] = r; })
    .catch(() => { loaded[w] = null; })
    .finally(() => pending.delete(w));
}

export function siteConfigOf(dbname: string | null | undefined): SiteConfig | null {
  if (!dbname) return null;
  loadSiteConfig(dbname);
  return loaded[dbname]?.config || null;
}

export function siteConfigInfo(dbname: string | null | undefined): SiteConfigInfo | null {
  if (!dbname) return null;
  loadSiteConfig(dbname);
  return loaded[dbname] || null;
}

export function mergeNames(...lists: (string[] | undefined | null)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) for (const n of list || []) {
    const k = n.trim();
    if (k && !seen.has(k)) { seen.add(k); out.push(k); }
  }
  return out;
}
