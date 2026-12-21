import { computed, ref, watch } from 'vue';
import { boot, post } from './api';

export interface CloudDraft { wiki: string; title: string; text: string; revid: number; at: number; deleted: boolean }
interface Row extends CloudDraft { key: string; dirty: boolean; mirrored: boolean }
export type SyncState = 'idle' | 'syncing' | 'offline' | 'local' | 'error';

const DB = 'wi-offline';
const STORE = 'drafts';
const LOCAL_PREFIX = 'wi-wikiedit-draft:';
const BATCH = 50;
const keyOf = (wiki: string, title: string) => `${wiki}|${title.replace(/_/g, ' ').trim()}`;
const sinceKey = (user: number) => `wi-clouddrafts-since:${user}`;

const rows = ref<Row[]>([]);
const state = ref<SyncState>('idle');
const lastSync = ref(0);
const lastError = ref('');

let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  dbp ||= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbp = null; reject(req.error); };
  });
  return dbp;
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const r = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(r ? r.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

const all = async () => ((await tx<Row[]>('readonly', (s) => s.getAll())) || []) as Row[];
const one = async (key: string) => (await tx<Row | undefined>('readonly', (s) => s.get(key))) || null;
const putRows = (list: Row[]) => (list.length ? tx('readwrite', (s) => { for (const r of list) s.put(r); }) : Promise.resolve(undefined));

async function refresh() {
  try {
    rows.value = (await all()).sort((a, b) => b.at - a.at);
  } catch {
    rows.value = [];
  }
}

function readLocal(): Map<string, { wiki: string; title: string; text: string; revid: number; at: number; storageKey: string }> {
  const out = new Map<string, { wiki: string; title: string; text: string; revid: number; at: number; storageKey: string }>();
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k || !k.startsWith(LOCAL_PREFIX)) continue;
    const rest = k.slice(LOCAL_PREFIX.length);
    const c = rest.indexOf(':');
    if (c < 1) continue;
    try {
      const v = JSON.parse(localStorage.getItem(k) || 'null');
      if (!v || typeof v.text !== 'string') continue;
      const wiki = rest.slice(0, c);
      const title = rest.slice(c + 1);
      out.set(keyOf(wiki, title), { wiki, title, text: v.text, revid: Number(v.revid) || 0, at: Number(v.at) || Date.now(), storageKey: k });
    } catch {}
  }
  return out;
}

function writeLocal(r: CloudDraft) {
  try {
    localStorage.setItem(`${LOCAL_PREFIX}${r.wiki}:${r.title}`, JSON.stringify({ text: r.text, revid: r.revid, at: r.at }));
  } catch {}
}

export async function mirrorLocal(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const local = readLocal();
  const stored = new Map((await all()).map((r) => [r.key, r]));
  const changes: Row[] = [];
  for (const [key, l] of local) {
    const r = stored.get(key);
    if (!r || (l.at > r.at && l.text !== r.text)) {
      changes.push({ key, wiki: l.wiki, title: l.title, text: l.text, revid: l.revid, at: l.at, deleted: false, dirty: true, mirrored: true });
    } else if (r.deleted && r.at >= l.at) {
      localStorage.removeItem(l.storageKey);
    } else if (r.at > l.at) {
      writeLocal(r);
      if (!r.mirrored) changes.push({ ...r, mirrored: true });
    } else if (!r.mirrored) {
      changes.push({ ...r, mirrored: true });
    }
  }
  for (const [key, r] of stored) {
    if (local.has(key) || r.deleted) continue;
    if (r.mirrored) changes.push({ ...r, text: '', deleted: true, at: Date.now(), dirty: true });
    else {
      writeLocal(r);
      changes.push({ ...r, mirrored: true });
    }
  }
  await putRows(changes);
  await refresh();
}

