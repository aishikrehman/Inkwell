import { computed, onBeforeUnmount, onMounted, reactive, ref, watch, type Ref } from 'vue';
import type { WikiRef } from '@wi/shared';
import { get, post } from '@/lib/api';
import { readStore, writeStore } from '@/lib/store';
import { typing } from '@/components/z/keys';
import { toast } from '@/components/z/toast';
import { diffUrl } from '@/lib/wikis';
import { mergeNames, siteConfigOf } from '@/lib/siteconfig';

export type LogType = 'success' | 'warn' | 'error' | 'info';
export type CatTab = 'sync' | 'edit' | 'bulk' | 'browse';

export interface LogEntry {
  id: number;
  at: number;
  type: LogType;
  tab: CatTab;
  wiki: WikiRef;
  title: string;
  message: string;
  revid: number | null;
  add: string[];
  remove: string[];
}

export type CatOp =
  | { op: 'add'; name: string; sortkey?: string | null }
  | { op: 'remove'; name: string }
  | { op: 'rename'; from: string; to: string }
  | { op: 'sortkey'; name: string; sortkey: string | null };

export interface MissingCategory { sourceCategory: string; qid: string | null; suggested: string }

export interface CategoryAnalysis {
  title: string;
  revid: number;
  redirect: boolean;
  qid: string | null;
  sourceTitle: string | null;
  oldText: string;
  text: string;
  add: string[];
  remove: string[];
  existing: string[];
  extra: string[];
  missing: MissingCategory[];
}

export interface PopulateResult { title: string; qid: string | null; sourceTitle: string | null; add: string[]; present: string[]; truncated: boolean }
export interface Applied { title: string; revid: number; oldText: string; text: string; applied: CatOp[]; skipped: CatOp[]; red?: string[]; keptRed?: string[]; sorted?: boolean; defaultsort?: { from: string | null; to: string | null } | null }
export interface Saved { revid: number | null; nochange: boolean; title: string }
export interface Created { revid: number | null; title: string; qid: string | null; wikidata: 'linked' | 'created' | 'failed'; wikidataError?: string }
export interface CatRedirect { to: string; kind: 'soft' | 'hard' }
export interface CatStatus { name: string; exists: boolean; redirect: CatRedirect | null }
export interface PageCats {
  title: string;
  revid: number;
  text: string;
  inText: { name: string; sortkey: string | null }[];
  other: { name: string; hidden: boolean }[];
  missing: string[];
  keptRed: string[];
  redirects: Record<string, CatRedirect>;
  defaultsort: { word: string; key: string | null };
}
export interface Tidy { sort?: boolean; keepInPlace?: boolean; removeRed?: boolean; defaultsort?: string | null; below?: string[] }
export interface Ns { id: number; name: string }

export const catLog = ref<LogEntry[]>([]);
let nextId = 1;

