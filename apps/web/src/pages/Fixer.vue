<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ALL_FIXES, type Change, type FixOptions, type MissingPage, type RunView, type WikiRef } from '@wi/shared';
import { ApiError, boot, get, post } from '@/lib/api';
import { errText, formatDate, t } from '@/lib/i18n';
import { lines, removeLine } from '@/lib/store';
import { rememberPage } from '@/lib/recent';
import { usePrefill } from '@/lib/prefill';
import { csv, downloadText, sleep, useToolSettings } from '@/lib/settings';
import type { Analysis, ImportDraft, ImportSaved } from '@/lib/types';
import { diffUrl, extraList, pageUrl, sourceWiki, targetWiki, wikiByName } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import LoginCard from '@/components/LoginCard.vue';
import LogToolbar from '@/components/LogToolbar.vue';
import PageListPicker from '@/components/PageListPicker.vue';
import ToolSettings from '@/components/ToolSettings.vue';
import Wrappers from '@/components/Wrappers.vue';
import ZField from '@/components/z/ZField.vue';
import ZModal from '@/components/z/ZModal.vue';
import ZEmpty from '@/components/z/ZEmpty.vue';
import ZListTools from '@/components/z/ZListTools.vue';
import ZRunStats from '@/components/z/ZRunStats.vue';
import ZSteps from '@/components/z/ZSteps.vue';
import ZToast from '@/components/z/ZToast.vue';
import ZToolHead from '@/components/z/ZToolHead.vue';
import { usePlainKeys } from '@/components/z/keys';
import { useToast } from '@/components/z/toast';

type Status = 'working' | 'review' | 'saved' | 'unchanged' | 'skipped' | 'error';
type Decision = 'next' | 'stop';
interface SubEntry { id: number; title: string; ok: boolean; note: string; revid: number | null }
interface Entry { id: number; title: string; status: Status; note: string; revid: number | null; changes: number; wiki: WikiRef; sub: SubEntry[]; at: string }
interface MissingRow { page: MissingPage; local: string; state: 'idle' | 'working' | 'done' | 'failed'; note: string }
interface Row { change: Change; on: boolean }
interface Review {
  entry: Entry;
  wiki: WikiRef;
  source: WikiRef;
  asked: string;
  opts: FixOptions;
  extra: string[];
  data: Analysis;
  rows: Row[];
  diff: string | null;
  diffError: string;
  showDiff: boolean;
  preview: string | null;
  previewing: boolean;
  updating: boolean;
  saving: boolean;
  error: string;
  missing: MissingRow[];
}

const route = useRoute();
usePrefill();

const FIX_KEYS: { key: keyof FixOptions; label: string }[] = [
  { key: 'links', label: 'Links' },
  { key: 'linksViaRedirect', label: 'Links via redirect' },
  { key: 'cats', label: 'Categories' },
  { key: 'catsViaRedirect', label: 'Categories via redirect' },
  { key: 'templates', label: 'Templates' },
  { key: 'templatesViaRedirect', label: 'Templates via redirect' },
];
const KIND_LABEL: Record<Change['kind'], string> = { link: 'Link', category: 'Category', template: 'Template', wrapper: 'Red-link template' };
const KIND_WM: Record<Change['kind'], string> = { link: 'blue', category: 'red', template: 'green', wrapper: 'green' };
const KIND_ICON: Record<Change['kind'], string> = { link: 'link', category: 'category', template: 'puzzle', wrapper: 'puzzle' };
const STATUS_LABEL: Record<Status, string> = { working: 'Working…', review: 'Waiting for review', saved: 'Saved', unchanged: 'No change needed', skipped: 'Skipped', error: 'Error' };
const ITEM_LABEL: Record<RunView['items'][number]['status'], string> = { pending: 'Waiting', saved: 'Saved', unchanged: 'No change needed', review: 'Needs review', missing: 'Has missing pages', error: 'Error' };
const RUN_LABEL: Record<RunView['status'], string> = { queued: 'Queued', running: 'Running', done: 'Finished', stopped: 'Stopped', failed: 'Failed' };
type ChipStatus = 'notice' | 'warning' | 'error' | 'success';
const CHIP: Record<string, ChipStatus> = { saved: 'success', done: 'success', error: 'error', failed: 'error', review: 'warning', missing: 'warning' };
const BADGE: Record<ChipStatus, string> = { notice: 'bg-blue-lt', warning: 'bg-yellow-lt', error: 'bg-red-lt', success: 'bg-green-lt' };
const chip = (s: string): string => 'badge ' + BADGE[CHIP[s] || 'notice'];

