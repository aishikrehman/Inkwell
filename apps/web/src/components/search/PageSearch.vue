<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { get } from '@/lib/api';
import { errText, t } from '@/lib/i18n';

interface Ns { id: number; name: string }
interface Hit { title: string; ns: number; snippet: string; size: number; words: number; timestamp: string }
interface Result { hits: Hit[]; total: number; next: number | null; dropped: number; suggestion: string | null }
type Sort = 'relevance' | 'edited' | 'created' | 'title';
interface Filters { ns: number[]; cat: string; titleOnly: boolean; sort: Sort; after: string; before: string; min: string; max: string }

const props = withDefaults(defineProps<{ wiki: string; open?: boolean; inline?: boolean; query?: string }>(), { open: false, inline: false, query: '' });
const emit = defineEmits<{ 'update:open': [v: boolean]; pick: [title: string]; item: [id: string] }>();

const COMMON = [0, 1, 2, 4, 6, 10, 12, 14, 100, 102, 118, 828];
const blank = (): Filters => ({ ns: [0], cat: '', titleOnly: false, sort: 'relevance', after: '', before: '', min: '', max: '' });

const input = ref<HTMLInputElement | null>(null);
const q = ref(props.query);
const suggestions = ref<string[]>([]);
const namespaces = ref<Ns[]>([]);
const allNs = ref(false);
const filters = ref<Filters>(blank());
const showFilters = ref(false);
const result = ref<Result | null>(null);
const busy = ref(false);
const error = ref('');
const active = ref(-1);
const mode = ref<'suggest' | 'results'>(props.inline && props.query ? 'results' : 'suggest');
let suggestSeq = 0;
let searchSeq = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

const key = computed(() => `wi-search-filters:${props.wiki}`);
const shownNs = computed(() => (allNs.value ? namespaces.value : namespaces.value.filter((n) => COMMON.includes(n.id) || filters.value.ns.includes(n.id))));
const nsName = (id: number) => (id === 0 ? t('Articles') : namespaces.value.find((n) => n.id === id)?.name || String(id));
const filterCount = computed(() => {
  const f = filters.value;
  return (f.ns.length === 1 && f.ns[0] === 0 ? 0 : 1) + (f.cat ? 1 : 0) + (f.titleOnly ? 1 : 0) + (f.sort !== 'relevance' ? 1 : 0) + (f.after || f.before ? 1 : 0) + (f.min || f.max ? 1 : 0);
});

