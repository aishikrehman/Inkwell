import { reactive, ref, watch } from 'vue';
import { readStore, writeStore } from '@/lib/store';

export type StepTool = 'linkfixer' | 'kitcat' | 'reffill' | 'tagger' | 'batchedit' | 'translate' | 'fileusage' | 'redirects';
export interface Step { tool: StepTool; options: Record<string, unknown>; enabled?: boolean; label?: string }
export interface Recipe { id: string; name: string; description?: string; steps: Step[] }
export interface Change { kind: string; from: string; to: string; label?: string }
export interface StepResult { index: number; tool: StepTool; label?: string; skipped: boolean; changed: boolean; changes: Change[]; notes: string[]; summary: string; error: string | null; code: string | null }
export interface RunResult { recipe: string; title: string; revid: number; oldText: string; text: string; changed: boolean; changes: number; steps: StepResult[]; summary: string; notes: string[]; diff: string }
export interface Item { title: string; state: 'waiting' | 'ready' | 'unchanged' | 'saved' | 'error'; on: boolean; result: RunResult | null; error: string; revid: number | null }
export interface Saved { revid: number | null; nochange: boolean; title: string; summary: string }

export const TOOLS: { id: StepTool; label: string; icon: string; source?: boolean }[] = [
  { id: 'linkfixer', label: 'Link Fixer', icon: 'link', source: true },
  { id: 'kitcat', label: 'Categories', icon: 'category' },
  { id: 'reffill', label: 'Fill references', icon: 'quote' },
  { id: 'tagger', label: 'Maintenance tags', icon: 'tags' },
  { id: 'batchedit', label: 'Find & replace rules', icon: 'replace' },
  { id: 'translate', label: 'Translate', icon: 'language', source: true },
  { id: 'fileusage', label: 'Replace file', icon: 'photo' },
  { id: 'redirects', label: 'Bypass redirects', icon: 'arrow-forward' },
];

export const toolOf = (id: string): { label: string; icon: string; source?: boolean } => TOOLS.find((x) => x.id === id) || { label: id, icon: 'tool' };

export const DEFAULT_OPTIONS: Record<StepTool, () => Record<string, unknown>> = {
  linkfixer: () => ({}),
  kitcat: () => ({ tidy: { sort: true } }),
  reffill: () => ({}),
  tagger: () => ({ add: [] }),
  batchedit: () => ({ pack: 'typography' }),
  translate: () => ({ engine: 'mint' }),
  fileusage: () => ({ from: '', to: '' }),
  redirects: () => ({}),
};

const KEY = 'wi-recipes:list';
const CURRENT = 'wi-recipes:current';
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export function slug(name: string): string {
  return name.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'recipe';
}

export const recipes = ref<Recipe[]>(readStore<Recipe[]>(KEY, []));
watch(recipes, (v) => writeStore(KEY, v), { deep: true });
export const currentId = ref<string>(readStore<string>(CURRENT, ''));
watch(currentId, (v) => writeStore(CURRENT, v));

export function uniqueId(base: string, skip?: Recipe): string {
  const taken = new Set(recipes.value.filter((r) => r !== skip).map((r) => r.id));
  let id = slug(base);
  for (let i = 2; taken.has(id); i++) id = `${slug(base)}-${i}`;
  return id;
}

export function addRecipes(list: Recipe[], replace = false): number {
  let n = 0;
  for (const r of list) {
    const copy = clone(r);
    const same = recipes.value.findIndex((x) => x.id === copy.id);
    if (same >= 0 && replace) recipes.value.splice(same, 1, copy);
    else {
      copy.id = uniqueId(copy.id || copy.name);
      recipes.value.push(copy);
    }
    n++;
  }
  return n;
}

export function exportJson(list: Recipe[]): string {
  return JSON.stringify({ recipes: list.map(({ id, name, description, steps }) => ({ id, name, ...(description && { description }), steps })) }, null, 2);
}

export function parseJson(raw: string): Recipe[] {
  const data = JSON.parse(raw) as unknown;
  const o = data as Record<string, unknown>;
  const list = Array.isArray(data) ? data : o && Array.isArray(o.recipes) ? o.recipes : o && Array.isArray(o.steps) ? [o] : null;
  if (!list) throw new Error('Give a list of recipes, or an object with a "recipes" list.');
  return (list as Recipe[]).filter((r) => r && typeof r.name === 'string' && Array.isArray(r.steps)).map((r) => ({ id: r.id || slug(r.name), name: r.name, ...(r.description && { description: r.description }), steps: r.steps.map((s) => ({ ...s, options: s.options || {} })) }));
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

export function useRun() {
  const state = reactive({ running: false, paused: false, stopping: false, done: 0, total: 0, current: '', saved: 0, unchanged: 0, skipped: 0, error: 0 });
  let wake: (() => void) | null = null;
  return {
    state,
    begin(total: number) { Object.assign(state, { running: true, paused: false, stopping: false, done: 0, total, current: '', saved: 0, unchanged: 0, skipped: 0, error: 0 }); },
    async gate(): Promise<boolean> {
      while (state.paused && !state.stopping) await new Promise<void>((r) => { wake = r; });
      return !state.stopping;
    },
    async wait(ms: number): Promise<boolean> {
      const until = Date.now() + ms;
      while (Date.now() < until && !state.stopping) await sleep(Math.min(250, until - Date.now()));
      return this.gate();
    },
    pause() { state.paused = true; },
    resume() { state.paused = false; const w = wake; wake = null; if (w) w(); },
    stop() { state.stopping = true; state.paused = false; const w = wake; wake = null; if (w) w(); },
    end() { Object.assign(state, { running: false, paused: false, stopping: false, current: '' }); },
  };
}
export type Run = ReturnType<typeof useRun>;
