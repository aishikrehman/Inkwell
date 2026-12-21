import { ref, watch } from 'vue';

const PIN_KEY = 'wi-pinned-tools';
const RECENT_KEY = 'wi-recent-tools';

function read(key: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function keep(key: string, v: string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {}
}

export const pinned = ref<string[]>(read(PIN_KEY));
export const recent = ref<string[]>(read(RECENT_KEY));
watch(pinned, (v) => keep(PIN_KEY, v), { deep: true });
watch(recent, (v) => keep(RECENT_KEY, v), { deep: true });

export function togglePin(id: string): void {
  pinned.value = pinned.value.includes(id) ? pinned.value.filter((x) => x !== id) : [id, ...pinned.value];
}

export function noteVisit(id: string): void {
  recent.value = [id, ...recent.value.filter((x) => x !== id)].slice(0, 12);
}

export interface ToolStats { edits: number; changes: number; editors: number; wikis: number }
export const toolStats = ref<Record<string, ToolStats>>({});
let loading: Promise<void> | null = null;
export function loadToolStats(): Promise<void> {
  return (loading ||= fetch('/api/stats/tools')
    .then((r) => (r.ok ? r.json() : { tools: {} }))
    .then((d: { tools?: Record<string, ToolStats> }) => { toolStats.value = d.tools || {}; })
    .catch(() => {}));
}

export function compact(n: number, lang: string): string {
  return new Intl.NumberFormat(lang, { notation: 'compact', maximumFractionDigits: 1 }).format(n);
}