export async function syncNow(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  if (!navigator.onLine) { state.value = 'offline'; return; }
  const user = boot.user?.id;
  if (!user) { state.value = 'local'; return; }
  if (state.value === 'syncing') return;
  state.value = 'syncing';
  lastError.value = '';
  try {
    const dirty = (await all()).filter((r) => r.dirty);
    let since = Number(localStorage.getItem(sinceKey(user))) || 0;
    const batches: Row[][] = [];
    for (let i = 0; i < dirty.length; i += BATCH) batches.push(dirty.slice(i, i + BATCH));
    if (!batches.length) batches.push([]);
    for (const batch of batches) {
      const r = await post<{ now: number; drafts: CloudDraft[] }>('/api/clouddrafts/sync', {
        since: since || undefined,
        drafts: batch.map(({ wiki, title, text, revid, at, deleted }) => ({ wiki, title, text, revid, at, deleted })),
      });
      const changes: Row[] = [];
      const sent = new Map(batch.map((b) => [b.key, b]));
      for (const d of r.drafts) {
        const key = keyOf(d.wiki, d.title);
        const cur = await one(key);
        if (!cur || d.at > cur.at) changes.push({ ...d, key, dirty: false, mirrored: false });
        else if (cur.at === d.at && cur.dirty) changes.push({ ...cur, dirty: false });
        sent.delete(key);
      }
      for (const b of sent.values()) {
        const cur = await one(b.key);
        if (cur && cur.at === b.at && cur.dirty) changes.push({ ...cur, dirty: false });
      }
      await putRows(changes);
      since = r.now;
    }
    localStorage.setItem(sinceKey(user), String(since));
    lastSync.value = Date.now();
    state.value = 'idle';
    await mirrorLocal();
  } catch (e) {
    lastError.value = e instanceof Error ? e.message : String(e);
    state.value = navigator.onLine ? 'error' : 'offline';
  }
}

export async function saveDraft(wiki: string, title: string, text: string, revid = 0): Promise<void> {
  const key = keyOf(wiki, title);
  const cur = await one(key);
  await putRows([{ key, wiki, title: title.replace(/_/g, ' ').trim(), text, revid, at: Date.now(), deleted: false, dirty: true, mirrored: cur?.mirrored ?? false }]);
  await refresh();
  schedule();
}

export async function removeDraft(wiki: string, title: string): Promise<void> {
  const key = keyOf(wiki, title);
  const cur = await one(key);
  if (!cur || cur.deleted) return;
  await putRows([{ ...cur, text: '', deleted: true, at: Date.now(), dirty: true }]);
  try { localStorage.removeItem(`${LOCAL_PREFIX}${cur.wiki}:${cur.title}`); } catch {}
  await refresh();
  schedule();
}

export async function getDraft(wiki: string, title: string): Promise<CloudDraft | null> {
  const r = await one(keyOf(wiki, title));
  return r && !r.deleted ? { wiki: r.wiki, title: r.title, text: r.text, revid: r.revid, at: r.at, deleted: false } : null;
}

let timer: ReturnType<typeof setTimeout> | undefined;
function schedule(ms = 1500) {
  clearTimeout(timer);
  timer = setTimeout(() => { void syncNow(); }, ms);
}

let started = false;
export function startDraftSync(every = 30_000): void {
  if (started || typeof window === 'undefined' || typeof indexedDB === 'undefined') return;
  started = true;
  const tick = async () => {
    try {
      await mirrorLocal();
    } catch {}
    await syncNow();
  };
  void tick();
  setInterval(() => { if (document.visibilityState === 'visible') void tick(); }, every);
  window.addEventListener('online', () => { void tick(); });
  window.addEventListener('offline', () => { state.value = 'offline'; });
  window.addEventListener('storage', (e) => { if (e.key?.startsWith(LOCAL_PREFIX)) schedule(500); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void tick(); });
  watch(() => boot.user?.id, (id) => { if (id) void tick(); });
}

export function useCloudDrafts() {
  const drafts = computed(() => rows.value.filter((r) => !r.deleted).map(({ wiki, title, text, revid, at }) => ({ wiki, title, text, revid, at, deleted: false })));
  const pending = computed(() => rows.value.filter((r) => r.dirty).length);
  if (!rows.value.length && typeof indexedDB !== 'undefined') void refresh();
  return {
    drafts,
    pending,
    state: computed(() => state.value),
    lastSync: computed(() => lastSync.value),
    lastError: computed(() => lastError.value),
    save: saveDraft,
    remove: removeDraft,
    get: getDraft,
    sync: syncNow,
    mirror: mirrorLocal,
  };
}
