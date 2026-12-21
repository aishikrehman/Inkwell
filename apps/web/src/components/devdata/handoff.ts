import { readStore, writeStore } from '@/lib/store';

export interface Handoff { wiki: string; titles: string[]; from: string; at: number }

const KEY = 'wi-handoff';
const MAX_AGE = 60 * 60_000;

export function sendHandoff(h: Omit<Handoff, 'at'>): void {
  writeStore(KEY, { ...h, titles: h.titles.slice(0, 5000), at: Date.now() });
}

export function takeHandoff(): Handoff | null {
  const h = readStore<Handoff | null>(KEY, null);
  if (!h || !Array.isArray(h.titles) || Date.now() - (h.at || 0) > MAX_AGE) return null;
  writeStore(KEY, null);
  return h;
}

export function download(name: string, text: string, type = 'text/plain'): void {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
