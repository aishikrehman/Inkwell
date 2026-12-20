import { computed, reactive } from 'vue';

export type Mode = 'dab' | 'dup';

export interface LinkOccurrence {
  id: number;
  start: number;
  end: number;
  raw: string;
  target: string;
  label: string | null;
  key: string;
  section: string;
  before: string;
  after: string;
  dab?: string;
  first?: number;
}

export interface Analysis {
  mode: Mode;
  title: string;
  revid: number;
  timestamp: string;
  text: string;
  links: LinkOccurrence[];
  dabs?: string[];
  hidden?: string[];
  firsts?: LinkOccurrence[];
}

export interface DabOption { target: string; description: string; missing: boolean; disambig: boolean; redirect: boolean }
export interface Applied { text: string; applied: number; retargeted: number; unlinked: number; skipped: number }
export interface Saved { revid: number | null; nochange: boolean; title: string; summary: string }

export type ItemState = 'pending' | 'saved' | 'nochange' | 'skipped' | 'error';
export interface Item { title: string; state: ItemState; message: string; revid: number | null }

export interface Choice { value: string; other: string }

export function choiceOf(c: Choice): { action: 'keep' | 'unlink' | 'retarget'; to?: string } {
  if (c.value === 'unlink') return { action: 'unlink' };
  if (c.value.startsWith('to:')) return { action: 'retarget', to: c.value.slice(3) };
  if (c.value === 'other' && c.other.trim()) return { action: 'retarget', to: c.other.trim() };
  return { action: 'keep' };
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)));

export function useRun() {
  const state = reactive({ running: false, paused: false, stopping: false, done: 0, total: 0, current: '' });
  let wake: (() => void) | null = null;
  const progress = computed(() => (state.total ? Math.round((state.done / state.total) * 100) : 0));
  const gate = async (): Promise<boolean> => {
    while (state.paused && !state.stopping) await new Promise<void>((r) => { wake = r; });
    return !state.stopping;
  };
  return {
    state,
    progress,
    gate,
    begin(total: number) { Object.assign(state, { running: true, paused: false, stopping: false, done: 0, total, current: '' }); },
    async wait(ms: number): Promise<boolean> {
      const until = Date.now() + ms;
      while (Date.now() < until && !state.stopping) await sleep(Math.min(250, until - Date.now()));
      return gate();
    },
    pause() { state.paused = true; },
    resume() { state.paused = false; const w = wake; wake = null; if (w) w(); },
    stop() { state.stopping = true; state.paused = false; const w = wake; wake = null; if (w) w(); },
    end() { Object.assign(state, { running: false, paused: false, stopping: false, current: '' }); },
  };
}
