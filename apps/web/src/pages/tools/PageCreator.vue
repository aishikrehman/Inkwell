<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { boot, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { sleep } from '@/lib/settings';
import { readStore, writeStore } from '@/lib/store';
import { diffUrl, pageUrl, target, targetWiki } from '@/lib/wikis';
import ZField from '@/components/z/ZField.vue';
import ZFold from '@/components/z/ZFold.vue';
import ZModal from '@/components/z/ZModal.vue';
import DiffTable from '@/components/DiffTable.vue';
import LoginCard from '@/components/LoginCard.vue';

type Format = 'blocks' | 'table';
type TitleMode = 'bold' | 'heading' | 'line';
type Mode = 'create' | 'append' | 'prepend' | 'overwrite';
type Problem = 'notitle' | 'empty' | 'duplicate' | 'badtitle' | 'long';
type State = 'pending' | 'saved' | 'skipped' | 'nochange' | 'error';

interface Draft { index: number; title: string; text: string; problem?: Problem }
interface PageState { title: string; normalized: string; exists: boolean; redirect: boolean; invalid: boolean; length: number; revid: number }
interface Row extends Draft { checked: boolean; status: PageState | null; state: State; message: string; revid: number | null }
interface Plan { exists: boolean; revid: number; title: string; skip: boolean; text: string | null; diff: string }
interface Saved { title: string; revid: number | null; nochange: boolean; skipped: boolean; created: boolean; summary: string }
interface Settings {
  format: Format; start: string; end: string; titleMode: TitleMode; stripTitle: boolean; keepMarkers: boolean;
  delimiter: string; titleColumn: string; titleTemplate: string; template: string;
  mode: Mode; summary: string; delay: number; minor: boolean; reviewExisting: boolean;
}

const KEY = 'wi-pagecreator:settings';
const PAGE_SIZE = 100;
const DEFAULTS: Settings = {
  format: 'blocks', start: '{{-start-}}', end: '{{-stop-}}', titleMode: 'bold', stripTitle: false, keepMarkers: false,
  delimiter: '', titleColumn: '', titleTemplate: '', template: '',
  mode: 'create', summary: '', delay: 5, minor: false, reviewExisting: true,
};
const stored = readStore<Partial<Settings>>(KEY, {});
const s = reactive<Settings>({ ...DEFAULTS });
for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) if (stored[k] !== undefined && typeof stored[k] === typeof DEFAULTS[k]) (s as Record<string, unknown>)[k] = stored[k];
watch(s, (v) => writeStore(KEY, v), { deep: true });

const FORMATS: { value: Format; label: string; icon: string }[] = [
  { value: 'blocks', label: 'Text with markers', icon: 'file-text' },
  { value: 'table', label: 'Table (CSV/TSV)', icon: 'table' },
];
const MODES: { value: Mode; label: string; help: string }[] = [
  { value: 'create', label: 'Skip existing pages', help: 'Only creates pages that do not exist yet.' },
  { value: 'append', label: 'Add to the end', help: 'Existing pages get the text at the end.' },
  { value: 'prepend', label: 'Add to the top', help: 'Existing pages get the text at the top.' },
  { value: 'overwrite', label: 'Replace existing pages', help: 'Existing pages lose their text. You will be asked to confirm.' },
];
const PROBLEM: Record<Problem, string> = {
  notitle: 'No title found', empty: 'Empty text', duplicate: 'Same title twice', badtitle: 'Not a valid title', long: 'Text too long',
};
const STATE_ICON: Record<string, string> = { pending: 'clock', saved: 'circle-check', nochange: 'equal', skipped: 'player-skip-forward', error: 'alert-circle' };
const STATE_BADGE: Record<State, string> = { pending: '', saved: 'bg-green-lt', skipped: 'bg-orange-lt', nochange: 'bg-blue-lt', error: 'bg-red-lt' };
const STATE_LABEL: Record<State, string> = { pending: '', saved: 'Saved', skipped: 'Skipped', nochange: 'No change', error: 'Error' };

