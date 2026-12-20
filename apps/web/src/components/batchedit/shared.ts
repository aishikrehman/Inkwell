import { computed, reactive } from 'vue';

export type RuleKind = 'plain' | 'regex' | 'dupcats';

export interface Rule {
  name?: string;
  kind: RuleKind;
  find?: string;
  replace?: string;
  flags?: string;
  enabled?: boolean;
  mainOnly?: boolean;
}

export interface RulePack { id: string; name: string; rules: Rule[] }
export interface RuleHit { index: number; name: string; count: number; blocked?: boolean; error?: string }
export interface ApplyResult { text: string; changed: boolean; hits: RuleHit[] }
export interface BatchPage extends ApplyResult { title: string; revid: number; timestamp: string; oldText: string }
export interface Saved { revid: number | null; nochange: boolean; title: string; summary: string }

export type ItemState = 'pending' | 'saved' | 'nochange' | 'skipped' | 'error';
export interface Item { title: string; state: ItemState; message: string; revid: number | null }

export const blankRule = (kind: RuleKind = 'plain'): Rule => ({ kind, name: '', find: '', replace: '', flags: '', enabled: true, mainOnly: false });

export function cleanRules(input: unknown): Rule[] {
  const list = Array.isArray(input) ? input : input && typeof input === 'object' && Array.isArray((input as { rules?: unknown }).rules) ? (input as { rules: unknown[] }).rules : null;
  if (!list) throw new Error('This is not a rule list.');
  return list.slice(0, 100).map((raw) => {
    const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const s = (v: unknown) => (typeof v === 'string' ? v : '');
    return {
      kind: o.kind === 'regex' || o.kind === 'dupcats' ? o.kind : 'plain',
      name: s(o.name),
      find: s(o.find),
      replace: s(o.replace),
      flags: s(o.flags).replace(/[^gimsu]/g, ''),
      enabled: o.enabled !== false,
      mainOnly: o.mainOnly === true,
    } as Rule;
  });
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)));

export function useRun() {
  const state = reactive({ running: false, paused: false, stopping: false, done: 0, total: 0, current: '' });
  let wake: (() => void) | null = null;
  const progress = computed(() => (state.total ? Math.round((state.done / state.total) * 100) : 0));
  return {
    state,
    progress,
    begin(total: number) { Object.assign(state, { running: true, paused: false, stopping: false, done: 0, total, current: '' }); },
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