const ctl = useToolSettings('fixer', {
  options: { ...ALL_FIXES } as FixOptions,
  autoSave: false,
  removeDone: true,
  background: false,
  throttle: 0,
  confirmOver: 20,
  diffMode: 'side' as 'side' | 'inline',
});
const s = ctl.settings;
const options = s.options;

const pagesText = ref('');
const running = ref(false);
const paused = ref(false);
const stopping = ref(false);
const current = ref('');
const startError = ref('');
const batchTotal = ref(0);
const batchDone = ref(0);
const log = ref<Entry[]>([]);
const startedAt = ref<number | null>(null);
const finished = ref(false);
const toaster = useToast();
const review = ref<Review | null>(null);
const confirmOpen = ref(false);
let confirmAnswer: ((ok: boolean) => void) | null = null;
let decide: ((d: Decision) => void) | null = null;
let nextId = 1;

const logFilter = ref('all');
const logSearch = ref('');

const run = ref<RunView | null>(null);
const runs = ref<RunView[]>([]);
let pollTimer: ReturnType<typeof setTimeout> | null = null;

const titles = computed(() => lines(pagesText.value));
const anyFix = computed(() => FIX_KEYS.some((f) => options[f.key]));
const useBackground = computed(() => s.background && boot.features.background && !!boot.user);
const runActive = computed(() => !!run.value && (run.value.status === 'queued' || run.value.status === 'running'));
const canStart = computed(() => !running.value && !runActive.value && !!targetWiki.value && !!sourceWiki.value && titles.value.length > 0 && anyFix.value);
const counts = computed(() => {
  const c: Record<Status, number> = { working: 0, review: 0, saved: 0, unchanged: 0, skipped: 0, error: 0 };
  for (const e of log.value) c[e.status]++;
  return c;
});
const logStatuses = computed(() => (['saved', 'unchanged', 'skipped', 'error'] as Status[]).map((v) => ({ value: v, label: STATUS_LABEL[v], count: counts.value[v] })));
const shownLog = computed(() => {
  const q = logSearch.value.trim().toLowerCase();
  return log.value.filter((e) => (logFilter.value === 'all' || e.status === logFilter.value) && (!q || e.title.toLowerCase().includes(q) || e.note.toLowerCase().includes(q)));
});
const step = computed(() => {
  if (running.value || runActive.value) return 3;
  if (finished.value || (run.value && !runActive.value)) return 4;
  return titles.value.length ? 2 : 1;
});
const kindCounts = computed(() => {
  const c: Partial<Record<Change['kind'], number>> = {};
  for (const r of review.value?.rows || []) c[r.change.kind] = (c[r.change.kind] || 0) + 1;
  return Object.entries(c) as [Change['kind'], number][];
});
const onCount = computed(() => review.value?.rows.filter((r) => r.on).length || 0);
const diffModes = computed(() => [{ value: 'side', label: t('Side by side') }, { value: 'inline', label: t('Inline') }]);
const keyHint = (label: string, key: string) => `${label} (Alt+Shift+${key})`;

function onKey(e: KeyboardEvent) {
  const r = review.value;
  if (!r || !e.altKey || !e.shiftKey) return;
  const k = e.code;
  if (k === 'KeyS' && boot.user) { e.preventDefault(); void saveReview(); }
  else if (k === 'KeyK') { e.preventDefault(); skipReview(); }
  else if (k === 'KeyP') { e.preventDefault(); void previewReview(); }
  else if (k === 'KeyD') { e.preventDefault(); r.showDiff = !r.showDiff; }
}
usePlainKeys({
  s: () => { if (boot.user) void saveReview(); },
  k: () => skipReview(),
  p: () => void previewReview(),
  d: () => { if (review.value) review.value.showDiff = !review.value.showDiff; },
  Escape: () => { if (running.value && !stopping.value) stop(); },
}, () => !!review.value || running.value);
watch(pagesText, () => { if (!running.value) finished.value = false; });
const listen = () => window.addEventListener('keydown', onKey);
const unlisten = () => window.removeEventListener('keydown', onKey);

onMounted(() => {
  const q = route.query.pages;
  const raw = Array.isArray(q) ? q[0] : q;
  if (raw && !pagesText.value.trim()) pagesText.value = raw.split('|').map((x) => x.trim()).filter(Boolean).join('\n');
  if (boot.user) void loadRuns();
  listen();
});
onActivated(listen);
onDeactivated(unlisten);
onBeforeUnmount(() => { unlisten(); if (pollTimer) clearTimeout(pollTimer); });
watch(() => boot.user, (u) => { if (u) void loadRuns(); else runs.value = []; });