const input = ref('');
const fileName = ref('');
const fileInput = ref<HTMLInputElement | null>(null);
const headers = ref<string[]>([]);
const unknown = ref<string[]>([]);
const rows = ref<Row[]>([]);
const reading = reactive({ on: false, done: 0, total: 0 });
const error = ref('');
const notice = ref('');
const page = ref(0);
const filter = ref<'all' | 'new' | 'exists' | 'problem'>('all');
const preview = reactive({ row: null as Row | null, tab: 'render' as 'render' | 'text' | 'diff', html: null as string | null, plan: null as Plan | null, err: '' });
const run = reactive({ running: false, paused: false, stopping: false, done: 0, total: 0, current: '' });
const review = ref<{ row: Row; plan: Plan } | null>(null);
const confirmOpen = ref(false);
const log = ref<{ id: number; title: string; ok: boolean; text: string; revid: number | null }[]>([]);
let logId = 1;
let wake: (() => void) | null = null;
let decide: ((v: 'save' | 'skip') => void) | null = null;
let confirmDone: ((ok: boolean) => void) | null = null;

const busy = computed(() => reading.on || run.running);
const usable = (r: Row) => !r.problem && !!r.status && !r.status.invalid;
const willSkip = (r: Row) => s.mode === 'create' && !!r.status?.exists;
const queue = computed(() => rows.value.filter((r) => r.checked && usable(r) && r.state === 'pending' && !willSkip(r)));
const counts = computed(() => {
  const c = { total: rows.value.length, new: 0, exists: 0, problem: 0, checked: 0 };
  for (const r of rows.value) {
    if (r.problem || r.status?.invalid) c.problem++;
    else if (r.status?.exists) c.exists++;
    else if (r.status) c.new++;
    if (r.checked) c.checked++;
  }
  return c;
});
const overwriteCount = computed(() => queue.value.filter((r) => r.status?.exists).length);
const shown = computed(() => rows.value.filter((r) => {
  if (filter.value === 'new') return !!r.status && !r.status.exists && usable(r);
  if (filter.value === 'exists') return !!r.status?.exists;
  if (filter.value === 'problem') return !usable(r);
  return true;
}));
const pageCount = computed(() => Math.max(1, Math.ceil(shown.value.length / PAGE_SIZE)));
const pageRows = computed(() => shown.value.slice(page.value * PAGE_SIZE, (page.value + 1) * PAGE_SIZE));
const progress = computed(() => (run.total ? Math.round((run.done / run.total) * 100) : 0));
const canStart = computed(() => !run.running && !!targetWiki.value && !!boot.user && queue.value.length > 0);
const autoSummary = computed(() => ({
  create: t('Bulk page creator: new page'),
  append: t('Bulk page creator: text added at the end'),
  prepend: t('Bulk page creator: text added at the top'),
  overwrite: t('Bulk page creator: page text replaced'),
}[s.mode]));
const unknownList = computed(() => unknown.value.map((u) => '{' + u + '}').join(', '));
const placeholderHint = computed(() => headers.value.map((h) => `{${h}}`).join(' '));
const delay = computed({ get: () => String(s.delay), set: (v: string) => { s.delay = Math.max(0, Math.min(120, Number(v) || 0)); } });

watch(pageCount, (n) => { if (page.value >= n) page.value = n - 1; });
watch(filter, () => { page.value = 0; });
watch(() => s.format, () => { headers.value = []; unknown.value = []; });

async function loadFile(e: Event) {
  const el = e.target as HTMLInputElement;
  const file = el.files?.[0];
  el.value = '';
  if (!file) return;
  if (file.size > 6_000_000) { error.value = t('The file is larger than 6 MB.'); return; }
  input.value = await file.text();
  fileName.value = file.name;
  if (/\.(csv|tsv)$/i.test(file.name)) s.format = 'table';
  else if (/\.txt$/i.test(file.name) && s.format === 'table' && input.value.includes(s.start)) s.format = 'blocks';
  if (/\.tsv$/i.test(file.name)) s.delimiter = '\t';
}

function insert(h: string) {
  s.template += `{${h}}`;
}