const kind = computed(() => {
  const v = q.value.trim();
  if (/^[QPL]\d+$/i.test(v)) return { id: 'item', label: t('Wikidata item'), icon: 'database' };
  if (/^https?:\/\//i.test(v)) return { id: 'url', label: t('Link'), icon: 'link' };
  const m = /^([^:]+):/.exec(v);
  if (!m) return null;
  const name = m[1].trim().toLowerCase().replace(/_/g, ' ');
  const ns = namespaces.value.find((n) => n.name.toLowerCase() === name);
  if (!ns) return null;
  const icons: Record<number, string> = { 2: 'user', 3: 'messages', 6: 'photo', 10: 'template', 14: 'folders', 828: 'code' };
  return { id: 'ns', label: ns.name, icon: icons[ns.id] || 'file' };
});

function loadFilters() {
  try { filters.value = { ...blank(), ...(JSON.parse(localStorage.getItem(key.value) || 'null') || {}) }; } catch { filters.value = blank(); }
}

async function loadNs() {
  if (!props.wiki) return;
  try { namespaces.value = (await get<{ namespaces: Ns[] }>(`/api/search/ns?wiki=${encodeURIComponent(props.wiki)}`)).namespaces; } catch { namespaces.value = []; }
}

function suggest() {
  clearTimeout(timer);
  const v = q.value.trim();
  if (!v || !props.wiki || kind.value?.id === 'item' || kind.value?.id === 'url') { suggestions.value = []; return; }
  const n = ++suggestSeq;
  timer = setTimeout(async () => {
    try {
      const r = await get<{ titles: string[] }>(`/api/wikiedit/suggest?wiki=${encodeURIComponent(props.wiki)}&q=${encodeURIComponent(v)}`);
      if (n === suggestSeq) suggestions.value = r.titles.slice(0, 8);
    } catch { if (n === suggestSeq) suggestions.value = []; }
  }, 120);
}

async function search(more = false) {
  const v = q.value.trim();
  if (!v && !filters.value.cat.trim()) return;
  mode.value = 'results';
  const n = ++searchSeq;
  busy.value = true;
  error.value = '';
  const f = filters.value;
  const p = new URLSearchParams({ wiki: props.wiki, q: v, ns: f.ns.join('|'), sort: f.sort });
  if (f.cat.trim()) p.set('cat', f.cat.trim());
  if (f.titleOnly) p.set('title', '1');
  if (f.after) p.set('after', f.after);
  if (f.before) p.set('before', f.before);
  if (Number(f.min) > 0) p.set('min', String(Math.round(Number(f.min) * 1024)));
  if (Number(f.max) > 0) p.set('max', String(Math.round(Number(f.max) * 1024)));
  if (more && result.value?.next) p.set('offset', String(result.value.next));
  try {
    const r = await get<Result>(`/api/search?${p}`);
    if (n !== searchSeq) return;
    result.value = more && result.value ? { ...r, hits: [...result.value.hits, ...r.hits], dropped: result.value.dropped + r.dropped } : r;
    if (!more) active.value = -1;
  } catch (e) {
    if (n === searchSeq) error.value = errText(e);
  } finally {
    if (n === searchSeq) busy.value = false;
  }
}

function pick(title: string) {
  const v = title.trim();
  if (!v) return;
  if (/^[QPL]\d+$/i.test(v)) emit('item', v.toUpperCase());
  else if (/^https?:\/\//i.test(v)) {
    try {
      const u = new URL(v);
      const m = /^\/wiki\/(.+)$/.exec(u.pathname);
      const title = m ? decodeURIComponent(m[1]).replace(/_/g, ' ') : u.searchParams.get('title')?.replace(/_/g, ' ');
      if (title) emit('pick', title);
    } catch { return; }
  } else emit('pick', v);
  if (!props.inline) close();
}

function close() { emit('update:open', false); }

function toggleNs(id: number) {
  const s = new Set(filters.value.ns);
  if (s.has(id)) s.delete(id); else s.add(id);
  if (!s.size) s.add(0);
  filters.value.ns = [...s].sort((a, b) => a - b);
}

function reset() { filters.value = blank(); }

const rows = computed(() => (mode.value === 'results' ? (result.value?.hits || []).map((h) => h.title) : suggestions.value));

function onKey(e: KeyboardEvent) {
  const list = rows.value;
  if (e.key === 'ArrowDown') { e.preventDefault(); active.value = Math.min(active.value + 1, list.length - 1); scrollActive(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); active.value = Math.max(active.value - 1, -1); scrollActive(); }
  else if (e.key === 'Enter') {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey || (mode.value === 'suggest' && active.value < 0 && !suggestions.value.some((s) => s.toLowerCase() === q.value.trim().toLowerCase()) && !kind.value)) void search();
    else pick(active.value >= 0 ? list[active.value] : q.value);
  } else if (e.key === 'Escape' && !props.inline) { e.preventDefault(); close(); }
}

