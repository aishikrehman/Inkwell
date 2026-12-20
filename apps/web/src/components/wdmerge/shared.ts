import { computed, reactive, watch } from 'vue';
import { readStore, writeStore } from '@/lib/store';

export interface ItemView {
  id: string;
  missing: boolean;
  redirectTo: string | null;
  lastrevid: number | null;
  modified: string | null;
  labels: Record<string, string>;
  descriptions: Record<string, string>;
  aliases: Record<string, string[]>;
  sitelinks: Record<string, string>;
  statements: number;
  properties: number;
  labelCount: number;
  descriptionCount: number;
  linksTo: string[];
}

export interface MergeCheck {
  a: ItemView;
  b: ItemView;
  keep: string;
  sitelinkConflicts: { site: string; a: string; b: string }[];
  descriptionConflicts: { lang: string; a: string; b: string }[];
  aLinksB: string[];
  bLinksA: string[];
  sharedSitelinks: string[];
  problems: string[];
}

export interface MergeResult { from: string; to: string; redirected: boolean; revid: number | null }

export interface MergeOptions { ignoreDescriptions: boolean; ignoreSitelinks: boolean; redirect: boolean; delay: number; note: string }

export const WD = 'https://www.wikidata.org';
export const itemUrl = (id: string) => `${WD}/wiki/${id}`;
export const wdDiffUrl = (revid: number) => `${WD}/w/index.php?diff=${revid}`;

export function normQid(v: string): string | null {
  const m = /(?:^|[^A-Za-z0-9])(Q[1-9]\d*)\b/i.exec(` ${v.trim()}`);
  return m ? m[1].toUpperCase() : null;
}

export function parsePairs(text: string): { pairs: [string, string][]; bad: string[] } {
  const pairs: [string, string][] = [];
  const bad: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const ids = (line.match(/Q[1-9]\d*/gi) || []).map((x) => x.toUpperCase());
    if (ids.length !== 2 || ids[0] === ids[1]) { bad.push(line); continue; }
    const key = [...ids].sort().join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push([ids[0], ids[1]]);
  }
  return { pairs, bad };
}

export function blocking(problems: string[], o: Pick<MergeOptions, 'ignoreDescriptions' | 'ignoreSitelinks'>): string[] {
  return problems.filter((p) => (p === 'descriptions' ? !o.ignoreDescriptions : p === 'sitelinks' ? !o.ignoreSitelinks : true));
}

export const PROBLEM_TEXT: Record<string, string> = {
  missing: 'An item does not exist',
  redirect: 'An item is already a redirect',
  same: 'Both ids point to the same item',
  linked: 'The items link to each other in statements',
  sitelinks: 'Conflicting sitelinks',
  descriptions: 'Conflicting descriptions',
};

export function useStored<T extends Record<string, unknown>>(key: string, defaults: T): T {
  const saved = readStore<Partial<T>>(key, {});
  const s = reactive({ ...defaults }) as T;
  for (const k of Object.keys(defaults) as (keyof T)[]) if (saved && typeof saved[k] === typeof defaults[k]) s[k] = saved[k] as T[keyof T];
  watch(s, (v) => writeStore(key, v), { deep: true });
  return s;
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function useBatch() {
  const state = reactive({ running: false, paused: false, stopping: false, done: 0, total: 0, current: '' });
  let wake: (() => void) | null = null;
  const progress = computed(() => (state.total ? Math.round((state.done / state.total) * 100) : 0));
  const release = () => { const w = wake; wake = null; if (w) w(); };
  return {
    state,
    progress,
    begin(total: number) { Object.assign(state, { running: true, paused: false, stopping: false, done: 0, total, current: '' }); },
    async gate(): Promise<boolean> {
      while (state.paused && !state.stopping) await new Promise<void>((r) => { wake = r; });
      return !state.stopping;
    },
    async wait(seconds: number): Promise<boolean> {
      const until = Date.now() + seconds * 1000;
      while (Date.now() < until && !state.stopping) await sleep(Math.min(250, until - Date.now()));
      return this.gate();
    },
    pause() { state.paused = true; },
    resume() { state.paused = false; release(); },
    stop() { state.stopping = true; state.paused = false; release(); },
    end() { Object.assign(state, { running: false, paused: false, stopping: false, current: '' }); },
  };
}

export type Batch = ReturnType<typeof useBatch>;

export interface LogEntry { at: number; type: 'success' | 'error' | 'info'; text: string; href?: string }