async function readPages() {
  if (rows.value.some((r) => r.state === 'saved') && !window.confirm(t('Reading again clears the current list. Continue?'))) return;
  error.value = '';
  notice.value = '';
  preview.row = null;
  if (!input.value.trim()) { error.value = t('Paste or upload some text first.'); return; }
  if (!targetWiki.value) { error.value = t('Choose a target wiki to start.'); return; }
  reading.on = true;
  try {
    const body = s.format === 'table'
      ? { format: 'table', text: input.value, delimiter: s.delimiter, titleColumn: s.titleColumn, titleTemplate: s.titleTemplate, template: s.template }
      : { format: 'blocks', text: input.value, start: s.start, end: s.end, titleMode: s.titleMode, stripTitle: s.stripTitle, keepMarkers: s.keepMarkers };
    const r = await post<{ pages: Draft[]; headers?: string[]; unknown?: string[] }>('/api/pagecreator/parse', body);
    if (r.headers) {
      headers.value = r.headers;
      if (!s.titleColumn || !r.headers.some((h) => h.toLowerCase() === s.titleColumn.toLowerCase())) s.titleColumn = r.headers[0] || '';
    }
    unknown.value = r.unknown || [];
    rows.value = r.pages.map((p) => ({ ...p, checked: !p.problem, status: null, state: 'pending', message: '', revid: null }));
    page.value = 0;
    if (!rows.value.length) { notice.value = s.format === 'table' ? t('No rows found under the header line.') : t('No page blocks found between the markers.'); return; }
    await checkStatus();
  } catch (e) {
    error.value = errText(e);
  } finally {
    reading.on = false;
  }
}

async function checkStatus() {
  const wiki = targetWiki.value;
  if (!wiki) return;
  const list = rows.value.filter((r) => !r.problem);
  Object.assign(reading, { on: true, done: 0, total: list.length });
  try {
    for (let i = 0; i < list.length; i += 500) {
      const part = list.slice(i, i + 500);
      const r = await post<{ pages: PageState[] }>('/api/pagecreator/status', { wiki: wiki.dbname, titles: part.map((x) => x.title) });
      const by = new Map(r.pages.map((p) => [p.title, p]));
      for (const row of part) {
        row.status = by.get(row.title) || null;
        if (row.status?.invalid) row.checked = false;
        if (row.status?.exists && s.mode === 'create') row.checked = false;
      }
      reading.done = Math.min(list.length, i + 500);
    }
  } finally {
    reading.on = false;
  }
}

watch(() => s.mode, (m) => {
  for (const r of rows.value) if (r.status?.exists && usable(r) && r.state === 'pending') r.checked = m !== 'create';
});

function setAll(v: boolean) {
  for (const r of shown.value) if (usable(r) && !willSkip(r)) r.checked = v;
}

async function showPreview(row: Row, tab: 'render' | 'text' | 'diff' = preview.row === row ? preview.tab : 'render') {
  const wiki = targetWiki.value;
  if (!wiki) return;
  Object.assign(preview, { row, tab, err: '' });
  if (tab === 'render') {
    preview.html = null;
    try {
      preview.html = (await post<{ html: string }>('/api/preview', { wiki: wiki.dbname, title: row.title, text: row.text })).html;
    } catch (e) {
      preview.err = errText(e);
      preview.html = '';
    }
  } else if (tab === 'diff') {
    preview.plan = null;
    try {
      preview.plan = await post<Plan>('/api/pagecreator/plan', { wiki: wiki.dbname, title: row.title, text: row.text, mode: s.mode });
    } catch (e) {
      preview.err = errText(e);
    }
  }
}

function note(row: Row, state: State, text: string, revid: number | null = null) {
  Object.assign(row, { state, message: text, revid });
  log.value.unshift({ id: logId++, title: row.title, ok: state === 'saved' || state === 'nochange' || state === 'skipped', text, revid });
  if (log.value.length > 1000) log.value.length = 1000;
}

async function gate(): Promise<boolean> {
  while (run.paused && !run.stopping) await new Promise<void>((r) => { wake = r; });
  return !run.stopping;
}
async function wait(seconds: number) {
  const end = Date.now() + Math.max(0, seconds) * 1000;
  while (Date.now() < end && !run.stopping) await sleep(Math.min(250, end - Date.now()));
}
function pause() { run.paused = true; }
function resume() { run.paused = false; const w = wake; wake = null; if (w) w(); }
function stop() {
  run.stopping = true;
  run.paused = false;
  const w = wake; wake = null; if (w) w();
  const d = decide; decide = null; if (d) d('skip');
}
function choose(v: 'save' | 'skip') { const d = decide; decide = null; if (d) d(v); }
function ask(): Promise<boolean> {
  confirmOpen.value = true;
  return new Promise((r) => { confirmDone = r; });
}
function answer(ok: boolean) {
  confirmOpen.value = false;
  const d = confirmDone; confirmDone = null; if (d) d(ok);
}

