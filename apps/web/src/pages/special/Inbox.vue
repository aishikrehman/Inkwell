<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { boot, get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import LoginCard from '@/components/LoginCard.vue';
import ZModal from '@/components/z/ZModal.vue';
import { toast } from '@/components/z/toast';
import InboxRow from '@/components/inbox/InboxRow.vue';
import { fromNote, fromWatch, type InboxData, type Item } from '@/components/inbox/shared';
import { hostOf, num, shortTime } from '@/components/me/shared';

type Tab = 'all' | 'unread' | 'mentions' | 'thanks' | 'watch' | 'snoozed';
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'all', label: 'All', icon: 'inbox' },
  { id: 'unread', label: 'Unread', icon: 'mail' },
  { id: 'mentions', label: 'Mentions', icon: 'at' },
  { id: 'thanks', label: 'Thanks', icon: 'heart' },
  { id: 'watch', label: 'Watchlist', icon: 'eye' },
  { id: 'snoozed', label: 'Snoozed', icon: 'clock-pause' },
];

const KEY = 'wi-inbox:view';
const view = ref(readStore<{ tab: Tab; hours: number; wiki: string }>(KEY, { tab: 'all', hours: 72, wiki: '' }));
watch(view, (v) => writeStore(KEY, v), { deep: true });

const data = ref<InboxData | null>(null);
const loading = ref(false);
const error = ref('');
const loadedAt = ref<Date | null>(null);
const query = ref('');
const busyKeys = ref(new Set<string>());
const snoozes = ref<Record<string, string>>({});
const now = ref(Date.now());
const editingWikis = ref(false);
const pickedWikis = ref<string[]>([]);
const savingWikis = ref(false);
const confirmAll = ref(false);

async function load() {
  if (!boot.user || loading.value) return;
  loading.value = true;
  error.value = '';
  try {
    const r = await get<InboxData>(`/api/inbox?hours=${view.value.hours}`);
    data.value = r;
    snoozes.value = { ...r.snoozes };
    loadedAt.value = new Date();
    now.value = Date.now();
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.value = false;
  }
}

const items = computed<Item[]>(() => {
  const d = data.value;
  if (!d) return [];
  return [...d.notes.map(fromNote), ...d.watch.map(fromWatch)].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
});
const snoozedUntil = (i: Item) => {
  const u = snoozes.value[i.key];
  return u && Date.parse(u) > now.value ? u : null;
};
const wikis = computed(() => [...new Set(items.value.map((i) => i.wiki))].sort());
const filtered = computed(() => {
  const q = query.value.trim().toLowerCase();
  return items.value.filter((i) => (!view.value.wiki || i.wiki === view.value.wiki) && (!q || `${i.title} ${i.text} ${i.agent}`.toLowerCase().includes(q)));
});
const byTab = computed<Record<Tab, Item[]>>(() => {
  const active = filtered.value.filter((i) => !snoozedUntil(i));
  return {
    all: active,
    unread: active.filter((i) => !i.read),
    mentions: active.filter((i) => i.kind === 'mention' || i.kind === 'talk'),
    thanks: active.filter((i) => i.kind === 'thanks'),
    watch: active.filter((i) => i.source === 'watch'),
    snoozed: filtered.value.filter((i) => snoozedUntil(i)).sort((a, b) => Date.parse(snoozedUntil(a)!) - Date.parse(snoozedUntil(b)!)),
  };
});
const list = computed(() => byTab.value[view.value.tab]);
const unreadNotes = computed(() => (data.value?.notes || []).filter((n) => !n.read && (!view.value.wiki || n.wiki === view.value.wiki)));

function mark(key: string, on: boolean) {
  const s = new Set(busyKeys.value);
  if (on) s.add(key); else s.delete(key);
  busyKeys.value = s;
}

async function read(i: Item) {
  if (i.read || busyKeys.value.has(i.key)) return;
  mark(i.key, true);
  try {
    if (i.source === 'note') await post('/api/inbox/read', { wiki: i.wiki, ids: [i.noteId] });
    else await post('/api/inbox/seen', { wiki: i.wiki, titles: [i.page] });
    const d = data.value!;
    if (i.source === 'note') d.notes = d.notes.map((n) => (n.key === i.key ? { ...n, read: true } : n));
    else d.watch = d.watch.map((w) => (w.wiki === i.wiki && w.title === i.page ? { ...w, unread: false } : w));
  } catch (e) {
    toast('error', errText(e));
  } finally {
    mark(i.key, false);
  }
}

async function readAll() {
  confirmAll.value = false;
  const byWiki = [...new Set(unreadNotes.value.map((n) => n.wiki))];
  let failed = 0;
  for (const wiki of byWiki) {
    try {
      await post('/api/inbox/read', { wiki, all: true });
      if (data.value) data.value.notes = data.value.notes.map((n) => (n.wiki === wiki ? { ...n, read: true } : n));
    } catch {
      failed++;
    }
  }
  toast(failed ? 'error' : 'success', failed ? t('Could not mark {n} wikis as read.', { n: failed }) : t('All marked as read.'));
}

