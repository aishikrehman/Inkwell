import { ref } from 'vue';
import { readStore, writeStore } from './store';

export interface RecentPage { wiki: string; title: string; at: number }

const KEY = 'wi-recent-pages';
const MAX = 20;

export const recentPages = ref<RecentPage[]>(readStore<RecentPage[]>(KEY, []).filter((x) => x && typeof x.wiki === 'string' && typeof x.title === 'string'));

export function rememberPage(wiki: string, title: string): void {
  const w = wiki.trim();
  const tt = title.trim();
  if (!w || !tt) return;
  const next = [{ wiki: w, title: tt, at: Date.now() }, ...recentPages.value.filter((x) => !(x.wiki === w && x.title === tt))].slice(0, MAX);
  recentPages.value = next;
  writeStore(KEY, next);
}

export function forgetPages(): void {
  recentPages.value = [];
  writeStore(KEY, []);
}
