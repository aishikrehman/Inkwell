<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { boot, get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { pageUrl, target, targetWiki } from '@/lib/wikis';
import LoginCard from '@/components/LoginCard.vue';
import PageListPicker from '@/components/PageListPicker.vue';
import ZField from '@/components/z/ZField.vue';
import ZFold from '@/components/z/ZFold.vue';
import RunBar from '@/components/batchmove/RunBar.vue';
import { useRunner } from '@/components/batchmove/runner';

type Via = 'langlinks' | 'search' | 'search-en';
interface Sugg { qid: string; label: string; description: string; linked: string | null; via: Via[]; matches: number }
interface Found { title: string; exists: boolean; qid: string | null; disambig: boolean; langlinks: number; suggestions: Sugg[] }
interface Row extends Found { choice: string; state: 'idle' | 'saving' | 'saved' | 'failed'; error: string; revid: number | null }
interface Settings { limit: number; delay: number; note: string; search: boolean }

const KEY = 'wi-settings:missing-unconnected';
const defaults: Settings = { limit: 200, delay: 5, note: '', search: true };
const s = reactive<Settings>({ ...defaults, ...readStore<Partial<Settings>>(KEY, {}) });
watch(s, (v) => writeStore(KEY, v), { deep: true });

const VIA: Record<Via, string> = { langlinks: 'Interlanguage links', search: 'Search', 'search-en': 'Search (English)' };

const listText = ref('');
const rows = ref<Row[]>([]);
const error = ref('');
const notice = ref('');
const loading = reactive({ on: false, done: 0, total: 0 });
const { run, progress, pause, resume, stop, each } = useRunner();

const listTitles = computed(() => [...new Set(listText.value.split('\n').map((x) => x.replace(/_/g, ' ').trim()).filter(Boolean))]);
const open = computed(() => rows.value.filter((r) => r.exists && !r.qid));
const chosen = computed(() => open.value.filter((r) => r.choice && r.state !== 'saved'));
const done = computed(() => rows.value.filter((r) => r.state === 'saved').length);
const wikiUrl = (title: string) => (targetWiki.value ? pageUrl(targetWiki.value, title) : '#');

watch(target, () => { rows.value = []; listText.value = ''; notice.value = ''; error.value = ''; });

function addTitles(list: string[], replace: boolean) {
  listText.value = [...new Set([...(replace ? [] : listTitles.value), ...list])].join('\n');
}

async function loadSpecial() {
  error.value = '';
  notice.value = '';
  if (!target.value) { error.value = t('Choose a wiki first.'); return; }
  loading.on = true;
  try {
    const r = await get<{ titles: string[]; cached: boolean; cachedAt: string | null }>(`/api/missing/unconnected?wiki=${encodeURIComponent(target.value)}&limit=${s.limit}`);
    listText.value = r.titles.join('\n');
    notice.value = r.titles.length
      ? t('{n} pages from the special page.', { n: r.titles.length }) + (r.cached && r.cachedAt ? ' ' + t('The list was last updated on {date}.', { date: new Date(r.cachedAt).toLocaleString() }) : '')
      : t('The special page is empty.');
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.on = false;
  }
}

const auto = (r: Found) => {
  const top = r.suggestions[0];
  return top && top.matches > 0 && !top.linked && (r.suggestions.length === 1 || r.suggestions[1].matches < top.matches) ? top.qid : '';
};

async function suggest() {
  error.value = '';
  notice.value = '';
  const list = listTitles.value.slice(0, 2000);
  if (!target.value) { error.value = t('Choose a wiki first.'); return; }
  if (!list.length) { error.value = t('Give at least one title.'); return; }
  Object.assign(loading, { on: true, done: 0, total: list.length });
  rows.value = [];
  try {
    for (let i = 0; i < list.length; i += 50) {
      const r = await post<{ rows: Found[] }>('/api/missing/suggest', { wiki: target.value, titles: list.slice(i, i + 50), search: s.search });
      for (const x of r.rows) if (!rows.value.some((y) => y.title === x.title)) rows.value.push({ ...x, choice: auto(x), state: 'idle', error: '', revid: null });
      loading.done = Math.min(list.length, i + 50);
    }
    const linked = rows.value.filter((r) => r.qid).length;
    notice.value = t('{n} pages without an item, {m} already connected.', { n: open.value.length, m: linked });
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.on = false;
  }
}

async function connect(row: Row): Promise<boolean> {
  row.state = 'saving';
  row.error = '';
  try {
    const r = await post<{ qid: string; revid: number | null }>('/api/missing/connect', { wiki: target.value, title: row.title, qid: row.choice, note: s.note });
    row.state = 'saved';
    row.qid = r.qid;
    row.revid = r.revid;
    return true;
  } catch (e) {
    row.state = 'failed';
    row.error = errText(e);
    return false;
  }
}

async function connectAll() {
  const queue = [...chosen.value];
  if (!queue.length) return;
  if (!window.confirm(t('Connect {n} pages to Wikidata items?', { n: queue.length }))) return;
  await each(queue, () => s.delay, (r) => r.title, connect);
}

function clearAll() { for (const r of open.value) if (r.state !== 'saved') r.choice = ''; }
</script>

<template>
  <div class="row g-3">
    <div class="col-12 col-xl-4 wi-col">
      <div class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-unlink me-1"></i>{{ t('Pages to check') }}</h3></div>
        <div class="card-body">
          <div class="wi-two">
            <ZField :label="t('At most')">
              <select v-model.number="s.limit" class="form-select">
                <option v-for="n in [50, 200, 500, 1000, 2000]" :key="n" :value="n">{{ n }}</option>
              </select>
            </ZField>
            <ZField :label="t('Special page')">
              <button type="button" class="btn w-100" :disabled="loading.on || !target" @click="loadSpecial"><i class="ti ti-download me-1"></i>UnconnectedPages</button>
            </ZField>
          </div>
          <ZFold :title="t('Or another page list')" icon="list">
            <PageListPicker v-if="target" :wiki="target" @add="addTitles($event, false)" @replace="addTitles($event, true)" />
          </ZFold>
          <ZField :label="t('Pages')" :help="t('{n} titles.', { n: listTitles.length })">
            <textarea v-model="listText" class="form-control wi-mono" rows="8"></textarea>
          </ZField>
          <label class="form-check"><input v-model="s.search" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Also search Wikidata by title') }}</span></label>
          <div class="wi-actions">
            <button type="button" class="btn btn-primary" :disabled="loading.on || run.running || !listTitles.length" @click="suggest"><i class="ti ti-bulb me-1"></i>{{ t('Suggest items') }}</button>
          </div>
          <div v-if="loading.on && loading.total" class="progress wi-progress" role="progressbar" :aria-label="t('Progress')"><div class="progress-bar" :style="{ width: Math.round(loading.done / loading.total * 100) + '%' }"></div></div>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-settings me-1"></i>{{ t('Saving') }}</h3></div>
        <div class="card-body">
          <ZField :label="t('Edit summary note')" :help="t('Added after the automatic summary.')">
            <input v-model="s.note" class="form-control" maxlength="200" />
          </ZField>
          <ZField :label="t('Delay between edits (seconds)')">
            <input v-model.number="s.delay" class="form-control" type="number" min="0" max="120" />
          </ZField>
        </div>
      </div>
    </div>

    <div class="col-12 col-xl-8 wi-col">
      <div v-if="!target" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a wiki first.') }}</span></div>
      <div v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>
      <div v-if="notice" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ notice }}</span></div>

      <div class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-checklist me-1"></i>{{ t('Review') }}</h3></div>
        <div v-if="!open.length" class="card-body text-secondary">{{ rows.length ? t('Every page here already has an item.') : t('Load a list and get suggestions.') }}</div>
        <template v-else>
          <div class="card-body wi-un-bar">
            <span class="badge bg-blue-lt">{{ t('{n} pages', { n: open.length }) }}</span>
            <span class="badge bg-yellow-lt">{{ t('{n} selected', { n: chosen.length }) }}</span>
            <span v-if="done" class="badge bg-green-lt"><i class="ti ti-circle-check me-1"></i>{{ t('{n} connected', { n: done }) }}</span>
            <button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="run.running" @click="clearAll">{{ t('Select none') }}</button>
          </div>
          <div class="list-group list-group-flush wi-un-scroll">
            <div v-for="r in open" :key="r.title" class="list-group-item wi-un-row" :class="{ 'is-saved': r.state === 'saved' }">
              <div class="wi-un-head">
                <a :href="wikiUrl(r.title)" target="_blank" rel="noopener" class="fw-bold">{{ r.title }}</a>
                <span v-if="r.disambig" class="badge bg-secondary-lt">{{ t('Disambiguation') }}</span>
                <span v-if="r.langlinks" class="badge bg-blue-lt"><i class="ti ti-language me-1"></i>{{ t('{n} interlanguage links', { n: r.langlinks }) }}</span>
                <span v-if="r.state === 'saving'" class="badge bg-blue-lt">{{ t('Saving…') }}</span>
                <a v-else-if="r.state === 'saved'" class="badge bg-green-lt" :href="`https://www.wikidata.org/wiki/${r.qid}`" target="_blank" rel="noopener"><i class="ti ti-circle-check me-1"></i>{{ t('Connected to {qid}', { qid: r.qid || '' }) }}</a>
                <span v-else-if="r.state === 'failed'" class="badge bg-red-lt"><i class="ti ti-alert-circle me-1"></i>{{ t('Failed') }}</span>
              </div>
              <div v-if="r.error" class="text-danger small">{{ r.error }}</div>
              <div v-if="!r.suggestions.length" class="text-secondary small"><i class="ti ti-circle-dashed me-1"></i>{{ t('No suggestions') }}</div>
              <fieldset v-else class="wi-un-opts" :disabled="run.running || r.state === 'saved' || r.state === 'saving'">
                <legend class="visually-hidden">{{ r.title }}</legend>
                <label class="wi-un-opt">
                  <input v-model="r.choice" class="form-check-input" type="radio" :name="`un-${r.title}`" value="" />
                  <span class="text-secondary">{{ t('Leave') }}</span>
                </label>
                <label v-for="c in r.suggestions" :key="c.qid" class="wi-un-opt" :class="{ 'is-taken': !!c.linked }">
                  <input v-model="r.choice" class="form-check-input" type="radio" :name="`un-${r.title}`" :value="c.qid" :disabled="!!c.linked" />
                  <span class="wi-un-body">
                    <span><a :href="`https://www.wikidata.org/wiki/${c.qid}`" target="_blank" rel="noopener">{{ c.label || c.qid }}</a> <span class="text-secondary small">{{ c.qid }}</span></span>
                    <span v-if="c.description" class="text-secondary small d-block">{{ c.description }}</span>
                    <span class="wi-un-tags">
                      <span v-for="v in c.via" :key="v" class="badge" :class="v === 'langlinks' ? 'bg-green-lt' : 'bg-secondary-lt'">{{ v === 'langlinks' ? t('{n} interlanguage links match', { n: c.matches }) : t(VIA[v]) }}</span>
                      <span v-if="c.linked" class="badge bg-yellow-lt"><i class="ti ti-link me-1"></i>{{ t('Already has {title}', { title: c.linked }) }}</span>
                    </span>
                  </span>
                </label>
              </fieldset>
            </div>
          </div>
          <div class="card-body">
            <LoginCard v-if="!boot.user" :what="t('Log in to connect pages.')" />
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="!boot.user || run.running || !chosen.length" @click="connectAll"><i class="ti ti-link me-1"></i>{{ t('Connect {n} pages', { n: chosen.length }) }}</button>
            </div>
            <RunBar :run="run" :progress="progress" @pause="pause" @resume="resume" @stop="stop" />
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-un-bar { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; padding-top: .75rem; padding-bottom: .75rem; }
.wi-un-scroll { max-height: 70vh; overflow: auto; }
.wi-un-row { display: flex; flex-direction: column; gap: .5rem; overflow-wrap: anywhere; }
.wi-un-row.is-saved { background: var(--wm-tint, rgba(20, 134, 109, .06)); }
.wi-un-head { display: flex; flex-wrap: wrap; align-items: center; gap: .375rem; }
.wi-un-opts { display: flex; flex-direction: column; gap: .25rem; margin: 0; padding: 0; border: 0; min-width: 0; }
.wi-un-opt { display: flex; align-items: flex-start; gap: .5rem; padding: .5rem .625rem; border-radius: .5rem; cursor: pointer; min-height: 40px; }
.wi-un-opt:hover { background: rgba(51, 102, 204, .06); }
.wi-un-opt:has(input:checked) { background: rgba(51, 102, 204, .1); }
.wi-un-opt.is-taken { cursor: default; opacity: .8; }
.wi-un-opt .form-check-input { margin-top: .2rem; flex: none; }
.wi-un-body { display: flex; flex-direction: column; gap: .125rem; min-width: 0; }
.wi-un-tags { display: flex; flex-wrap: wrap; gap: .25rem; margin-top: .125rem; }
</style>