async function saveRow(row: Row, mode: Mode, baseRevid?: number): Promise<boolean> {
  const wiki = targetWiki.value!;
  try {
    const r = await post<Saved>('/api/pagecreator/save', {
      wiki: wiki.dbname, title: row.title, text: row.text, mode, summary: s.summary.trim(), minor: s.minor, baseRevid, confirmOverwrite: mode === 'overwrite',
    });
    if (r.skipped) note(row, 'skipped', t('The page already exists'));
    else if (r.nochange) note(row, 'nochange', t('No change needed'));
    else note(row, 'saved', r.created ? t('Created') : t('Edited'), r.revid);
    if (row.status && !r.skipped) row.status.exists = true;
    return !r.skipped && !r.nochange;
  } catch (e) {
    note(row, 'error', errText(e));
    return false;
  }
}

async function start() {
  const wiki = targetWiki.value;
  if (!canStart.value || !wiki) return;
  if (!(await ask())) return;
  const todo = [...queue.value];
  Object.assign(run, { running: true, paused: false, stopping: false, done: 0, total: todo.length, current: '' });
  try {
    for (let i = 0; i < todo.length; i++) {
      const row = todo[i];
      if (!(await gate())) break;
      run.current = row.title;
      let saved = false;
      const existing = !!row.status?.exists && s.mode !== 'create';
      if (existing && s.reviewExisting) {
        try {
          const plan = await post<Plan>('/api/pagecreator/plan', { wiki: wiki.dbname, title: row.title, text: row.text, mode: s.mode });
          if (plan.skip) note(row, 'skipped', t('The page already exists'));
          else {
            review.value = { row, plan };
            const c = await new Promise<'save' | 'skip'>((r) => { decide = r; });
            review.value = null;
            if (run.stopping) break;
            if (c === 'skip') note(row, 'skipped', t('Skipped'));
            else saved = await saveRow(row, plan.exists ? s.mode : 'create', s.mode === 'overwrite' ? plan.revid || undefined : undefined);
          }
        } catch (e) {
          note(row, 'error', errText(e));
        }
      } else {
        saved = await saveRow(row, existing ? s.mode : 'create', s.mode === 'overwrite' ? row.status?.revid || undefined : undefined);
      }
      run.done++;
      if (saved && i < todo.length - 1) await wait(s.delay);
    }
  } finally {
    review.value = null;
    Object.assign(run, { running: false, paused: false, stopping: false, current: '' });
  }
}

function retryFailed() {
  for (const r of rows.value) if (r.state === 'error' || r.state === 'skipped') { r.state = 'pending'; r.message = ''; }
}

function statusBadge(r: Row): [string, string] {
  if (r.problem) return ['bg-red-lt', PROBLEM[r.problem]];
  if (!r.status) return ['bg-secondary-lt', reading.on ? 'Checking…' : 'Unknown'];
  if (r.status.invalid) return ['bg-red-lt', 'Not a valid title'];
  if (r.status.redirect) return ['bg-orange-lt', 'Redirect exists'];
  if (r.status.exists) return ['bg-orange-lt', 'Exists'];
  return ['bg-green-lt', 'New'];
}
</script>