export function logIt(e: Omit<LogEntry, 'id' | 'at' | 'revid' | 'add' | 'remove'> & Partial<Pick<LogEntry, 'revid' | 'add' | 'remove'>>): void {
  catLog.value.unshift({ id: nextId++, at: Date.now(), revid: null, add: [], remove: [], ...e });
  if (e.type === 'success') toast('success', e.message ? `${e.title}: ${e.message}` : e.title, e.revid ? { href: diffUrl(e.wiki, e.revid), link: 'diff' } : {});
  else if (e.type === 'error') toast('error', e.message ? `${e.title}: ${e.message}` : e.title);
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

export function useNamespaces(wiki: Ref<WikiRef | null>): Ref<Ns[]> {
  const list = ref<Ns[]>([]);
  watch(wiki, async (w) => {
    list.value = [];
    if (!w) return;
    try {
      const r = await get<{ namespaces: Ns[] }>(`/api/namespaces?wiki=${encodeURIComponent(w.dbname)}`);
      if (wiki.value?.dbname === w.dbname) list.value = r.namespaces;
    } catch {}
  }, { immediate: true });
  return list;
}

export function catPrefix(ns: Ns[]): string {
  return ns.find((n) => n.id === 14)?.name || 'Category';
}

export function plain(title: string): string {
  const i = title.indexOf(':');
  return i > 0 ? title.slice(i + 1) : title;
}

export function catLink(prefix: string, name: string): string {
  return `[[:${prefix}:${plain(name)}]]`;
}

export async function applyOps(wiki: WikiRef, title: string, ops: CatOp[], follow = false): Promise<Applied> {
  return post<Applied>('/api/cat/apply', { wiki: wiki.dbname, title, ops, follow });
}

export async function saveText(wiki: WikiRef, title: string, text: string, baseRevid: number, extra: Record<string, unknown>): Promise<Saved> {
  return post<Saved>('/api/save', { wiki: wiki.dbname, title, text, baseRevid, changes: 0, ...extra });
}

export function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export interface BaseSettings { delay: number; confirmOver: number; note: string }

export interface SettingsHandle<T extends BaseSettings> {
  s: T;
  defaults: T;
  presets: Ref<Record<string, T>>;
  presetNames: Ref<string[]>;
  reset: () => void;
  exportJson: () => string;
  importJson: (raw: string) => boolean;
  savePreset: (name: string) => void;
  loadPreset: (name: string) => void;
  deletePreset: (name: string) => void;
}

function merge<T extends object>(defaults: T, given: unknown): T {
  const out = { ...defaults } as Record<string, unknown>;
  if (given && typeof given === 'object') {
    for (const [k, v] of Object.entries(given as Record<string, unknown>)) {
      if (!(k in out)) continue;
      const d = out[k];
      if (Array.isArray(d) ? Array.isArray(v) : typeof d === typeof v) out[k] = v;
    }
  }
  return out as T;
}

export function useSettings<T extends BaseSettings>(tab: CatTab, defaults: T): SettingsHandle<T> {
  const key = `wi-kitcat:${tab}`;
  const pkey = `wi-kitcat-presets:${tab}`;
  const s = reactive(merge(defaults, readStore(key, {}))) as T;
  watch(s, (v) => writeStore(key, v), { deep: true });
  const presets = ref(readStore<Record<string, T>>(pkey, {})) as Ref<Record<string, T>>;
  watch(presets, (v) => writeStore(pkey, v), { deep: true });
  const assign = (v: T) => Object.assign(s, JSON.parse(JSON.stringify(v)));
  return {
    s,
    defaults,
    presets,
    presetNames: computed(() => Object.keys(presets.value).sort((a, b) => a.localeCompare(b))),
    reset: () => assign(defaults),
    exportJson: () => JSON.stringify({ tool: 'kitCat', tab, settings: s, presets: presets.value }, null, 2),
    importJson: (raw: string) => {
      try {
        const j = JSON.parse(raw);
        const settings = j && typeof j === 'object' && 'settings' in j ? j.settings : j;
        assign(merge(defaults, settings));
        if (j && typeof j.presets === 'object' && j.presets) {
          for (const [n, p] of Object.entries(j.presets)) presets.value[n] = merge(defaults, p);
        }
        return true;
      } catch {
        return false;
      }
    },
    savePreset: (name: string) => { const n = name.trim(); if (n) presets.value[n] = merge(defaults, JSON.parse(JSON.stringify(s))); },
    loadPreset: (name: string) => { const p = presets.value[name]; if (p) assign(merge(defaults, p)); },
    deletePreset: (name: string) => { delete presets.value[name]; },
  };
}

export type Outcome = 'saved' | 'unchanged' | 'skipped' | 'error';

export function useBatch() {
  const state = reactive({ running: false, paused: false, stopping: false, done: 0, total: 0, current: '', saved: 0, unchanged: 0, skipped: 0, error: 0 });
  let wake: (() => void) | null = null;
  const progress = computed(() => (state.total ? Math.round((state.done / state.total) * 100) : 0));
  return {
    state,
    progress,
    begin(total: number) {
      Object.assign(state, { running: true, paused: false, stopping: false, done: 0, total, current: '', saved: 0, unchanged: 0, skipped: 0, error: 0 });
    },
    count(o: Outcome) { state[o]++; },
    step(title: string) { state.current = title; },
    advance() { state.done++; },
    grow(n: number) { state.total += n; },
    async gate(): Promise<boolean> {
      while (state.paused && !state.stopping) await new Promise<void>((r) => { wake = r; });
      return !state.stopping;
    },
    pause() { state.paused = true; },
    resume() { state.paused = false; const w = wake; wake = null; if (w) w(); },
    stop() { state.stopping = true; state.paused = false; const w = wake; wake = null; if (w) w(); },
    end() { state.running = false; state.paused = false; state.stopping = false; state.current = ''; },
  };
}

export type Batch = ReturnType<typeof useBatch>;

export function useShortcuts(map: Record<string, () => void>, active: () => boolean): void {
  const onKey = (e: KeyboardEvent) => {
    if (!active() || e.ctrlKey || e.metaKey || e.repeat) return;
    const plainKey = !e.altKey && !e.shiftKey && !typing(e) && !document.querySelector('dialog[open]');
    if (!plainKey && !(e.altKey && e.shiftKey)) return;
    const fn = map[e.code.replace(/^Key/, '').toLowerCase()];
    if (fn) {
      e.preventDefault();
      fn();
    }
  };
  onMounted(() => window.addEventListener('keydown', onKey));
  onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
}

export async function applyTidy(wiki: WikiRef, title: string, ops: CatOp[], tidy: Tidy | null, follow = false): Promise<Applied> {
  return post<Applied>('/api/cat/apply', { wiki: wiki.dbname, title, ops, tidy, follow });
}

export async function saveCat(wiki: WikiRef, title: string, text: string, baseRevid: number, extra: { summary?: string; minor?: boolean; kind: string; detail: string; note?: string }): Promise<Saved> {
  return post<Saved>('/api/cat/save', { wiki: wiki.dbname, title, text, baseRevid, changes: 1, ...extra });
}

export async function catStatus(wiki: WikiRef, names: string[]): Promise<Map<string, CatStatus>> {
  if (!names.length) return new Map();
  const r = await post<{ items: CatStatus[] }>('/api/cat/status', { wiki: wiki.dbname, names });
  return new Map(r.items.map((i) => [i.name, i]));
}

export function useBelow(wiki: Ref<WikiRef | null>): Ref<string> {
  const text = ref('');
  const key = () => `wi-kitcat-below:${wiki.value?.dbname || ''}`;
  watch(wiki, () => { text.value = readStore<string>(key(), ''); }, { immediate: true });
  watch(text, (v) => { if (wiki.value) writeStore(key(), v); });
  return text;
}

export function belowList(text: string, wiki?: string | null): string[] {
  return mergeNames(siteConfigOf(wiki)?.belowCategories, siteConfigOf(wiki)?.stubTemplates, text.split(/[,\n]/));
}

export function siteBelow(wiki?: string | null): string[] {
  const c = siteConfigOf(wiki);
  return c ? mergeNames(c.belowCategories, c.stubTemplates) : [];
}

export interface PlanItem { title: string; revid: number; oldText: string; text: string; detail: string; notes: string[]; on: boolean; diff: string | null; state: 'ready' | 'saved' | 'unchanged' | 'error'; error?: string; add: string[]; remove: string[] }

export function tidyDetail(prefix: string, a: Applied): string[] {
  const out: string[] = [];
  for (const r of a.red || []) out.push(`−${catLink(prefix, r)}`);
  if (a.defaultsort) out.push(a.defaultsort.to === null ? `−DEFAULTSORT` : `DEFAULTSORT: ${a.defaultsort.to}`);
  if (a.sorted) out.push('⇅');
  return out;
}

export function opsDetail(prefix: string, ops: CatOp[]): string[] {
  return ops.map((o) => {
    if (o.op === 'add') return `+${catLink(prefix, o.name)}`;
    if (o.op === 'remove') return `−${catLink(prefix, o.name)}`;
    if (o.op === 'rename') return `${catLink(prefix, o.from)} → ${catLink(prefix, o.to)}`;
    return `${catLink(prefix, o.name)} (${o.sortkey === null ? '−' : o.sortkey})`;
  });
}

export function parseCommands(text: string): { ops: CatOp[]; bad: string[] } {
  const ops: CatOp[] = [];
  const bad: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const move = line.split(/\s*(?:→|->)\s*/);
    if (move.length === 2 && move[0] && move[1]) { ops.push({ op: 'rename', from: move[0].replace(/^[+-]\s*/, ''), to: move[1] }); continue; }
    if (move.length > 2) { bad.push(line); continue; }
    const sign = line[0] === '+' || line[0] === '-' || line[0] === '−' ? line[0] : '';
    const body = (sign ? line.slice(1) : line).trim();
    const bar = body.indexOf('|');
    const name = (bar === -1 ? body : body.slice(0, bar)).trim();
    const key = bar === -1 ? null : body.slice(bar + 1).trim();
    if (!name) { bad.push(line); continue; }
    if (sign === '-' || sign === '−') ops.push({ op: 'remove', name });
    else if (!sign && key !== null) ops.push({ op: 'sortkey', name, sortkey: key || null });
    else ops.push({ op: 'add', name, sortkey: key || null });
  }
  return { ops, bad };
}

