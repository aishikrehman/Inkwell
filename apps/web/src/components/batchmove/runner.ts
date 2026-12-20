import { computed, reactive, ref, watch, type Ref } from 'vue';
import { get } from '@/lib/api';
import { boot } from '@/lib/api';
import { sleep } from '@/lib/settings';

export interface Rights { name: string; rights: string[]; canMove: boolean; canSuppress: boolean; canMoveSubpages: boolean }

export function useRunner() {
  const run = reactive({ running: false, paused: false, stopping: false, done: 0, total: 0, current: '' });
  let wake: (() => void) | null = null;
  const progress = computed(() => (run.total ? Math.round((run.done / run.total) * 100) : 0));
  async function gate(): Promise<boolean> {
    while (run.paused && !run.stopping) await new Promise<void>((r) => { wake = r; });
    return !run.stopping;
  }
  async function wait(seconds: number) {
    const end = Date.now() + Math.max(0, seconds) * 1000;
    while (Date.now() < end && !run.stopping) await sleep(Math.min(250, end - Date.now()));
  }
  const release = () => { const w = wake; wake = null; if (w) w(); };
  const pause = () => { run.paused = true; };
  const resume = () => { run.paused = false; release(); };
  const stop = () => { run.stopping = true; run.paused = false; release(); };
  async function each<T>(list: T[], delay: () => number, label: (x: T) => string, fn: (x: T) => Promise<boolean>) {
    if (run.running || !list.length) return;
    Object.assign(run, { running: true, paused: false, stopping: false, done: 0, total: list.length, current: '' });
    try {
      for (let i = 0; i < list.length; i++) {
        if (!(await gate())) break;
        run.current = label(list[i]);
        const wrote = await fn(list[i]);
        run.done++;
        if (wrote && i < list.length - 1) await wait(delay());
      }
    } finally {
      Object.assign(run, { running: false, paused: false, stopping: false, current: '' });
    }
  }
  return { run, progress, pause, resume, stop, each };
}

export function useRights(path: string, wiki: Ref<string>) {
  const rights = ref<Rights | null>(null);
  const error = ref('');
  async function load() {
    rights.value = null;
    error.value = '';
    if (!boot.user || !wiki.value) return;
    try {
      rights.value = await get<Rights>(`${path}?wiki=${encodeURIComponent(wiki.value)}`);
    } catch (e) {
      error.value = e instanceof Error ? e.message : String(e);
    }
  }
  watch([wiki, () => boot.user], load, { immediate: true });
  return { rights, error, load };
}