<template>
  <div class="wi-tool wi-pagecreator">
    <div class="row g-3">
      <div class="col-12 col-xl-5 wi-col">
        <div class="card">
          <div class="card-header">
            <ul class="nav nav-tabs card-header-tabs" role="tablist">
              <li v-for="f in FORMATS" :key="f.value" class="nav-item">
                <button type="button" class="nav-link" :class="{ active: s.format === f.value }" role="tab" :aria-selected="s.format === f.value" :disabled="busy" @click="s.format = f.value"><i :class="`ti ti-${f.icon} me-1`"></i>{{ t(f.label) }}</button>
              </li>
            </ul>
          </div>
          <div class="card-body">
            <ZField :label="s.format === 'table' ? t('Table') : t('Text')" :help="s.format === 'table' ? t('The first line holds the column names. Comma, tab, semicolon or | separated.') : t('Each page sits between the start and end markers.')">
              <textarea v-model="input" class="form-control wi-wikitext" rows="10" spellcheck="false" :placeholder="s.format === 'table' ? 'title,population\nDhaka,10000000' : `${s.start}\n'''Title''' text…\n${s.end}`"></textarea>
            </ZField>
            <div class="wi-actions">
              <button type="button" class="btn" :disabled="busy" @click="fileInput?.click()"><i class="ti ti-upload me-1"></i>{{ t('Upload a file') }}</button>
              <input ref="fileInput" type="file" accept=".txt,.csv,.tsv,text/plain,text/csv,text/tab-separated-values" hidden @change="loadFile" />
              <span v-if="fileName" class="wi-hint">{{ fileName }}</span>
            </div>

            <template v-if="s.format === 'blocks'">
              <div class="wi-two">
                <ZField :label="t('Start marker')"><input v-model="s.start" class="form-control wi-mono" /></ZField>
                <ZField :label="t('End marker')"><input v-model="s.end" class="form-control wi-mono" /></ZField>
              </div>
              <ZField :label="t('Title from')">
                <select v-model="s.titleMode" class="form-select">
                  <option value="bold">{{ t('Bold text') }} ('''…''')</option>
                  <option value="heading">{{ t('Heading') }} (=…=)</option>
                  <option value="line">{{ t('First line') }}</option>
                </select>
              </ZField>
              <label v-if="s.titleMode !== 'line'" class="form-check"><input v-model="s.stripTitle" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Remove the title from the page text') }}</span></label>
              <label class="form-check"><input v-model="s.keepMarkers" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Keep the markers in the page text') }}</span></label>
            </template>

            <template v-else>
              <div class="wi-two">
                <ZField :label="t('Separator')">
                  <select v-model="s.delimiter" class="form-select">
                    <option value="">{{ t('Find out') }}</option>
                    <option value=",">{{ t('Comma') }}</option>
                    <option value="&#9;">{{ t('Tab') }}</option>
                    <option value=";">{{ t('Semicolon') }}</option>
                    <option value="|">|</option>
                  </select>
                </ZField>
                <ZField :label="t('Title column')">
                  <select v-if="headers.length" v-model="s.titleColumn" class="form-select">
                    <option v-for="h in headers" :key="h" :value="h">{{ h }}</option>
                  </select>
                  <input v-else v-model.trim="s.titleColumn" class="form-control" :placeholder="t('Column name')" />
                </ZField>
              </div>
              <ZField :label="t('Title pattern (optional)')" :help="t('For example {name} ({district}). Leave empty to use the title column.')">
                <input v-model="s.titleTemplate" class="form-control wi-mono" />
              </ZField>
              <ZField :label="t('Page text')" :help="t('Use {column} for a value of the row. Template parameters like {{{1}}} are left alone.')">
                <textarea v-model="s.template" class="form-control wi-wikitext" rows="8" spellcheck="false" :placeholder="placeholderHint || `'''{title}''' …`"></textarea>
              </ZField>
              <div v-if="headers.length" class="wi-row wi-pc-chips">
                <button v-for="h in headers" :key="h" type="button" class="btn btn-sm" @click="insert(h)"><i class="ti ti-braces me-1"></i>{{ h }}</button>
              </div>
              <p v-if="unknown.length" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('These placeholders match no column: {list}', { list: unknownList }) }}</span></p>
            </template>

            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="busy || !input.trim() || !targetWiki" @click="readPages"><i class="ti ti-list-search me-1"></i>{{ rows.length ? t('Read again') : t('Read pages') }}</button>
            </div>
            <div v-if="reading.on" class="progress wi-progress" role="progressbar" :aria-label="t('Progress')"><div class="progress-bar" :style="{ width: (reading.total ? Math.round(reading.done / reading.total * 100) : 0) + '%' }"></div></div>
            <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
            <p v-if="notice" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ notice }}</span></p>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-adjustments me-1"></i>{{ t('Options') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('When a page already exists')">
              <div class="list-group">
                <label v-for="m in MODES" :key="m.value" class="list-group-item form-check wi-pc-mode" :title="t(m.help)">
                  <input v-model="s.mode" class="form-check-input" type="radio" name="wi-pc-mode" :value="m.value" :disabled="run.running" />
                  <span class="form-check-label"><strong>{{ t(m.label) }}</strong><small v-if="m.value === 'overwrite'" class="d-block wi-hint">{{ t(m.help) }}</small></span>
                </label>
              </div>
            </ZField>
            <label v-if="s.mode !== 'create'" class="form-check"><input v-model="s.reviewExisting" class="form-check-input" type="checkbox" /><span class="form-check-label" :title="t('Show a diff and ask before changing an existing page')">{{ t('Review existing pages') }}</span></label>
            <ZField :label="t('Edit summary')">
              <input v-model="s.summary" class="form-control" maxlength="400" :placeholder="autoSummary" />
            </ZField>
            <div class="wi-two">
              <ZField :label="t('Seconds between edits')"><input v-model="delay" type="number" min="0" max="120" class="form-control" /></ZField>
              <ZField :label="t('Minor edits')"><label class="form-check"><input v-model="s.minor" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Mark edits as minor') }}</span></label></ZField>
            </div>
          </div>
        </div>
      </div>

      <div class="col-12 col-xl-7 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-player-play me-1"></i>{{ t('Run') }}</h3></div>
          <div class="card-body">
            <p v-if="!targetWiki" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a target wiki to start.') }}</span></p>
            <LoginCard v-else-if="!boot.user" :what="t('Log in to save changes.')" />
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="!canStart" @click="start"><i class="ti ti-file-plus me-1"></i>{{ t('Save {n} pages', { n: queue.length }) }}</button>
              <template v-if="run.running">
                <button v-if="!run.paused" type="button" class="btn" @click="pause"><i class="ti ti-player-pause me-1"></i>{{ t('Pause') }}</button>
                <button v-else type="button" class="btn" @click="resume"><i class="ti ti-player-play me-1"></i>{{ t('Resume') }}</button>
                <button type="button" class="btn btn-outline-danger" :disabled="run.stopping" @click="stop"><i class="ti ti-player-stop me-1"></i>{{ t('Stop') }}</button>
              </template>
              <button v-else-if="rows.some((r) => r.state === 'error' || r.state === 'skipped')" type="button" class="btn" @click="retryFailed"><i class="ti ti-refresh me-1"></i>{{ t('Retry failed') }}</button>
            </div>
            <template v-if="run.running">
              <div class="progress wi-progress" role="progressbar" :aria-label="t('Progress')" :aria-valuenow="progress" aria-valuemin="0" aria-valuemax="100"><div class="progress-bar" :style="{ width: progress + '%' }"></div></div>
              <p class="wi-hint">{{ t('{done} of {total} done', { done: run.done, total: run.total }) }} · {{ run.paused ? t('Paused') : t('Now: {title}', { title: run.current }) }}</p>
            </template>
          </div>
        </div>

        <div v-if="review" class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-git-compare me-1"></i><a v-if="targetWiki" :href="pageUrl(targetWiki, review.plan.title)" target="_blank" rel="noopener">{{ review.plan.title }}</a></h3></div>
          <div class="card-body">
            <DiffTable v-if="review.plan.diff" :html="review.plan.diff" />
            <p v-else class="wi-hint">{{ t('No visible difference.') }}</p>
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" @click="choose('save')"><i class="ti ti-device-floppy me-1"></i>{{ t('Save') }}</button>
              <button type="button" class="btn" @click="choose('skip')"><i class="ti ti-player-skip-forward me-1"></i>{{ t('Skip') }}</button>
            </div>
          </div>
        </div>

        <div v-if="rows.length" class="card">
          <div class="card-header wi-pc-head">
            <h3 class="card-title wi-grow"><i class="ti ti-files me-1"></i>{{ t('Pages') }}</h3>
            <select v-model="filter" class="form-select form-select-sm wi-pc-filter" :aria-label="t('Show')">
              <option value="all">{{ t('All ({n})', { n: counts.total }) }}</option>
              <option value="new">{{ t('New ({n})', { n: counts.new }) }}</option>
              <option value="exists">{{ t('Existing ({n})', { n: counts.exists }) }}</option>
              <option value="problem">{{ t('Problems ({n})', { n: counts.problem }) }}</option>
            </select>
          </div>
          <div class="card-body wi-pc-bar">
            <button type="button" class="btn btn-sm" :disabled="run.running" @click="setAll(true)">{{ t('Select all') }}</button>
            <button type="button" class="btn btn-sm" :disabled="run.running" @click="setAll(false)">{{ t('Select none') }}</button>
            <span class="wi-hint">{{ t('{n} selected', { n: counts.checked }) }}</span>
          </div>
          <div class="table-responsive">
            <table class="table card-table table-vcenter wi-pc-table">
              <thead><tr><th class="w-1"></th><th>{{ t('Title') }}</th><th>{{ t('Status') }}</th><th class="wi-pc-size">{{ t('Size') }}</th><th class="w-1"></th></tr></thead>
              <tbody>
                <tr v-for="r in pageRows" :key="r.index" :class="{ 'is-current': run.current === r.title, 'is-open': preview.row === r }">
                  <td><input v-model="r.checked" class="form-check-input" type="checkbox" :disabled="run.running || !usable(r) || willSkip(r)" :aria-label="t('Select')" /></td>
                  <td class="wi-pc-title">
                    <a v-if="targetWiki && r.title" :href="pageUrl(targetWiki, r.status?.normalized || r.title)" target="_blank" rel="noopener">{{ r.status?.normalized || r.title }}</a>
                    <span v-else class="wi-hint">#{{ r.index + 1 }}</span>
                    <small v-if="r.message" class="d-block wi-hint">{{ r.message }}</small>
                  </td>
                  <td>
                    <span class="badge" :class="statusBadge(r)[0]">{{ t(statusBadge(r)[1]) }}</span>
                    <span v-if="r.state !== 'pending'" class="badge ms-1" :class="STATE_BADGE[r.state]"><i :class="`ti ti-${STATE_ICON[r.state]} me-1`"></i>{{ t(STATE_LABEL[r.state]) }}</span>
                    <a v-if="targetWiki && r.revid" :href="diffUrl(targetWiki, r.revid)" target="_blank" rel="noopener" class="ms-1">{{ t('diff') }}</a>
                  </td>
                  <td class="wi-pc-size">{{ r.text.length.toLocaleString() }}</td>
                  <td><button type="button" class="btn btn-sm btn-icon" :aria-label="t('Preview')" :title="t('Preview')" @click="showPreview(r)"><i class="ti ti-eye"></i></button></td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-if="pageCount > 1" class="card-body wi-pc-bar">
            <button type="button" class="btn btn-sm" :disabled="page === 0" @click="page--"><i class="ti ti-chevron-left"></i></button>
            <span class="wi-hint">{{ t('Page {a} of {b}', { a: page + 1, b: pageCount }) }}</span>
            <button type="button" class="btn btn-sm" :disabled="page >= pageCount - 1" @click="page++"><i class="ti ti-chevron-right"></i></button>
          </div>
        </div>

        <div v-if="preview.row" class="card">
          <div class="card-header">
            <ul class="nav nav-tabs card-header-tabs" role="tablist">
              <li class="nav-item"><button type="button" class="nav-link" :class="{ active: preview.tab === 'render' }" role="tab" @click="showPreview(preview.row, 'render')"><i class="ti ti-eye me-1"></i>{{ t('Preview') }}</button></li>
              <li class="nav-item"><button type="button" class="nav-link" :class="{ active: preview.tab === 'text' }" role="tab" @click="showPreview(preview.row, 'text')"><i class="ti ti-code me-1"></i>{{ t('Wikitext') }}</button></li>
              <li v-if="preview.row.status?.exists" class="nav-item"><button type="button" class="nav-link" :class="{ active: preview.tab === 'diff' }" role="tab" @click="showPreview(preview.row, 'diff')"><i class="ti ti-git-compare me-1"></i>{{ t('Diff') }}</button></li>
              <li class="nav-item ms-auto"><button type="button" class="btn btn-sm btn-icon btn-ghost-secondary" :aria-label="t('Close')" @click="preview.row = null"><i class="ti ti-x"></i></button></li>
            </ul>
          </div>
          <div class="card-body">
            <h4 class="wi-pc-ptitle">{{ preview.row.title || t('No title found') }}</h4>
            <p v-if="preview.err" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ preview.err }}</span></p>
            <template v-if="preview.tab === 'render'">
              <p v-if="preview.html === null" class="wi-hint">{{ t('Loading…') }}</p>
              <div v-else class="wi-preview" v-html="preview.html"></div>
            </template>
            <textarea v-else-if="preview.tab === 'text'" v-model="preview.row.text" class="form-control wi-wikitext" rows="14" spellcheck="false" :readonly="run.running" :aria-label="t('Wikitext')"></textarea>
            <template v-else>
              <p v-if="!preview.plan && !preview.err" class="wi-hint">{{ t('Loading…') }}</p>
              <p v-else-if="preview.plan?.skip" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('The page exists, so it will be skipped.') }}</span></p>
              <DiffTable v-else-if="preview.plan?.diff" :html="preview.plan.diff" />
              <p v-else-if="preview.plan" class="wi-hint">{{ t('No visible difference.') }}</p>
            </template>
          </div>
        </div>

        <ZFold v-if="!rows.length" :title="t('How it works')" icon="help">
          <p>{{ t('Text with markers: put each page between the start and end markers. The title is the first bold text, the first heading, or the first line.') }}</p>
          <p class="m-0">{{ t('Table: one row per page. Pick the title column and write the page text with {column} placeholders.') }}</p>
        </ZFold>

        <div v-if="log.length" class="card">
          <div class="card-header"><h3 class="card-title wi-grow"><i class="ti ti-list-details me-1"></i>{{ t('Log') }}</h3><button type="button" class="btn btn-sm" @click="log = []">{{ t('Clear') }}</button></div>
          <ul class="list-group list-group-flush wi-pc-log">
            <li v-for="e in log" :key="e.id" class="list-group-item">
              <i :class="['ti', e.ok ? 'ti-check text-green' : 'ti-alert-circle text-red']"></i>
              <a v-if="targetWiki" :href="pageUrl(targetWiki, e.title)" target="_blank" rel="noopener" class="wi-pc-title">{{ e.title }}</a>
              <span class="wi-hint wi-grow">{{ e.text }}</span>
              <a v-if="targetWiki && e.revid" :href="diffUrl(targetWiki, e.revid)" target="_blank" rel="noopener" class="btn btn-sm">{{ t('diff') }}</a>
            </li>
          </ul>
        </div>
      </div>
    </div>

    <ZModal :open="confirmOpen" :title="s.mode === 'overwrite' && overwriteCount ? t('Replace existing pages?') : t('Save pages?')" :primary="t('Continue')" :danger="s.mode === 'overwrite' && overwriteCount > 0" @primary="answer(true)" @default="answer(false)" @update:open="(v: boolean) => { if (!v) answer(false); }">
      <p>{{ t('{n} pages will be saved on {wiki}.', { n: queue.length, wiki: target }) }}</p>
      <p v-if="overwriteCount && s.mode === 'overwrite'" class="wi-msg is-error m-0"><i class="ti ti-alert-triangle"></i><span>{{ t('{n} existing pages will lose their current text.', { n: overwriteCount }) }}</span></p>
      <p v-else-if="overwriteCount" class="m-0">{{ t('{n} existing pages get the new text added.', { n: overwriteCount }) }}</p>
    </ZModal>
  </div>