export async function buildPlan(wiki: WikiRef, titles: string[], ops: CatOp[], tidy: Tidy | null, batch: Batch, prefix: string, onItem: (i: PlanItem) => void): Promise<void> {
  batch.begin(titles.length);
  for (const title of titles) {
    if (!(await batch.gate())) break;
    batch.step(title);
    try {
      const ap = await applyTidy(wiki, title, ops, tidy);
      const parts = [...opsDetail(prefix, ap.applied), ...tidyDetail(prefix, ap)];
      const notes: string[] = [];
      if (ap.keptRed?.length) notes.push(`keptRed:${ap.keptRed.join(', ')}`);
      const changed = ap.text !== ap.oldText;
      if (!changed) batch.count('unchanged');
      if (changed) {
        onItem({
          title: ap.title, revid: ap.revid, oldText: ap.oldText, text: ap.text, detail: parts.join(', '), notes, on: true, diff: null, state: 'ready',
          add: ap.applied.flatMap((o) => (o.op === 'add' ? [o.name] : o.op === 'rename' ? [o.to] : [])),
          remove: [...ap.applied.flatMap((o) => (o.op === 'remove' ? [o.name] : o.op === 'rename' ? [o.from] : [])), ...(ap.red || [])],
        });
      }
    } catch (e) {
      batch.count('error');
      onItem({ title, revid: 0, oldText: '', text: '', detail: '', notes: [], on: false, diff: null, state: 'error', error: e instanceof Error ? e.message : String(e), add: [], remove: [] });
    }
    batch.advance();
  }
  batch.end();
}
