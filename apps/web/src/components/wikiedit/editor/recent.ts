import { ref } from 'vue';

const KEY = 'wi:wikiedit:recentCommands';
const MAX = 8;

function load(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, MAX) : [];
  } catch { return []; }
}

export const recentCommands = ref<string[]>(load());

export function rememberCommand(id: string) {
  recentCommands.value = [id, ...recentCommands.value.filter((x) => x !== id)].slice(0, MAX);
  try { localStorage.setItem(KEY, JSON.stringify(recentCommands.value)); } catch {}
}

export function recentBoost(id: string): number {
  const i = recentCommands.value.indexOf(id);
  return i < 0 ? 0 : MAX - i;
}