function addPages(list: string[]) { pagesText.value = lines([...titles.value, ...list].join('\n')).join('\n'); }
function replacePages(list: string[]) { pagesText.value = lines(list.join('\n')).join('\n'); }

function finish(title: string, asked: string) {
  if (!s.removeDone) return;
  pagesText.value = removeLine(removeLine(pagesText.value, asked), title);
}

async function waitIfPaused() {
  while (paused.value && !stopping.value) await sleep(250);
}

async function throttleWait() {
  const end = Date.now() + Math.max(0, s.throttle) * 1000;
  while (Date.now() < end && !stopping.value) await sleep(Math.min(250, end - Date.now()));
}

async function save(entry: Entry, wiki: WikiRef, data: Analysis): Promise<void> {
  const r = await post<{ revid: number; nochange: boolean; title: string }>('/api/save', { wiki: wiki.dbname, title: data.title, text: data.text, baseRevid: data.revid, changes: data.changes.length });
  entry.title = r.title || entry.title;
  if (r.nochange) {
    entry.status = 'unchanged';
  } else {
    entry.status = 'saved';
    entry.revid = r.revid;
    toaster.success(t('Saved: {title}', { title: entry.title }), { href: diffUrl(wiki, r.revid), link: 'diff' });
  }
}

function loadDiff(r: Review) {
  r.diff = null;
  r.diffError = '';
  post<{ html: string }>('/api/diff', { wiki: r.wiki.dbname, title: r.data.title, text: r.data.text })
    .then((d) => { if (review.value === r) r.diff = d.html; })
    .catch((e) => { if (review.value === r) r.diffError = errText(e); });
}

function openReview(entry: Entry, wiki: WikiRef, src: WikiRef, asked: string, opts: FixOptions, extra: string[], data: Analysis): Promise<Decision> {
  review.value = {
    entry, wiki, source: src, asked, opts, extra, data,
    rows: data.changes.map((change) => ({ change, on: true })),
    diff: null, diffError: '', showDiff: true, preview: null, previewing: false, updating: false, saving: false, error: '',
    missing: data.missing.map((page) => ({ page, local: page.suggested, state: 'idle', note: '' })),
  };
  loadDiff(review.value);
  return new Promise((resolve) => { decide = resolve; });
}

function closeReview(d: Decision) {
  const fn = decide;
  decide = null;
  review.value = null;
  if (fn) fn(d);
}

function toggleChange(row: Row, on: boolean) {
  const r = review.value;
  if (!r) return;
  row.on = on;
  void reanalyze(r);
}

function setAll(on: boolean) {
  const r = review.value;
  if (!r || r.updating || r.rows.every((x) => x.on === on)) return;
  for (const x of r.rows) x.on = on;
  void reanalyze(r);
}

async function reanalyze(r: Review) {
  r.updating = true;
  r.error = '';
  const skip = r.rows.filter((x) => !x.on).map((x) => ({ kind: x.change.kind, from: x.change.from }));
  try {
    const data = await post<Analysis>('/api/fix/analyze', { wiki: r.wiki.dbname, source: r.source.dbname, title: r.asked, options: r.opts, extraWrappers: r.extra, skip });
    if (review.value !== r) return;
    r.data = data;
    r.entry.changes = data.changes.length;
    r.preview = null;
    loadDiff(r);
  } catch (e) {
    r.error = errText(e);
  } finally {
    r.updating = false;
  }
}

function askConfirm(): Promise<boolean> {
  confirmOpen.value = true;
  return new Promise((resolve) => { confirmAnswer = resolve; });
}
function answer(ok: boolean) {
  confirmOpen.value = false;
  const fn = confirmAnswer;
  confirmAnswer = null;
  if (fn) fn(ok);
}