async function snooze(i: Item, until: string | null) {
  const before = snoozes.value[i.key];
  const next = { ...snoozes.value };
  if (until) next[i.key] = until; else delete next[i.key];
  snoozes.value = next;
  try {
    await post('/api/inbox/snooze', { key: i.key, until });
    toast('success', until ? t('Snoozed until {time}', { time: new Date(until).toLocaleString() }) : t('Back in your inbox.'));
  } catch (e) {
    const undo = { ...snoozes.value };
    if (before) undo[i.key] = before; else delete undo[i.key];
    snoozes.value = undo;
    toast('error', errText(e));
  }
}

function openWikis() {
  pickedWikis.value = [...(data.value?.watchWikis || [])];
  editingWikis.value = true;
}
function toggleWiki(w: string) {
  pickedWikis.value = pickedWikis.value.includes(w) ? pickedWikis.value.filter((x) => x !== w) : [...pickedWikis.value, w].slice(0, 15);
}
async function saveWikis() {
  savingWikis.value = true;
  try {
    await post('/api/inbox/wikis', { wikis: pickedWikis.value });
    editingWikis.value = false;
    await load();
  } catch (e) {
    toast('error', errText(e));
  } finally {
    savingWikis.value = false;
  }
}

const errorsShown = computed(() => data.value?.errors || []);
const emptyText = computed(() => ({
  all: 'You are all caught up.',
  unread: 'Nothing unread.',
  mentions: 'No mentions or talk page messages.',
  thanks: 'No thanks yet.',
  watch: 'No changes to your watched pages in this time.',
  snoozed: 'Nothing snoozed.',
}[view.value.tab]));

let timer: number | undefined;
let clock: number | undefined;
onMounted(() => {
  void load();
  timer = window.setInterval(() => { if (!document.hidden) void load(); }, 3 * 60_000);
  clock = window.setInterval(() => { now.value = Date.now(); }, 30_000);
});
onBeforeUnmount(() => { window.clearInterval(timer); window.clearInterval(clock); });
watch(() => boot.user, () => load());
watch(() => view.value.hours, () => load());
</script>

