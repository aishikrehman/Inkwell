<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { boot, get, post } from '@/lib/api';
import { errText, lang as uiLang, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { usePrefill } from '@/lib/prefill';
import { sleep } from '@/lib/settings';
import { target, wikis } from '@/lib/wikis';
import LoginCard from '@/components/LoginCard.vue';
import PageListPicker from '@/components/PageListPicker.vue';
import ZField from '@/components/z/ZField.vue';
import ZFold from '@/components/z/ZFold.vue';
import LanguagePicker from '@/components/labels/LanguagePicker.vue';
import {
  changesOf, clean, current, isChanged, newRow, normal, problemsOf, payloadOf, scriptOf, value, wikidataDiff, wikidataUrl,
  type Field, type ItemTerms, type Origin, type Row, type TermLanguage,
} from '@/components/labels/terms';

interface Settings {
  languages: string[]; field: Field; sourceLang: string; copyFrom: string; sameScript: boolean; delay: number; note: string;
  pickWiki: string; pageSize: number; onlyEmpty: boolean;
}
interface LogLine { id: string; ok: boolean; text: string; revid: number | null }

const KEY = 'wi-settings:labels';
const MAX_LANGS = 60;
const MAX_ITEMS = 500;
const defaults: Settings = { languages: [], field: 'labels', sourceLang: 'en', copyFrom: 'mul', sameScript: true, delay: 5, note: '', pickWiki: '', pageSize: 50, onlyEmpty: false };
const s = reactive<Settings>({ ...defaults, ...readStore<Partial<Settings>>(KEY, {}) });
if (!Array.isArray(s.languages)) s.languages = [];
watch(s, (v) => writeStore(KEY, v), { deep: true });
if (!s.pickWiki) s.pickWiki = target.value;

const FIELD_TABS: { value: Field; label: string; icon: string }[] = [
  { value: 'labels', label: 'Labels', icon: 'tag' },
  { value: 'descriptions', label: 'Descriptions', icon: 'align-left' },
  { value: 'aliases', label: 'Also known as', icon: 'tags' },
];
const ORIGIN_LABEL: Record<Origin, string> = { sitelink: 'From the Wikipedia title', mt: 'Machine translation', copy: 'Copied label', hand: 'Typed by hand' };

const allLangs = ref<TermLanguage[]>([]);
const langError = ref('');
const idsText = ref(usePrefill().ids.filter((x) => x.startsWith('Q')).join('\n'));
const rows = ref<Row[]>([]);
const loadedLangs = ref<string[]>([]);
const loading = reactive({ on: false, done: 0, total: 0 });
const error = ref('');
const notice = ref('');
const page = ref(0);
const fill = reactive({ running: false, stopping: false, done: 0, total: 0, what: '' });
const batch = reactive({ running: false, paused: false, stopping: false, done: 0, total: 0, current: '' });
const log = ref<LogLine[]>([]);
let wake: (() => void) | null = null;

const langByCode = computed(() => new Map(allLangs.value.map((l) => [l.code, l])));
const langName = (code: string) => langByCode.value.get(code)?.name || code;
const ids = computed(() => {
  const out = new Set<string>();
  for (const m of idsText.value.matchAll(/\bQ[1-9]\d{0,11}\b/gi)) out.add(m[0].toUpperCase());
  return [...out];
});
const needLangs = computed(() => [...new Set([...s.languages, s.sourceLang, s.copyFrom].map((x) => x.trim().toLowerCase()).filter(Boolean))].slice(0, MAX_LANGS));
const langsStale = computed(() => rows.value.length > 0 && needLangs.value.some((l) => !loadedLangs.value.includes(l)));
const field = computed(() => s.field);
const isEmpty = (row: Row, f: Field, l: string) => !normal(f, value(row, f, l));
const shownRows = computed(() => (s.onlyEmpty ? rows.value.filter((r) => !r.terms.missing && s.languages.some((l) => !normal(field.value, current(r, field.value, l)))) : rows.value));
const pageCount = computed(() => Math.max(1, Math.ceil(shownRows.value.length / s.pageSize)));
const pageRows = computed(() => shownRows.value.slice(page.value * s.pageSize, (page.value + 1) * s.pageSize));
const probs = computed(() => new Map(pageRows.value.map((r) => [r, problemsOf(r)])));
const changedRows = computed(() => rows.value.filter((r) => changesOf(r).length > 0));
const changeCount = computed(() => changedRows.value.reduce((n, r) => n + changesOf(r).length, 0));
const emptyCount = computed(() => {
  let n = 0;
  for (const r of rows.value) if (!r.terms.missing) for (const l of s.languages) if (!normal(field.value, current(r, field.value, l))) n++;
  return n;
});
const progress = computed(() => (batch.total ? Math.round((batch.done / batch.total) * 100) : 0));
const mtField = computed<Field>(() => (s.field === 'aliases' ? 'labels' : s.field));
const busy = computed(() => loading.on || fill.running || batch.running);
const wikiOptions = computed(() => wikis.value.map((w) => w.dbname));

watch(pageCount, (n) => { if (page.value >= n) page.value = n - 1; });

async function loadLanguages() {
  langError.value = '';
  try {
    allLangs.value = (await get<{ languages: TermLanguage[] }>(`/api/labels/languages?uselang=${encodeURIComponent(uiLang.value)}`)).languages;
  } catch (e) {
    langError.value = errText(e);
  }
}
onMounted(loadLanguages);
watch(uiLang, loadLanguages);

function rowLabel(row: Row): string {
  return current(row, 'labels', s.sourceLang) || Object.values(row.terms.labels)[0] || '';
}

async function fetchTerms(list: string[]): Promise<ItemTerms[]> {
  const out: ItemTerms[] = [];
  for (let i = 0; i < list.length; i += 50) {
    const r = await post<{ items: ItemTerms[] }>('/api/labels/load', { ids: list.slice(i, i + 50), languages: needLangs.value });
    out.push(...r.items);
    loading.done = Math.min(list.length, i + 50);
  }
  return out;
}

async function load() {
  if (changeCount.value && !window.confirm(t('Loading again drops the {n} unsaved changes. Continue?', { n: changeCount.value }))) return;
  error.value = '';
  notice.value = '';
  const list = ids.value.slice(0, MAX_ITEMS);
  if (!list.length) { error.value = t('Give at least one item id.'); return; }
  if (!s.languages.length) { error.value = t('Choose at least one language.'); return; }
  if (ids.value.length > MAX_ITEMS) notice.value = t('Only the first {n} items are loaded.', { n: MAX_ITEMS });
  Object.assign(loading, { on: true, done: 0, total: list.length });
  try {
    const terms = await fetchTerms(list);
    rows.value = terms.map(newRow);
    loadedLangs.value = [...needLangs.value];
    page.value = 0;
    const missing = terms.filter((x) => x.missing).length;
    if (missing) notice.value = [notice.value, t('{n} items were not found.', { n: missing })].filter(Boolean).join(' ');
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.on = false;
  }
}

async function reloadRow(row: Row) {
  try {
    const [fresh] = await post<{ items: ItemTerms[] }>('/api/labels/load', { ids: [row.terms.id], languages: loadedLangs.value }).then((r) => r.items);
    if (fresh) {
      row.terms = fresh;
      row.draft = { labels: {}, descriptions: {}, aliases: {} };
      row.origin = {};
    }
  } catch {}
}

async function addFromPages(titles: string[], replace: boolean) {
  error.value = '';
  notice.value = '';
  if (!s.pickWiki) { error.value = t('Choose a wiki first.'); return; }
  Object.assign(loading, { on: true, done: 0, total: titles.length });
  try {
    const found: string[] = [];
    let none = 0;
    for (let i = 0; i < titles.length; i += 500) {
      const r = await post<{ items: { title: string; qid: string | null }[] }>('/api/labels/items', { wiki: s.pickWiki, titles: titles.slice(i, i + 500) });
      for (const x of r.items) { if (x.qid) found.push(x.qid); else none++; }
      loading.done = Math.min(titles.length, i + 500);
    }
    const before = replace ? [] : ids.value;
    idsText.value = [...new Set([...before, ...found])].join('\n');
    notice.value = t('{found} items found; {none} pages have no item.', { found: found.length, none });
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.on = false;
  }
}

function setCell(row: Row, f: Field, l: string, v: string, origin: Origin = 'hand') {
  row.draft[f][l] = v;
  if (isChanged(row, f, l)) row.origin[`${f}:${l}`] = origin;
  else delete row.origin[`${f}:${l}`];
  if (row.status !== 'saving') { row.status = 'idle'; row.error = ''; }
}
function onInput(row: Row, f: Field, l: string, e: Event) {
  setCell(row, f, l, (e.target as HTMLInputElement).value);
}
function resetRow(row: Row) {
  row.draft = { labels: {}, descriptions: {}, aliases: {} };
  row.origin = {};
  row.error = '';
  row.status = 'idle';
}
function resetAll() {
  if (changeCount.value && !window.confirm(t('Drop all {n} unsaved changes?', { n: changeCount.value }))) return;
  rows.value.forEach(resetRow);
}
function cellClass(row: Row, f: Field, l: string, problems: Record<string, string>) {
  return { 'is-empty': isEmpty(row, f, l), 'is-changed': isChanged(row, f, l), 'is-bad': !!problems[`${f}:${l}`] };
}
function cellTitle(row: Row, f: Field, l: string, problems: Record<string, string>): string {
  const p = problems[`${f}:${l}`];
  if (p === 'same') return t('Label and description must differ.');
  if (p === 'long') return t('At most 250 characters.');
  const o = row.origin[`${f}:${l}`];
  if (o) return `${t(ORIGIN_LABEL[o])}: ${t('was')} “${current(row, f, l)}”`;
  return '';
}

function fillFromSitelinks() {
  let n = 0;
  for (const row of rows.value) {
    if (row.terms.missing) continue;
    for (const l of s.languages) {
      const sug = row.terms.suggest?.[l];
      if (sug && isEmpty(row, 'labels', l)) { setCell(row, 'labels', l, sug, 'sitelink'); n++; }
    }
  }
  s.field = 'labels';
  notice.value = t('{n} labels suggested from Wikipedia titles.', { n });
}

async function fillByTranslation() {
  const f = mtField.value;
  const from = s.sourceLang.trim().toLowerCase();
  const targets = s.languages.filter((l) => l !== from);
  const jobs: { lang: string; rows: Row[] }[] = targets.map((l) => ({
    lang: l,
    rows: rows.value.filter((r) => !r.terms.missing && !isEmpty(r, f, from) && isEmpty(r, f, l)),
  })).filter((j) => j.rows.length);
  Object.assign(fill, { running: true, stopping: false, done: 0, total: jobs.reduce((n, j) => n + j.rows.length, 0), what: t('Machine translation') });
  error.value = '';
  let n = 0;
  try {
    for (const job of jobs) {
      for (let i = 0; i < job.rows.length && !fill.stopping; i += 100) {
        const part = job.rows.slice(i, i + 100);
        try {
          const r = await post<{ texts: string[] }>('/api/labels/translate', { from, to: job.lang, texts: part.map((row) => clean(value(row, f, from))) });
          r.texts.forEach((x, k) => {
            const row = part[k];
            const v = clean(x || '');
            if (v && isEmpty(row, f, job.lang)) { setCell(row, f, job.lang, v, 'mt'); n++; }
          });
        } catch (e) {
          error.value = `${job.lang}: ${errText(e)}`;
        }
        fill.done += part.length;
      }
      if (fill.stopping) break;
    }
    notice.value = t('{n} values suggested by machine translation.', { n });
    s.field = f;
  } finally {
    fill.running = false;
  }
}

function copyLabels() {
  const from = s.copyFrom.trim().toLowerCase();
  const targets = s.languages.filter((l) => l !== from);
  const scripts = new Map(targets.map((l) => [l, scriptOf(langByCode.value.get(l)?.autonym || '')]));
  if (!window.confirm(t('Copy the {from} label into empty labels of {n} languages{same}?', { from, n: targets.length, same: s.sameScript ? t(' written in the same script') : '' }))) return;
  let n = 0;
  for (const row of rows.value) {
    if (row.terms.missing) continue;
    const text = clean(value(row, 'labels', from));
    if (!text) continue;
    const script = scriptOf(text);
    for (const l of targets) {
      if (!isEmpty(row, 'labels', l)) continue;
      if (s.sameScript && (!script || scripts.get(l) !== script)) continue;
      setCell(row, 'labels', l, text, 'copy');
      n++;
    }
  }
  s.field = 'labels';
  notice.value = t('{n} labels copied.', { n });
}

async function saveRow(row: Row): Promise<'saved' | 'unchanged' | 'failed'> {
  if (Object.keys(problemsOf(row)).length) {
    row.status = 'failed';
    row.error = t('Fix the marked cells first.');
    log.value.unshift({ id: row.terms.id, ok: false, text: row.error, revid: null });
    return 'failed';
  }
  const payload = payloadOf(row);
  if (!Object.keys(payload).length) { row.status = 'unchanged'; return 'unchanged'; }
  row.status = 'saving';
  row.error = '';
  try {
    const r = await post<{ revid: number | null; nochange: boolean; count: number; languages: string[] }>('/api/labels/save', {
      id: row.terms.id, baserevid: row.terms.revid || undefined, ...payload, note: s.note,
    });
    row.revid = r.revid;
    row.status = r.nochange ? 'unchanged' : 'saved';
    log.value.unshift({ id: row.terms.id, ok: true, text: r.nochange ? t('No change') : t('{n} changes in {langs}', { n: r.count, langs: r.languages.join(', ') }), revid: r.nochange ? null : r.revid });
    await reloadRow(row);
    return row.status;
  } catch (e) {
    row.status = 'failed';
    row.error = errText(e);
    log.value.unshift({ id: row.terms.id, ok: false, text: row.error, revid: null });
    return 'failed';
  }
}

async function gate(): Promise<boolean> {
  while (batch.paused && !batch.stopping) await new Promise<void>((r) => { wake = r; });
  return !batch.stopping;
}
async function wait(seconds: number) {
  const end = Date.now() + Math.max(0, seconds) * 1000;
  while (Date.now() < end && !batch.stopping) await sleep(Math.min(250, end - Date.now()));
}
function pause() { batch.paused = true; }
function resume() { batch.paused = false; const w = wake; wake = null; if (w) w(); }
function stop() { batch.stopping = true; batch.paused = false; const w = wake; wake = null; if (w) w(); }

async function saveOne(row: Row) {
  if (batch.running) return;
  await saveRow(row);
}

async function saveAll() {
  const queue = [...changedRows.value];
  if (!queue.length || batch.running) return;
  if (!window.confirm(t('Save {n} items on Wikidata?', { n: queue.length }))) return;
  Object.assign(batch, { running: true, paused: false, stopping: false, done: 0, total: queue.length, current: '' });
  try {
    for (let i = 0; i < queue.length; i++) {
      if (!(await gate())) break;
      batch.current = queue[i].terms.id;
      const r = await saveRow(queue[i]);
      batch.done++;
      if (i < queue.length - 1 && r === 'saved') await wait(s.delay);
    }
  } finally {
    Object.assign(batch, { running: false, paused: false, stopping: false, current: '' });
  }
}

const statusBadge = (row: Row) => ({
  saving: ['bg-blue-lt', 'Saving…'],
  saved: ['bg-green-lt', 'Saved'],
  failed: ['bg-red-lt', 'Error'],
  unchanged: ['bg-secondary-lt', 'No change'],
  idle: ['', ''],
}[row.status]);
</script>

<template>
  <div class="wi-tool wi-labels">
    <div class="row g-3">
      <div class="col-12 col-xl-4 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-list-numbers me-1"></i>{{ t('Items') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Item ids')" :help="t('Q-ids or Wikidata links, one per line or separated by spaces. {n} found.', { n: ids.length })">
              <textarea v-model="idsText" class="form-control wi-mono" rows="6" placeholder="Q42&#10;Q1354"></textarea>
            </ZField>
            <ZFold :title="t('Items of pages on a wiki')" :description="t('Takes the Wikidata item linked to each page.')" icon="world">
              <ZField :label="t('Wiki')">
                <input v-model.trim="s.pickWiki" class="form-control" list="wi-labels-wikis" placeholder="bnwiki" />
                <datalist id="wi-labels-wikis"><option v-for="w in wikiOptions" :key="w" :value="w"></option></datalist>
              </ZField>
              <PageListPicker v-if="s.pickWiki" :wiki="s.pickWiki" @add="addFromPages($event, false)" @replace="addFromPages($event, true)" />
            </ZFold>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-language me-1"></i>{{ t('Languages') }}</h3></div>
          <div class="card-body">
            <div v-if="langError" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span class="wi-grow">{{ langError }}</span><button type="button" class="btn btn-sm" @click="loadLanguages">{{ t('Try again') }}</button></div>
            <LanguagePicker v-model="s.languages" :languages="allLangs" :max="MAX_LANGS" />
            <div class="wi-two wi-flush-top">
              <ZField :label="t('Source language')" :help="t('Translations start from this language.')">
                <input v-model.trim="s.sourceLang" class="form-control" list="wi-labels-langs" />
              </ZField>
              <ZField :label="t('Copy labels from')" :help="t('For example mul or en.')">
                <input v-model.trim="s.copyFrom" class="form-control" list="wi-labels-langs" />
              </ZField>
            </div>
            <datalist id="wi-labels-langs"><option v-for="l in allLangs" :key="l.code" :value="l.code">{{ l.name }}</option></datalist>
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="busy || !ids.length || !s.languages.length" @click="load"><i class="ti ti-download me-1"></i>{{ rows.length ? t('Load again') : t('Load') }}</button>
            </div>
            <div v-if="loading.on" class="progress wi-progress" role="progressbar" :aria-label="t('Progress')"><div class="progress-bar" :style="{ width: (loading.total ? Math.round(loading.done / loading.total * 100) : 0) + '%' }"></div></div>
            <div v-if="langsStale" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('The language set changed. Load again to read the new languages.') }}</span></div>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-wand me-1"></i>{{ t('Fill empty cells') }}</h3></div>
          <div class="card-body">
            <div class="list-group">
              <div class="list-group-item">
                <div class="wi-row">
                  <span class="wi-grow">{{ t('Labels from the title of each language’s Wikipedia article, without disambiguation brackets.') }}</span>
                  <button type="button" class="btn btn-sm" :disabled="busy || !rows.length" @click="fillFromSitelinks"><i class="ti ti-brand-wikipedia me-1"></i>{{ t('Suggest') }}</button>
                </div>
              </div>
              <div class="list-group-item">
                <div class="wi-row">
                  <span class="wi-grow">{{ mtField === 'labels' ? t('Translate {lang} labels with MinT.', { lang: s.sourceLang }) : t('Translate {lang} descriptions with MinT.', { lang: s.sourceLang }) }}</span>
                  <button type="button" class="btn btn-sm" :disabled="busy || !rows.length || !s.sourceLang" @click="fillByTranslation"><i class="ti ti-language me-1"></i>{{ t('Translate') }}</button>
                </div>
              </div>
              <div class="list-group-item">
                <div class="wi-row">
                  <span class="wi-grow">{{ t('Copy the {lang} label into empty labels.', { lang: s.copyFrom }) }}</span>
                  <button type="button" class="btn btn-sm" :disabled="busy || !rows.length || !s.copyFrom" @click="copyLabels"><i class="ti ti-copy me-1"></i>{{ t('Copy') }}</button>
                </div>
                <label class="form-check wi-flush-top">
                  <input v-model="s.sameScript" class="form-check-input" type="checkbox" />
                  <span class="form-check-label">{{ t('Only languages written in the same script') }}</span>
                </label>
              </div>
            </div>
            <template v-if="fill.running">
              <div class="progress wi-progress" role="progressbar" :aria-label="t('Progress')"><div class="progress-bar" :style="{ width: (fill.total ? Math.round(fill.done / fill.total * 100) : 0) + '%' }"></div></div>
              <div class="wi-actions">
                <span class="text-secondary">{{ fill.what }}: {{ t('{done} of {total} done', { done: fill.done, total: fill.total }) }}</span>
                <button type="button" class="btn btn-sm btn-outline-danger" :disabled="fill.stopping" @click="fill.stopping = true"><i class="ti ti-player-stop me-1"></i>{{ t('Stop') }}</button>
              </div>
            </template>
            <p class="form-hint wi-flush-top">{{ t('Suggestions only fill empty cells and are not saved until you save them.') }}</p>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-settings me-1"></i>{{ t('Saving') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Edit summary note')" :help="t('Added after the automatic summary.')">
              <input v-model="s.note" class="form-control" maxlength="200" />
            </ZField>
            <div class="wi-two">
              <ZField :label="t('Delay between edits (seconds)')">
                <input v-model.number="s.delay" class="form-control" type="number" min="0" max="120" />
              </ZField>
              <ZField :label="t('Items per page')">
                <select v-model.number="s.pageSize" class="form-select">
                  <option v-for="n in [25, 50, 100, 200]" :key="n" :value="n">{{ n }}</option>
                </select>
              </ZField>
            </div>
          </div>
        </div>
      </div>

      <div class="col-12 col-xl-8 wi-col">
        <div v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>
        <div v-if="notice" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ notice }}</span></div>

        <div class="card">
          <div class="card-header">
            <ul class="nav nav-tabs card-header-tabs" role="tablist">
              <li v-for="tab in FIELD_TABS" :key="tab.value" class="nav-item">
                <button type="button" class="nav-link" :class="{ active: s.field === tab.value }" role="tab" :aria-selected="s.field === tab.value" @click="s.field = tab.value"><i :class="`ti ti-${tab.icon} me-1`"></i>{{ t(tab.label) }}</button>
              </li>
            </ul>
          </div>
          <div v-if="!rows.length" class="card-body text-secondary">{{ t('Give item ids and languages, then load them.') }}</div>
          <template v-else>
            <div class="card-body wi-lab-bar">
              <span class="badge bg-red-lt">{{ t('{n} empty', { n: emptyCount }) }}</span>
              <span class="badge bg-blue-lt">{{ t('{n} changed', { n: changeCount }) }}</span>
              <label class="form-check mb-0">
                <input v-model="s.onlyEmpty" class="form-check-input" type="checkbox" />
                <span class="form-check-label">{{ t('Only items with empty cells') }}</span>
              </label>
              <span v-if="s.field === 'aliases'" class="text-secondary">{{ t('Separate aliases with |') }}</span>
            </div>
            <div class="table-responsive wi-lab-scroll">
              <table class="table card-table wi-lab-table">
                <thead>
                  <tr>
                    <th class="wi-lab-item">{{ t('Item') }}</th>
                    <th v-for="l in s.languages" :key="l" :title="langName(l)">{{ l }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="row in pageRows" :key="row.terms.id">
                    <th class="wi-lab-item" scope="row">
                      <a :href="wikidataUrl(row.terms.id)" target="_blank" rel="noopener">{{ row.terms.id }}</a>
                      <span v-if="statusBadge(row)[0]" class="badge ms-1" :class="statusBadge(row)[0]">{{ t(statusBadge(row)[1]) }}</span>
                      <div class="wi-lab-sub">{{ row.terms.missing ? t('Not found') : rowLabel(row) }}</div>
                    </th>
                    <td v-for="l in s.languages" :key="l" class="wi-lab-cell" :class="cellClass(row, s.field, l, probs.get(row) || {})">
                      <input
                        v-if="!row.terms.missing"
                        class="form-control form-control-sm"
                        :value="value(row, s.field, l)"
                        :title="cellTitle(row, s.field, l, probs.get(row) || {})"
                        :aria-label="`${row.terms.id} ${l}`"
                        :disabled="row.status === 'saving'"
                        @input="onInput(row, s.field, l, $event)"
                      />
                      <span v-if="row.origin[`${s.field}:${l}`] && row.origin[`${s.field}:${l}`] !== 'hand'" class="wi-lab-origin">{{ t(ORIGIN_LABEL[row.origin[`${s.field}:${l}`]]) }}</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div v-if="pageCount > 1" class="card-body wi-lab-bar">
              <button type="button" class="btn btn-sm" :disabled="page === 0" @click="page--"><i class="ti ti-chevron-left"></i>{{ t('Previous') }}</button>
              <span>{{ t('Page {page} of {pages}', { page: page + 1, pages: pageCount }) }}</span>
              <button type="button" class="btn btn-sm" :disabled="page >= pageCount - 1" @click="page++">{{ t('Next') }}<i class="ti ti-chevron-right"></i></button>
            </div>
          </template>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-checklist me-1"></i>{{ t('Review and save') }}</h3></div>
          <div class="card-body">
            <LoginCard v-if="!boot.user" :what="t('Log in to save labels on Wikidata.')" />
            <p v-if="!changedRows.length" class="text-secondary mb-0">{{ t('No changes yet. Edit cells or use the suggestions.') }}</p>
            <template v-else>
              <div class="wi-actions">
                <button type="button" class="btn btn-primary" :disabled="!boot.user || batch.running" @click="saveAll"><i class="ti ti-device-floppy me-1"></i>{{ t('Save all ({n} items)', { n: changedRows.length }) }}</button>
                <button type="button" class="btn btn-ghost-secondary" :disabled="batch.running" @click="resetAll"><i class="ti ti-arrow-back-up me-1"></i>{{ t('Discard all') }}</button>
                <template v-if="batch.running">
                  <button v-if="!batch.paused" type="button" class="btn btn-sm" :disabled="batch.stopping" @click="pause"><i class="ti ti-player-pause me-1"></i>{{ t('Pause') }}</button>
                  <button v-else type="button" class="btn btn-sm btn-primary" @click="resume"><i class="ti ti-player-play me-1"></i>{{ t('Resume') }}</button>
                  <button type="button" class="btn btn-sm btn-outline-danger" :disabled="batch.stopping" @click="stop"><i class="ti ti-player-stop me-1"></i>{{ batch.stopping ? t('Stopping…') : t('Stop') }}</button>
                </template>
              </div>
              <template v-if="batch.running || batch.total">
                <div class="progress wi-progress" role="progressbar" :aria-label="t('Progress')" :aria-valuenow="progress" aria-valuemin="0" aria-valuemax="100"><div class="progress-bar" :style="{ width: progress + '%' }"></div></div>
                <p class="form-hint">{{ t('{done} of {total} done', { done: batch.done, total: batch.total }) }}<template v-if="batch.current"> · {{ batch.paused ? t('Paused') : t('Now: {title}', { title: batch.current }) }}</template></p>
              </template>
              <div v-for="row in changedRows.slice(0, 100)" :key="row.terms.id" class="wi-lab-review">
                <div class="wi-row">
                  <a class="wi-grow" :href="wikidataUrl(row.terms.id)" target="_blank" rel="noopener"><strong>{{ row.terms.id }}</strong> {{ rowLabel(row) }}</a>
                  <button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="row.status === 'saving'" @click="resetRow(row)"><i class="ti ti-arrow-back-up me-1"></i>{{ t('Reset') }}</button>
                  <button type="button" class="btn btn-sm btn-primary" :disabled="!boot.user || batch.running || row.status === 'saving'" @click="saveOne(row)"><i class="ti ti-device-floppy me-1"></i>{{ t('Save item') }}</button>
                </div>
                <div v-if="row.error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ row.error }}</span></div>
                <div class="table-responsive">
                  <table class="table table-sm wi-lab-diff">
                    <tbody>
                      <tr v-for="c in changesOf(row)" :key="`${c.field}:${c.lang}`" :class="{ 'is-bad': !!problemsOf(row)[`${c.field}:${c.lang}`] }">
                        <td class="wi-lab-k"><code>{{ c.lang }}</code> {{ t(FIELD_TABS.find((x) => x.value === c.field)!.label) }}</td>
                        <td><del v-if="c.before">{{ c.before }}</del><span v-else class="text-secondary">—</span></td>
                        <td><ins v-if="c.after">{{ c.after }}</ins><span v-else class="text-danger">{{ t('(removed)') }}</span><span v-if="c.origin && c.origin !== 'hand'" class="wi-lab-origin">{{ t(ORIGIN_LABEL[c.origin]) }}</span></td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
              <p v-if="changedRows.length > 100" class="form-hint">{{ t('{n} more items with changes are not shown here.', { n: changedRows.length - 100 }) }}</p>
            </template>
            <ul v-if="log.length" class="wi-log">
              <li v-for="(x, i) in log.slice(0, 200)" :key="i" :class="x.ok ? 'is-saved' : 'is-error'">
                <a :href="wikidataUrl(x.id)" target="_blank" rel="noopener">{{ x.id }}</a> — {{ x.text }}
                <a v-if="x.revid" :href="wikidataDiff(x.revid)" target="_blank" rel="noopener" class="ms-1">{{ t('diff') }}</a>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-lab-bar { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem 1rem; padding-top: .75rem; padding-bottom: .75rem; }
.wi-lab-scroll { max-height: 70vh; overflow: auto; }
.wi-lab-table { min-width: 100%; width: max-content; }
.wi-lab-table thead th { position: sticky; top: 0; z-index: 2; background: var(--z-surface, #fff); }
.wi-lab-table .wi-lab-item { position: sticky; left: 0; z-index: 1; background: var(--z-surface, #fff); min-width: 9rem; max-width: 14rem; white-space: normal; }
.wi-lab-table thead .wi-lab-item { z-index: 3; }
.wi-lab-sub { font-weight: 400; font-size: .8125rem; color: var(--z-muted, #72777d); overflow-wrap: anywhere; }
.wi-lab-cell { min-width: 11rem; vertical-align: top; }
.wi-lab-cell.is-empty .form-control { background: color-mix(in srgb, var(--wm-red, #d73333) 7%, transparent); }
.wi-lab-cell.is-changed .form-control { background: color-mix(in srgb, var(--wm-yellow, #edab00) 18%, transparent); border-color: var(--wm-yellow, #edab00); }
.wi-lab-cell.is-bad .form-control { border-color: var(--wm-red, #d73333); box-shadow: 0 0 0 1px var(--wm-red, #d73333); }
.wi-lab-origin { display: block; font-size: .72rem; color: var(--z-muted, #72777d); margin-top: .15rem; }
.wi-lab-review { border-top: 1px solid var(--z-border, #eaecf0); padding: .75rem 0; }
.wi-lab-review:first-of-type { border-top: 0; }
.wi-lab-diff { margin: .5rem 0 0; }
.wi-lab-diff td { overflow-wrap: anywhere; }
.wi-lab-diff .wi-lab-k { white-space: nowrap; width: 1%; }
.wi-lab-diff del { background: #feeec8; text-decoration: none; }
.wi-lab-diff ins { background: #d8ecff; text-decoration: none; }
.wi-lab-diff tr.is-bad td { color: var(--wm-red, #d73333); }
</style>