async function start() {
  startError.value = '';
  if (!canStart.value || !targetWiki.value || !sourceWiki.value) return;
  if (useBackground.value) {
    await startRun();
    return;
  }
  if (s.autoSave && boot.user && titles.value.length > s.confirmOver && !(await askConfirm())) return;
  running.value = true;
  paused.value = false;
  stopping.value = false;
  const wiki = targetWiki.value;
  const src = sourceWiki.value;
  const opts: FixOptions = { ...options };
  const extra = [...extraList.value];
  const list = [...titles.value];
  batchTotal.value = list.length;
  batchDone.value = 0;
  startedAt.value = Date.now();
  finished.value = false;
  const ahead = new Map<number, Promise<Analysis>>();
  const analyze = (i: number): Promise<Analysis> | undefined => {
    if (i >= list.length) return undefined;
    let p = ahead.get(i);
    if (!p) {
      p = post<Analysis>('/api/fix/analyze', { wiki: wiki.dbname, source: src.dbname, title: list[i], options: opts, extraWrappers: extra });
      p.catch(() => undefined);
      ahead.set(i, p);
    }
    return p;
  };
  for (let i = 0; i < list.length; i++) {
    const asked = list[i];
    await waitIfPaused();
    if (stopping.value) break;
    current.value = asked;
    log.value.unshift({ id: nextId++, title: asked, status: 'working', note: '', revid: null, changes: 0, wiki, sub: [], at: new Date().toISOString() });
    const entry = log.value[0];
    try {
      const now = analyze(i)!;
      analyze(i + 1);
      analyze(i + 2);
      const data = await now;
      ahead.delete(i);
      entry.title = data.title || asked;
      rememberPage(wiki.dbname, entry.title);
      entry.changes = data.changes.length;
      if (!data.changes.length) {
        entry.status = 'unchanged';
        finish(entry.title, asked);
      } else if (s.autoSave && !data.missing.length && boot.user) {
        await save(entry, wiki, data);
        finish(entry.title, asked);
        await throttleWait();
      } else if (stopping.value) {
        entry.status = 'skipped';
      } else {
        entry.status = 'review';
        const d = await openReview(entry, wiki, src, asked, opts, extra, data);
        if (entry.status === 'review') entry.status = 'skipped';
        if (d === 'stop') break;
        finish(entry.title, asked);
        if ((entry.status as Status) === 'saved') await throttleWait();
      }
    } catch (e) {
      entry.status = 'error';
      entry.note = e instanceof ApiError && e.code === 'missingtitle' ? t('Page not found.') : errText(e);
      toaster.error(`${entry.title}: ${entry.note}`);
    }
    batchDone.value++;
  }
  running.value = false;
  paused.value = false;
  stopping.value = false;
  current.value = '';
  review.value = null;
  finished.value = batchDone.value > 0;
}

function stop() {
  stopping.value = true;
  paused.value = false;
  if (decide) {
    if (review.value) review.value.entry.status = 'skipped';
    closeReview('stop');
  }
}

async function saveReview() {
  const r = review.value;
  if (!r || r.saving || r.updating || !boot.user) return;
  r.saving = true;
  r.error = '';
  try {
    await save(r.entry, r.wiki, r.data);
    closeReview('next');
  } catch (e) {
    r.error = errText(e);
    r.saving = false;
    toaster.error(r.error);
  }
}

function skipReview() {
  if (!review.value || review.value.saving) return;
  review.value.entry.status = 'skipped';
  closeReview('next');
}

async function previewReview() {
  const r = review.value;
  if (!r || r.previewing) return;
  r.previewing = true;
  try {
    r.preview = (await post<{ html: string }>('/api/preview', { wiki: r.wiki.dbname, title: r.data.title, text: r.data.text })).html;
  } catch (e) {
    r.error = errText(e);
  } finally {
    r.previewing = false;
  }
}

async function importMissing(row: MissingRow) {
  const r = review.value;
  if (!r || row.state === 'working' || !row.local.trim()) return;
  row.state = 'working';
  row.note = '';
  const sub: SubEntry = { id: nextId++, title: row.local.trim(), ok: false, note: '', revid: null };
  try {
    const draft = await post<ImportDraft>('/api/import/prepare', { source: r.source.dbname, wiki: r.wiki.dbname, title: row.page.resolved || row.page.title, engine: 'none', translateTitle: false });
    const saved = await post<ImportSaved>('/api/import/save', {
      source: r.source.dbname, wiki: r.wiki.dbname, title: sub.title, text: draft.text,
      qid: draft.qid || row.page.qid || null, sourceTitle: draft.sourceTitle, sourceRevid: draft.sourceRevid, overwrite: false,
    });
    sub.ok = true;
    sub.title = saved.title || sub.title;
    sub.revid = saved.revid;
    sub.note = saved.sitelink === 'failed' ? t('Imported, but Wikidata was not updated: {why}', { why: saved.sitelinkError || '' }) : saved.sitelink === 'set' ? t('Imported and linked on Wikidata') : t('Imported');
    row.state = 'done';
    row.note = sub.note;
  } catch (e) {
    sub.note = e instanceof ApiError && e.code === 'articleexists' ? t('A page with this title already exists.') : errText(e);
    row.state = 'failed';
    row.note = sub.note;
  }
  r.entry.sub.push(sub);
}

