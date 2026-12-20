import { computed, reactive } from 'vue';
import { readStore, writeStore } from '@/lib/store';

export interface TagDef { key: string; label: string; name: string; dated: boolean; params: string }
export interface TagSet { tags: TagDef[]; multiple: string; dateParam: string; above: string[] }
export interface FoundTag { key: string; label: string; en: string; qid: string | null; name: string | null; dated: boolean }
export interface FoundTagSet { tags: FoundTag[]; multiple: string | null; set: TagSet }
export interface PresentTag { key: string | null; name: string; inMultiple: boolean }
export interface CheckResult { title: string; revid: number; oldText: string; text: string; present: PresentTag[]; added: string[]; removed: string[]; skipped: string[]; grouped: boolean; diff: string }
export interface Saved { revid: number | null; nochange: boolean; title: string }

export const emptySet = (): TagSet => ({ tags: [], multiple: '', dateParam: 'date', above: [] });

const str = (v: unknown, max = 255) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function cleanSet(raw: unknown): TagSet {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const seen = new Set<string>();
  const tags: TagDef[] = [];
  for (const item of Array.isArray(o.tags) ? o.tags : []) {
    const r = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
    const name = str(r.name);
    if (!name) continue;
    let key = str(r.key, 60) || name.toLowerCase();
    while (seen.has(key)) key += '_';
    seen.add(key);
    tags.push({ key, label: str(r.label, 120) || name, name, dated: r.dated !== false, params: str(r.params, 300) });
  }
  const above = Array.isArray(o.above) ? o.above.map((x) => str(x)).filter(Boolean) : [];
  return { tags, multiple: str(o.multiple), dateParam: str(o.dateParam, 60) || 'date', above };
}

export const setKey = (wiki: string) => `wi-tagger-set:${wiki}`;
export const loadSet = (wiki: string): TagSet => cleanSet(readStore<unknown>(setKey(wiki), null));
export const storeSet = (wiki: string, set: TagSet) => writeStore(setKey(wiki), set);

export type Outcome = 'saved' | 'unchanged' | 'skipped' | 'error';

export function useRun() {
  const state = reactive({ running: false, paused: false, stopping: false, done: 0, total: 0, current: '', saved: 0, unchanged: 0, skipped: 0, error: 0 });
  let wake: (() => void) | null = null;
  const progress = computed(() => (state.total ? Math.round((state.done / state.total) * 100) : 0));
  const release = () => { const w = wake; wake = null; if (w) w(); };
  return {
    state,
    progress,
    begin(total: number) { Object.assign(state, { running: true, paused: false, stopping: false, done: 0, total, current: '', saved: 0, unchanged: 0, skipped: 0, error: 0 }); },
    count(o: Outcome) { state[o]++; },
    step(title: string) { state.current = title; },
    advance() { state.done++; },
    async gate(): Promise<boolean> {
      while (state.paused && !state.stopping) await new Promise<void>((r) => { wake = r; });
      return !state.stopping;
    },
    async wait(ms: number): Promise<void> {
      const until = Date.now() + ms;
      while (Date.now() < until && !state.stopping) await new Promise((r) => setTimeout(r, Math.min(250, until - Date.now())));
    },
    pause() { state.paused = true; },
    resume() { state.paused = false; release(); },
    stop() { state.stopping = true; state.paused = false; release(); },
    end() { Object.assign(state, { running: false, paused: false, stopping: false, current: '' }); },
  };
}

export type Run = ReturnType<typeof useRun>;