<template>
  <LoginCard v-if="!boot.user" :what="t('Log in to see notifications and watchlists from all your wikis.')" />
  <div v-else class="wi-tool wi-inbox" data-wm="blue">
    <div class="row g-3">
      <div class="col-12 col-xl-3 wi-col">
        <div class="card">
          <div class="card-body wi-ib-side">
            <nav class="wi-ib-tabs" :aria-label="t('Inbox')">
              <button v-for="x in TABS" :key="x.id" type="button" class="wi-ib-tab" :class="{ 'is-on': view.tab === x.id }" :aria-current="view.tab === x.id ? 'page' : undefined" @click="view.tab = x.id">
                <i :class="`ti ti-${x.icon}`" aria-hidden="true"></i><span>{{ t(x.label) }}</span>
                <span class="wi-ib-n" :class="{ 'is-hot': x.id !== 'snoozed' && byTab[x.id].some((i) => !i.read) }">{{ num(byTab[x.id].length) }}</span>
              </button>
            </nav>
          </div>
        </div>
        <div class="card">
          <div class="card-header">
            <h3 class="card-title"><i class="ti ti-eye me-2"></i>{{ t('Watchlists') }}</h3>
            <button v-if="!editingWikis" type="button" class="btn btn-sm ms-auto" @click="openWikis"><i class="ti ti-pencil me-1"></i>{{ t('Change') }}</button>
          </div>
          <div class="card-body">
            <template v-if="!editingWikis">
              <div class="wi-ib-chips">
                <span v-for="w in data?.watchWikis || []" :key="w" class="badge bg-secondary-lt">{{ w }}</span>
              </div>
              <label class="form-label mt-3 mb-1" for="wi-ib-hours">{{ t('Changes from the last') }}</label>
              <select id="wi-ib-hours" v-model.number="view.hours" class="form-select">
                <option :value="24">{{ t('24 hours') }}</option>
                <option :value="72">{{ t('3 days') }}</option>
                <option :value="168">{{ t('7 days') }}</option>
                <option :value="720">{{ t('30 days') }}</option>
              </select>
            </template>
            <template v-else>
              <p class="wi-hint mb-2">{{ t('{n} chosen', { n: pickedWikis.length }) }}</p>
              <div class="wi-ib-pick">
                <button v-for="a in (data?.accounts || []).slice(0, 80)" :key="a.wiki" type="button" class="btn btn-sm" :class="pickedWikis.includes(a.wiki) ? 'btn-primary' : ''" :aria-pressed="pickedWikis.includes(a.wiki)" @click="toggleWiki(a.wiki)">
                  <i v-if="pickedWikis.includes(a.wiki)" class="ti ti-check me-1"></i>{{ hostOf(a.url) }}
                </button>
              </div>
              <div class="wi-actions mb-0">
                <button type="button" class="btn btn-primary" :disabled="savingWikis || !pickedWikis.length" @click="saveWikis"><i class="ti ti-device-floppy me-1"></i>{{ t('Save') }}</button>
                <button type="button" class="btn" @click="editingWikis = false">{{ t('Cancel') }}</button>
              </div>
            </template>
          </div>
        </div>
      </div>

      <div class="col-12 col-xl-9 wi-col">
        <div class="card">
          <div class="card-header wi-ib-bar">
            <div class="input-icon wi-ib-search">
              <span class="input-icon-addon"><i class="ti ti-search"></i></span>
              <input v-model="query" type="search" class="form-control" :placeholder="t('Search')" :aria-label="t('Search')" />
            </div>
            <select v-model="view.wiki" class="form-select wi-ib-wiki" :aria-label="t('Wiki')">
              <option value="">{{ t('All wikis') }}</option>
              <option v-for="w in wikis" :key="w" :value="w">{{ w }}</option>
            </select>
            <div class="btn-list ms-auto">
              <button type="button" class="btn" :disabled="!unreadNotes.length" @click="confirmAll = true"><i class="ti ti-checks me-1"></i>{{ t('Mark all read') }}</button>
              <button type="button" class="btn" :disabled="loading" @click="load"><i class="ti ti-refresh me-1" :class="{ 'wi-spin': loading }"></i>{{ t('Refresh') }}</button>
            </div>
          </div>
          <div v-if="error || errorsShown.length" class="card-body pb-0">
            <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
            <p v-for="e in errorsShown" :key="`${e.wiki}${e.message}`" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span><b>{{ e.wiki }}</b>: {{ t(e.message) }}</span></p>
          </div>
          <p v-if="loading && !data" class="card-body wi-hint m-0"><i class="ti ti-loader-2 wi-spin me-1"></i>{{ t('Loading…') }}</p>
          <div v-else-if="!list.length" class="empty">
            <div class="empty-icon"><i class="ti ti-mood-smile"></i></div>
            <p class="empty-title">{{ t(emptyText) }}</p>
          </div>
          <ul v-else class="wi-ib-list">
            <InboxRow
              v-for="i in list.slice(0, 300)"
              :key="i.key"
              :item="i"
              :snoozed="snoozedUntil(i)"
              :busy="busyKeys.has(i.key)"
              @read="read(i)"
              @snooze="(u) => snooze(i, u)"
              @wake="snooze(i, null)"
            />
          </ul>
          <div v-if="loadedAt" class="card-footer wi-hint small">{{ t('Updated {time}', { time: shortTime(loadedAt.toISOString()) }) }}</div>
        </div>
      </div>
    </div>
    <ZModal v-model:open="confirmAll" :title="t('Mark all as read?')" :primary="t('Mark all read')" icon="checks" @primary="readAll">
      <p class="mb-0">{{ t('{n} unread notifications on {w} wikis.', { n: unreadNotes.length, w: new Set(unreadNotes.map((n) => n.wiki)).size }) }}</p>
    </ZModal>
  </div>
</template>

<style scoped>
.wi-ib-side { padding: .5rem; }
.wi-ib-tabs { display: flex; flex-direction: column; gap: .15rem; }
.wi-ib-tab { display: flex; align-items: center; gap: .6rem; min-height: 42px; padding: .4rem .75rem; border: 0; border-radius: .6rem; background: none; color: var(--z-fg); font: inherit; text-align: start; cursor: pointer; }
.wi-ib-tab:hover { background: var(--z-hover); }
.wi-ib-tab:focus-visible { outline: 2px solid var(--wm-blue); outline-offset: 1px; }
.wi-ib-tab.is-on { background: color-mix(in srgb, var(--wm-blue) 12%, transparent); color: var(--wm-blue); font-weight: 600; }
.wi-ib-tab .ti { font-size: 1.15rem; }
.wi-ib-n { margin-inline-start: auto; font-size: .78rem; color: var(--z-fg-muted); font-weight: 600; }
.wi-ib-n.is-hot { color: var(--wm-blue); }
.wi-ib-chips, .wi-ib-pick { display: flex; flex-wrap: wrap; gap: .35rem; }
.wi-ib-pick { max-height: 16rem; overflow-y: auto; }
.wi-ib-bar { gap: .5rem; }
.wi-ib-search { flex: 1 1 12rem; min-width: 0; }
.wi-ib-wiki { flex: 0 1 11rem; width: auto; }
.wi-ib-list { list-style: none; margin: 0; padding: 0; }
.wi-spin { animation: wi-ib-spin 1s linear infinite; }
@keyframes wi-ib-spin { to { transform: rotate(360deg); } }
@media (max-width: 1199px) {
  .wi-ib-tabs { flex-direction: row; overflow-x: auto; scrollbar-width: thin; }
  .wi-ib-tab { flex: none; }
  .wi-ib-n { margin-inline-start: .25rem; }
}
@media (prefers-reduced-motion: reduce) { .wi-spin { animation: none; } }
</style>