function downloadLog(format: 'txt' | 'csv') {
  const rows = shownLog.value;
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  if (format === 'csv') {
    downloadText(`link-fixer-${stamp}.csv`, csv([['time', 'status', 'title', 'changes', 'revid', 'note'], ...rows.map((e) => [e.at, e.status, e.title, e.changes, e.revid, e.note])]), 'text/csv');
  } else {
    downloadText(`link-fixer-${stamp}.txt`, rows.map((e) => `${e.at}\t${t(STATUS_LABEL[e.status])}\t${e.title}${e.revid ? `\t${diffUrl(e.wiki, e.revid)}` : ''}${e.note ? `\t${e.note}` : ''}`).join('\n'));
  }
}
async function copyFailed() {
  const list = log.value.filter((e) => e.status === 'error').map((e) => e.title).join('\n');
  try { await navigator.clipboard.writeText(list); } catch {}
}

async function loadRuns() {
  try {
    runs.value = (await get<{ runs: RunView[] }>('/api/runs')).runs;
  } catch {
    runs.value = [];
  }
}

async function startRun() {
  if (!targetWiki.value || !sourceWiki.value) return;
  try {
    const { id } = await post<{ id: number }>('/api/runs', { wiki: targetWiki.value.dbname, source: sourceWiki.value.dbname, titles: titles.value, options: { ...options }, extraWrappers: [...extraList.value] });
    await poll(id);
  } catch (e) {
    startError.value = e instanceof ApiError && e.code === 'nobackground' ? t('Background runs are not available right now.') : errText(e);
  }
}

async function poll(id: number) {
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = null;
  try {
    run.value = await get<RunView>(`/api/runs/${id}`);
  } catch (e) {
    startError.value = errText(e);
    return;
  }
  if (runActive.value) pollTimer = setTimeout(() => void poll(id), 3000);
  else void loadRuns();
}

async function stopRun() {
  if (!run.value) return;
  const id = run.value.id;
  try {
    await post(`/api/runs/${id}/stop`);
  } catch (e) {
    startError.value = errText(e);
  }
  await poll(id);
}
</script>