</template>

<style scoped>
.wi-pc-chips { gap: .35rem; flex-wrap: wrap; margin-bottom: .75rem; }
.wi-pc-mode { display: flex; gap: .5rem; align-items: flex-start; padding: .5rem .75rem .5rem 2.25rem; margin: 0; cursor: pointer; }
.wi-pc-head { display: flex; gap: .5rem; align-items: center; flex-wrap: wrap; }
.wi-pc-filter { width: auto; max-width: 100%; }
.wi-pc-bar { display: flex; gap: .5rem; align-items: center; flex-wrap: wrap; padding-top: .5rem; padding-bottom: .5rem; }
.wi-pc-table { table-layout: auto; }
.wi-pc-table .is-current { background: var(--z-brand-soft); }
.wi-pc-table .is-open { outline: 2px solid var(--z-brand-soft); }
.wi-pc-title { overflow-wrap: anywhere; min-width: 0; }
.wi-pc-size { text-align: end; white-space: nowrap; }
.wi-pc-ptitle { font-size: 1rem; margin: 0 0 .5rem; overflow-wrap: anywhere; }
.wi-pc-log { max-height: 420px; overflow-y: auto; }
.wi-pc-log .list-group-item { display: flex; align-items: center; gap: .5rem; min-width: 0; padding: .4rem .75rem; }
@media (max-width: 575.98px) { .wi-pc-size { display: none; } }
</style>