const listEl = ref<HTMLElement | null>(null);
function scrollActive() {
  void nextTick(() => listEl.value?.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' }));
}

function snippet(html: string): string {
  const esc = (s: string) => s.replace(/<[^>]*>/g, '').replace(/&(?!(amp|lt|gt|quot|#\d+);)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return html.split(/<span class="searchmatch">([\s\S]*?)<\/span>/).map((part, i) => (i % 2 ? `<mark>${esc(part)}</mark>` : esc(part))).join('');
}

const fmtSize = (b: number) => (b >= 1024 ? `${(b / 1024).toFixed(b >= 10240 ? 0 : 1)} kB` : `${b} B`);
const fmtDate = (s: string) => (s ? new Date(s).toLocaleDateString(document.documentElement.lang || undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '');

watch(q, () => { active.value = -1; if (mode.value === 'suggest' || !props.inline) { mode.value = 'suggest'; suggest(); } });
watch(filters, (f) => { localStorage.setItem(key.value, JSON.stringify(f)); if (mode.value === 'results') { clearTimeout(timer); timer = setTimeout(() => void search(), 350); } }, { deep: true });
watch(() => props.wiki, () => { loadFilters(); void loadNs(); result.value = null; }, { immediate: true });
watch(() => props.query, (v) => { if (props.inline && v !== q.value) { q.value = v; if (v) void search(); } });
watch(() => props.open, (o) => {
  if (!o) return;
  mode.value = 'suggest';
  void nextTick(() => { input.value?.focus(); input.value?.select(); });
  if (q.value) suggest();
}, { immediate: true });
if (props.inline && props.query) void search();
onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
  <div v-if="inline || open" :class="inline ? 'ps-inline' : 'ps-backdrop'" @mousedown.self="close">
    <section class="ps" :class="{ 'is-inline': inline }" role="search" :aria-label="t('Search pages')">
      <div class="ps-bar">
        <i class="ti ti-search ps-bar-icon" aria-hidden="true"></i>
        <input
          ref="input" v-model="q" class="ps-input" type="search" autocomplete="off" spellcheck="false"
          :placeholder="t('Page, User:…, Category:…, File:…, Q42 or a link')" :aria-label="t('Search pages')"
          role="combobox" :aria-expanded="rows.length > 0" aria-controls="ps-list" @keydown="onKey"
        />
        <span v-if="kind" class="ps-kind"><i :class="'ti ti-' + kind.icon" aria-hidden="true"></i>{{ kind.label }}</span>
        <button type="button" class="ps-filter-btn" :class="{ on: showFilters || filterCount }" :aria-expanded="showFilters" @click="showFilters = !showFilters">
          <i class="ti ti-adjustments-horizontal" aria-hidden="true"></i><span class="d-none d-sm-inline">{{ t('Filters') }}</span>
          <b v-if="filterCount" class="ps-count">{{ filterCount }}</b>
        </button>
        <button v-if="!inline" type="button" class="btn btn-icon btn-sm" :aria-label="t('Close')" @click="close"><i class="ti ti-x" aria-hidden="true"></i></button>
      </div>

      <div v-if="showFilters" class="ps-filters">
        <div class="ps-frow">
          <span class="ps-flabel"><i class="ti ti-folders" aria-hidden="true"></i>{{ t('Namespaces') }}</span>
          <div class="ps-chips">
            <button v-for="n in shownNs" :key="n.id" type="button" class="ps-chip" :class="{ on: filters.ns.includes(n.id) }" :aria-pressed="filters.ns.includes(n.id)" @click="toggleNs(n.id)">{{ nsName(n.id) }}</button>
            <button type="button" class="ps-chip ps-more" @click="allNs = !allNs">{{ allNs ? t('Fewer') : t('More') }}</button>
          </div>
        </div>
        <div class="ps-grid">
          <label class="ps-field"><span>{{ t('In category') }}</span><input v-model.lazy="filters.cat" class="form-control form-control-sm" type="text" :placeholder="t('Category name')" /></label>
          <label class="ps-field"><span>{{ t('Sort by') }}</span>
            <select v-model="filters.sort" class="form-select form-select-sm">
              <option value="relevance">{{ t('Best match') }}</option>
              <option value="edited">{{ t('Recently edited') }}</option>
              <option value="created">{{ t('Newest pages') }}</option>
              <option value="title">{{ t('Title A–Z') }}</option>
            </select>
          </label>
          <label class="ps-field"><span>{{ t('Edited after') }}</span><input v-model="filters.after" class="form-control form-control-sm" type="date" /></label>
          <label class="ps-field"><span>{{ t('Edited before') }}</span><input v-model="filters.before" class="form-control form-control-sm" type="date" /></label>
          <label class="ps-field"><span>{{ t('Size at least (kB)') }}</span><input v-model.lazy="filters.min" class="form-control form-control-sm" type="number" min="0" inputmode="numeric" /></label>
          <label class="ps-field"><span>{{ t('Size at most (kB)') }}</span><input v-model.lazy="filters.max" class="form-control form-control-sm" type="number" min="0" inputmode="numeric" /></label>
        </div>
        <div class="ps-frow ps-fend">
          <label class="form-check form-switch m-0"><input v-model="filters.titleOnly" class="form-check-input" type="checkbox" role="switch" /><span class="form-check-label">{{ t('Titles only') }}</span></label>
          <button type="button" class="btn btn-sm" :disabled="!filterCount" @click="reset"><i class="ti ti-filter-off" aria-hidden="true"></i> {{ t('Clear filters') }}</button>
          <button type="button" class="btn btn-sm btn-primary" :disabled="!q.trim() && !filters.cat.trim()" @click="search()"><i class="ti ti-search" aria-hidden="true"></i> {{ t('Search') }}</button>
        </div>
      </div>

      <div ref="listEl" class="ps-body">
        <template v-if="mode === 'suggest'">
          <button v-if="q.trim() && !kind" type="button" class="ps-row ps-fulltext" @click="search()">
            <i class="ti ti-file-search" aria-hidden="true"></i>
            <span>{{ t('Search all pages for “{q}”', { q: q.trim() }) }}</span>
            <kbd class="ms-auto d-none d-sm-inline">Ctrl+Enter</kbd>
          </button>
          <button v-if="kind && (kind.id === 'item' || kind.id === 'url')" type="button" class="ps-row ps-fulltext" @click="pick(q)">
            <i :class="'ti ti-' + kind.icon" aria-hidden="true"></i><span>{{ t('Open {q}', { q: q.trim() }) }}</span>
          </button>
          <ul id="ps-list" class="ps-list" role="listbox">
            <li v-for="(s, i) in suggestions" :key="s" role="option" :aria-selected="i === active">
              <button type="button" class="ps-row" :class="{ 'is-active': i === active }" @mouseenter="active = i" @click="pick(s)">
                <i class="ti ti-file-text" aria-hidden="true"></i><span class="ps-title">{{ s }}</span>
              </button>
            </li>
          </ul>
          <div v-if="!q.trim()" class="ps-hint"><i class="ti ti-bulb" aria-hidden="true"></i>{{ t('Type a title to jump to it, or press Ctrl+Enter to search every page with your filters.') }}</div>
        </template>

        <template v-else>
          <div class="ps-meta" role="status">
            <span v-if="busy"><span class="spinner-border spinner-border-sm" aria-hidden="true"></span> {{ t('Searching…') }}</span>
            <span v-else-if="result">{{ t('{n} results', { n: result.total.toLocaleString() }) }}<template v-if="result.dropped"> · {{ t('{n} hidden by date or size', { n: result.dropped }) }}</template></span>
            <button v-if="result?.suggestion" type="button" class="ps-did" @click="q = result!.suggestion!; search()">{{ t('Did you mean {q}?', { q: result.suggestion }) }}</button>
            <button v-if="!inline" type="button" class="ps-back ms-auto" @click="mode = 'suggest'"><i class="ti ti-arrow-back-up" aria-hidden="true"></i>{{ t('Back to suggestions') }}</button>
          </div>
          <div v-if="error" class="alert alert-danger m-2 py-2">{{ error }}</div>
          <ul v-else-if="result?.hits.length" id="ps-list" class="ps-list" role="listbox">
            <li v-for="(h, i) in result.hits" :key="h.title" role="option" :aria-selected="i === active">
              <button type="button" class="ps-row ps-hit" :class="{ 'is-active': i === active }" @mouseenter="active = i" @click="pick(h.title)">
                <span class="ps-hit-head">
                  <span class="ps-title">{{ h.title }}</span>
                  <span v-if="h.ns !== 0" class="ps-ns">{{ nsName(h.ns) }}</span>
                </span>
                <span v-if="h.snippet" class="ps-snippet" v-html="snippet(h.snippet)"></span>
                <span class="ps-info"><span><i class="ti ti-ruler-2" aria-hidden="true"></i>{{ fmtSize(h.size) }}</span><span><i class="ti ti-letter-case" aria-hidden="true"></i>{{ t('{n} words', { n: h.words.toLocaleString() }) }}</span><span><i class="ti ti-clock-edit" aria-hidden="true"></i>{{ fmtDate(h.timestamp) }}</span></span>
              </button>
            </li>
          </ul>
          <div v-else-if="!busy && result" class="ps-hint"><i class="ti ti-search-off" aria-hidden="true"></i>{{ t('No results') }}</div>
          <div v-if="result?.next && !busy" class="ps-moreres"><button type="button" class="btn btn-sm" @click="search(true)">{{ t('Load more') }}</button></div>
        </template>
      </div>
    </section>
  </div>
</template>

<style>
.ps-backdrop { position: fixed; inset: 0; z-index: 1060; display: flex; justify-content: center; align-items: flex-start; padding: 8vh .75rem 1rem; background: rgba(15, 20, 30, .35); }
.ps { display: flex; flex-direction: column; width: min(46rem, 100%); max-height: 84vh; background: var(--z-surface); color: var(--z-fg); border: 1px solid var(--z-border); border-radius: 16px; box-shadow: 0 18px 48px rgba(0, 0, 0, .22); overflow: hidden; }
.ps.is-inline { width: 100%; max-height: none; box-shadow: none; }
.ps-bar { display: flex; align-items: center; gap: .5rem; padding: .55rem .6rem .55rem .9rem; border-bottom: 1px solid var(--z-border); }
.ps-bar-icon { font-size: 1.2rem; color: var(--z-fg-muted); }
.ps-input { flex: 1 1 auto; min-width: 0; height: 40px; border: 0; outline: none; background: transparent; color: var(--z-fg); font: inherit; font-size: 1.05rem; }
.ps-input::-webkit-search-cancel-button { cursor: pointer; }
.ps-kind { display: inline-flex; align-items: center; gap: .3rem; padding: .15rem .55rem; border-radius: 999px; background: var(--z-brand-soft); color: var(--z-brand); font-size: .8rem; font-weight: 600; white-space: nowrap; }
.ps-filter-btn { display: inline-flex; align-items: center; gap: .35rem; height: 34px; padding: 0 .65rem; border: 1px solid var(--z-border); border-radius: 999px; background: transparent; color: var(--z-fg); font: inherit; font-size: .88rem; cursor: pointer; }
.ps-filter-btn:hover, .ps-filter-btn.on { background: var(--z-brand-soft); border-color: color-mix(in srgb, var(--z-brand) 35%, transparent); color: var(--z-brand); }
.ps-count { min-width: 1.2rem; height: 1.2rem; display: inline-grid; place-items: center; border-radius: 999px; background: var(--z-brand); color: #fff; font-size: .72rem; }
.ps-filters { display: flex; flex-direction: column; gap: .7rem; padding: .75rem .9rem; background: var(--z-surface-2); border-bottom: 1px solid var(--z-border); }
.ps-frow { display: flex; align-items: flex-start; gap: .6rem; flex-wrap: wrap; }
.ps-fend { align-items: center; justify-content: flex-end; }
.ps-fend .form-switch { margin-inline-end: auto !important; display: flex; align-items: center; gap: .45rem; }
.ps-flabel { display: inline-flex; align-items: center; gap: .35rem; min-height: 30px; font-size: .85rem; font-weight: 600; color: var(--z-fg-muted); }
.ps-chips { display: flex; flex-wrap: wrap; gap: .3rem; flex: 1 1 18rem; }
.ps-chip { height: 30px; padding: 0 .7rem; border: 1px solid var(--z-border); border-radius: 999px; background: var(--z-surface); color: var(--z-fg); font: inherit; font-size: .85rem; cursor: pointer; }
.ps-chip.on { background: var(--z-brand); border-color: var(--z-brand); color: #fff; }
.ps-chip.ps-more { border-style: dashed; color: var(--z-fg-muted); }
.ps-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(12rem, 1fr)); gap: .55rem .75rem; }
.ps-field { display: flex; flex-direction: column; gap: .2rem; font-size: .82rem; color: var(--z-fg-muted); margin: 0; }
.ps-body { flex: 1 1 auto; overflow-y: auto; padding: .35rem; min-height: 4rem; }
.ps.is-inline .ps-body { overflow: visible; }
.ps-list { list-style: none; margin: 0; padding: 0; }
.ps-row { display: flex; align-items: center; gap: .6rem; width: 100%; min-height: 42px; padding: .45rem .7rem; border: 0; border-radius: 10px; background: transparent; color: var(--z-fg); font: inherit; text-align: start; cursor: pointer; }
.ps-row > .ti { color: var(--z-fg-muted); font-size: 1.1rem; }
.ps-row.is-active, .ps-row:hover, .ps-row:focus-visible { background: var(--z-hover); outline: none; }
.ps-fulltext { color: var(--z-brand); font-weight: 600; }
.ps-fulltext > .ti { color: var(--z-brand); }
.ps-fulltext kbd { font-size: .72rem; padding: .1rem .35rem; border-radius: 5px; border: 1px solid var(--z-border); background: var(--z-surface-2); color: var(--z-fg-muted); font-weight: 400; }
.ps-title { font-weight: 600; overflow-wrap: anywhere; }
.ps-hit { flex-direction: column; align-items: stretch; gap: .2rem; padding: .6rem .75rem; }
.ps-hit-head { display: flex; align-items: center; gap: .5rem; flex-wrap: wrap; }
.ps-ns { font-size: .75rem; padding: .05rem .5rem; border-radius: 999px; background: var(--z-surface-2); border: 1px solid var(--z-border); color: var(--z-fg-muted); }
.ps-snippet { font-size: .9rem; color: var(--z-fg-muted); line-height: 1.5; overflow-wrap: anywhere; }
.ps-snippet mark { background: #fff1b8; color: #202124; padding: 0 .1em; border-radius: 3px; }
html.z-theme-dark .ps-snippet mark { background: #5c4a00; color: #fff; }
.ps-info { display: flex; gap: .9rem; flex-wrap: wrap; font-size: .78rem; color: var(--z-fg-muted); }
.ps-info span { display: inline-flex; align-items: center; gap: .25rem; }
.ps-meta { display: flex; align-items: center; gap: .75rem; flex-wrap: wrap; padding: .35rem .7rem; font-size: .85rem; color: var(--z-fg-muted); }
.ps-did, .ps-back { display: inline-flex; align-items: center; gap: .3rem; border: 0; background: transparent; color: var(--z-brand); font: inherit; cursor: pointer; padding: 0; }
.ps-hint { display: flex; align-items: center; gap: .5rem; padding: 1rem .8rem; color: var(--z-fg-muted); font-size: .9rem; }
.ps-moreres { display: flex; justify-content: center; padding: .5rem; }
@media (max-width: 575.98px) {
  .ps-backdrop { padding: 0; }
  .ps { max-height: 100vh; height: 100%; border-radius: 0; }
}
</style>