<template>
  <div class="wi-tool">
    <ZToolHead icon="link" wm="blue" :description="t('Changes links, categories and templates that point to the source wiki into their local pages on the target wiki.')" />
    <ZSteps :step="step" />
    <div class="wi-split">
    <div class="wi-side">

    <div class="card">
      <div class="card-header"><h3 class="card-title"><i class="ti ti-files me-2"></i>{{ t('Pages') }}</h3><span class="badge bg-blue-lt ms-auto">{{ t('{n} pages', { n: titles.length }) }}</span></div>
      <div class="card-body">
        <ZField :label="t('Pages to fix')" :help="t('One page title per line')">
          <textarea v-model="pagesText" class="form-control wi-mono" rows="6" :disabled="running" spellcheck="false"></textarea>
        </ZField>
        <ZListTools v-model="pagesText" :disabled="running" />
        <PageListPicker v-if="!running" :wiki="targetWiki?.dbname || ''" foreign-links-preset @add="addPages" @replace="replacePages" />
      </div>
    </div>

    <div class="card">
      <div class="card-header"><h3 class="card-title"><i class="ti ti-adjustments me-2"></i>{{ t('What to fix') }}</h3></div>
      <div class="card-body">
        <ZField :disabled="running">
          <div class="wi-grid-2">
            <label v-for="f in FIX_KEYS" :key="f.key" class="form-check"><input v-model="options[f.key]" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t(f.label) }}</span></label>
          </div>
          <label class="form-check"><input v-model="options.renameAllTemplates" class="form-check-input" type="checkbox" :disabled="running || !options.templates" /><span class="form-check-label">{{ t('Also rename templates that exist locally') }}</span></label>
        </ZField>
        <ZField :label="t('How to run')">
          <label class="form-check form-switch"><input v-model="s.autoSave" class="form-check-input" type="checkbox" :disabled="running" /><span class="form-check-label">{{ t("Save automatically when there's nothing to review") }}</span></label>
          <label class="form-check form-switch"><input v-model="s.removeDone" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Remove finished pages from the list') }}</span></label>
          <label v-if="boot.features.background" class="form-check form-switch"><input v-model="s.background" class="form-check-input" type="checkbox" :disabled="running || !boot.user" /><span class="form-check-label">{{ t('Run in background') }}<small v-if="!boot.user" class="text-secondary ms-1">({{ t('needs login') }})</small></span></label>
        </ZField>
        <Wrappers />
        <ToolSettings :ctl="ctl" throttle confirm />
      </div>
    </div>

    <div class="wi-actions wi-sticky-m">
      <button v-if="!running" type="button" class="btn btn-primary" :disabled="!canStart" @click="start"><i class="ti ti-player-play me-1"></i>{{ t('Start') }}</button>
      <template v-else>
        <button v-if="!paused" type="button" class="btn" :disabled="stopping" @click="paused = true"><i class="ti ti-player-pause me-1"></i>{{ t('Pause') }}</button>
        <button v-else type="button" class="btn btn-primary" @click="paused = false"><i class="ti ti-player-play me-1"></i>{{ t('Resume') }}</button>
        <button type="button" class="btn btn-danger" :disabled="stopping" @click="stop"><i class="ti ti-player-stop me-1"></i>{{ stopping ? t('Stopping…') : t('Stop') }}<kbd class="wi-kbd ms-2">Esc</kbd></button>
      </template>
      <span v-if="running && current" class="wi-hint">{{ paused ? t('Paused') : t('Now: {title}', { title: current }) }}</span>
    </div>
    </div>
    <div class="wi-main">
    <ZRunStats v-if="running || batchDone" :done="batchDone" :total="batchTotal" :saved="counts.saved" :unchanged="counts.unchanged" :skipped="counts.skipped" :errors="counts.error" :running="running" :paused="paused" :current="current" :started-at="startedAt" />
    <p v-if="!targetWiki || !sourceWiki" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a target wiki and a source wiki to start.') }}</span></p>
    <p v-else-if="!anyFix" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('Choose at least one thing to fix.') }}</span></p>
    <p v-if="startError" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ startError }}</span></p>
    <div v-if="!running && !batchDone && !review && !run && !log.length" class="card wi-idle">
      <div class="empty">
        <div class="empty-icon"><i class="ti ti-arrows-diff"></i></div>
        <p class="empty-title">{{ t('Changes appear here') }}</p>
        <p class="empty-subtitle text-secondary">{{ t('Add pages on the left and press Start. Every change is shown here before it is saved.') }}</p>
      </div>
    </div>

    <div v-if="run" class="card">
      <div class="card-header"><h3 class="card-title"><i class="ti ti-server me-2"></i>{{ t('Background run') }}</h3></div>
      <div class="card-body">
        <div class="progress wi-progress"><div class="progress-bar" :style="{ width: (100 * run.done / Math.max(1, run.total)) + '%' }"></div></div>
        <div class="wi-actions">
          <span :class="chip(run.status)">{{ t(RUN_LABEL[run.status]) }}</span>
          <span class="wi-hint">{{ t('{done} of {total} done', { done: run.done, total: run.total }) }}</span>
          <button v-if="runActive" type="button" class="btn btn-sm btn-outline-danger" @click="stopRun"><i class="ti ti-player-stop me-1"></i>{{ t('Stop') }}</button>
          <button v-else type="button" class="btn btn-sm" @click="run = null">{{ t('Close') }}</button>
        </div>
      </div>
    </div>

    <section v-if="review" class="card wi-review">
      <div class="card-header">
        <h3 class="card-title"><i class="ti ti-git-compare me-2"></i><a :href="pageUrl(review.wiki, review.data.title)" target="_blank" rel="noopener">{{ review.data.title }}</a></h3>
        <span class="badge bg-blue-lt ms-auto">{{ t('{n} changes', { n: review.data.changes.length }) }}</span>
      </div>
      <div class="card-body">
        <div class="wi-review-tools">
          <span v-for="[k, n] in kindCounts" :key="k" class="wi-kind" :data-wm="KIND_WM[k]"><i :class="`ti ti-${KIND_ICON[k]}`"></i>{{ t(KIND_LABEL[k]) }} · {{ n }}</span>
          <span class="wi-grow"></span>
          <span class="wi-hint">{{ t('{n} of {total} selected', { n: onCount, total: review.rows.length }) }}</span>
          <button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="review.updating || onCount === review.rows.length" @click="setAll(true)"><i class="ti ti-checks me-1"></i>{{ t('Select all') }}</button>
          <button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="review.updating || !onCount" @click="setAll(false)"><i class="ti ti-square me-1"></i>{{ t('Select none') }}</button>
        </div>
        <p class="wi-hint">{{ t('Untick a change to leave it as it is.') }}</p>
        <div class="table-responsive wi-scroll">
          <table class="table table-sm table-vcenter wi-changes">
            <thead><tr><th class="wi-col-check"><span class="wi-visually-hidden">{{ t('Apply') }}</span></th><th>{{ t('From') }}</th><th>{{ t('To') }}</th><th>{{ t('Type') }}</th></tr></thead>
            <tbody>
              <tr v-for="(row, i) in review.rows" :key="i" :class="{ 'wi-off': !row.on }">
                <td class="wi-col-check"><input class="form-check-input" type="checkbox" :checked="row.on" :disabled="review.updating" :aria-label="t('Apply')" @change="toggleChange(row, ($event.target as HTMLInputElement).checked)" /></td>
                <td><code>{{ row.change.from }}</code></td>
                <td><code>{{ row.change.to }}</code></td>
                <td><span class="wi-kind" :data-wm="KIND_WM[row.change.kind]"><i :class="`ti ti-${KIND_ICON[row.change.kind]}`"></i>{{ t(KIND_LABEL[row.change.kind]) }}</span> <span v-if="row.change.viaRedirect" class="badge bg-yellow-lt">{{ t('via redirect') }}</span></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="review.updating" class="progress progress-sm wi-progress" :aria-label="t('Updating…')"><div class="progress-bar progress-bar-indeterminate"></div></div>

        <div class="wi-row wi-diff-head">
          <h4 class="m-0 wi-grow">{{ t('Show changes') }}</h4>
          <div v-if="review.showDiff" class="z-seg" role="group">
            <button v-for="m in diffModes" :key="m.value" type="button" class="btn btn-sm" :class="{ active: s.diffMode === m.value }" @click="s.diffMode = m.value as typeof s.diffMode">{{ m.label }}</button>
          </div>
          <button type="button" class="btn btn-sm btn-ghost-secondary" :title="keyHint(review.showDiff ? t('Hide changes') : t('Show changes'), 'D')" @click="review.showDiff = !review.showDiff"><i :class="review.showDiff ? 'ti ti-eye-off me-1' : 'ti ti-eye me-1'"></i>{{ review.showDiff ? t('Hide changes') : t('Show changes') }}</button>
        </div>
        <template v-if="review.showDiff">
          <DiffTable v-if="review.diff !== null" :html="review.diff" :inline="s.diffMode === 'inline'" />
          <p v-else-if="review.diffError" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ review.diffError }}</span></p>
          <div v-else class="progress progress-sm wi-progress" :aria-label="t('Loading…')"><div class="progress-bar progress-bar-indeterminate"></div></div>
        </template>

        <template v-if="review.missing.length">
          <h4 class="mt-3">{{ t('Missing templates and categories') }}</h4>
          <p class="wi-hint mb-2">{{ t('These have no local page yet. You can import them now under the suggested title.') }}</p>
          <ul class="wi-missing">
            <li v-for="m in review.missing" :key="m.page.title">
              <ZField :error="m.state === 'failed' ? m.note : ''" :help="m.state === 'done' ? m.note : ''">
                <template #label><a :href="pageUrl(review.source, m.page.resolved || m.page.title)" target="_blank" rel="noopener">{{ m.page.title }}</a></template>
                <div class="wi-missing-row">
                  <input v-model="m.local" class="form-control" :class="{ 'is-valid': m.state === 'done', 'is-invalid': m.state === 'failed' }" :aria-label="t('Local title')" :disabled="m.state === 'working' || m.state === 'done'" spellcheck="false" />
                  <button v-if="boot.user" type="button" class="btn" :disabled="m.state === 'working' || m.state === 'done' || !m.local.trim()" @click="importMissing(m)"><i class="ti ti-download me-1"></i>{{ m.state === 'working' ? t('Importing…') : t('Import') }}</button>
                </div>
              </ZField>
            </li>
          </ul>
        </template>

        <div v-if="review.preview !== null" class="wi-preview" v-html="review.preview"></div>
        <p v-if="review.error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ review.error }}</span></p>
        <LoginCard v-if="!boot.user" :what="t('Log in to save this page and to import missing pages.')" />
      </div>
      <div class="card-footer wi-review-bar">
        <button v-if="boot.user" type="button" class="btn btn-primary" :disabled="review.saving || review.updating" :title="keyHint(t('Save'), 'S')" @click="saveReview"><i class="ti ti-check me-1"></i>{{ review.saving ? t('Saving…') : t('Save') }}<kbd class="wi-kbd">S</kbd></button>
        <button type="button" class="btn" :disabled="review.saving" :title="keyHint(t('Skip'), 'K')" @click="skipReview"><i class="ti ti-x me-1"></i>{{ t('Skip') }}<kbd class="wi-kbd">K</kbd></button>
        <button type="button" class="btn btn-ghost-secondary" :disabled="review.previewing || review.updating" :title="keyHint(t('Preview'), 'P')" @click="previewReview"><i class="ti ti-eye me-1"></i>{{ review.previewing ? t('Loading…') : t('Preview') }}<kbd class="wi-kbd">P</kbd></button>
        <a class="btn btn-ghost-secondary" :href="pageUrl(review.wiki, review.data.title)" target="_blank" rel="noopener"><i class="ti ti-external-link me-1"></i>{{ t('Open on wiki') }}</a>
        <span class="wi-keys-hint"><kbd class="wi-kbd">D</kbd> {{ t('Show changes') }} · <kbd class="wi-kbd">Esc</kbd> {{ t('Stop') }}</span>
      </div>
    </section>

    <div class="card">
      <div class="card-header"><h3 class="card-title"><i class="ti ti-history me-2"></i>{{ t('History') }}</h3></div>
      <div class="card-body">
        <ZEmpty v-if="!log.length" icon="history" :text="t('Saved, skipped and failed pages are listed here.')" />
        <template v-else>
          <LogToolbar v-model:filter="logFilter" v-model:search="logSearch" :statuses="logStatuses" :failed="counts.error" @download="downloadLog" @copy-failed="copyFailed" />
          <p v-if="!shownLog.length" class="wi-hint">{{ t('Nothing matches.') }}</p>
          <ul class="wi-log">
            <li v-for="e in shownLog" :key="e.id" :class="'is-' + e.status">
              <div class="wi-log-main">
                <span :class="chip(e.status)">{{ t(STATUS_LABEL[e.status]) }}</span>
                <a :href="pageUrl(e.wiki, e.title)" target="_blank" rel="noopener">{{ e.title }}</a>
                <span v-if="e.changes && e.status !== 'unchanged'" class="wi-hint">{{ t('{n} changes', { n: e.changes }) }}</span>
                <a v-if="e.revid" :href="diffUrl(e.wiki, e.revid)" target="_blank" rel="noopener">({{ t('diff') }})</a>
              </div>
              <p v-if="e.note" class="wi-hint wi-bad">{{ e.note }}</p>
              <ul v-if="e.sub.length" class="wi-log-sub">
                <li v-for="x in e.sub" :key="x.id" :class="x.ok ? 'is-saved' : 'is-error'">
                  <span :class="x.ok ? 'badge bg-green-lt' : 'badge bg-red-lt'">{{ x.ok ? t('Imported') : t('Error') }}</span>
                  <a :href="pageUrl(e.wiki, x.title)" target="_blank" rel="noopener">{{ x.title }}</a>
                  <a v-if="x.revid" :href="diffUrl(e.wiki, x.revid)" target="_blank" rel="noopener">({{ t('diff') }})</a>
                  <span class="wi-hint" :class="{ 'wi-bad': !x.ok }">{{ x.note }}</span>
                </li>
              </ul>
            </li>
          </ul>
        </template>
      </div>
    </div>

    <div v-if="boot.user && boot.features.background" class="card">
      <div class="card-header"><h3 class="card-title"><i class="ti ti-server me-2"></i>{{ t('Recent background runs') }}</h3></div>
      <div class="card-body">
        <p v-if="!runs.length" class="wi-hint">{{ t('Nothing yet.') }}</p>
        <details v-for="r in runs" :key="r.id" class="wi-run">
          <summary>
            <span :class="chip(r.status)">{{ t(RUN_LABEL[r.status]) }}</span>
            <span>{{ r.source }} → {{ r.wiki }}</span>
            <span class="wi-hint">{{ t('{done} of {total} done', { done: r.done, total: r.total }) }} · {{ formatDate(r.createdAt) }}</span>
          </summary>
          <ul class="wi-log">
            <li v-for="(it, i) in r.items" :key="i" :class="'is-' + it.status">
              <div class="wi-log-main">
                <span :class="chip(it.status)">{{ t(ITEM_LABEL[it.status]) }}</span>
                <a v-if="wikiByName(r.wiki)" :href="pageUrl(wikiByName(r.wiki)!, it.title)" target="_blank" rel="noopener">{{ it.title }}</a>
                <span v-else>{{ it.title }}</span>
                <span v-if="it.changes" class="wi-hint">{{ t('{n} changes', { n: it.changes }) }}</span>
                <a v-if="it.revid && wikiByName(r.wiki)" :href="diffUrl(wikiByName(r.wiki)!, it.revid)" target="_blank" rel="noopener">({{ t('diff') }})</a>
              </div>
              <p v-if="it.note" class="wi-hint">{{ it.note }}</p>
            </li>
          </ul>
        </details>
      </div>
    </div>

    </div>
    </div>

    <ZModal :open="confirmOpen" :title="t('Save many pages automatically?')" :primary="t('Start')" @primary="answer(true)" @default="answer(false)">
      {{ t('{n} pages will be saved without review where nothing needs checking. Continue?', { n: titles.length }) }}
    </ZModal>
    <ZToast />
  </div>
</template>
