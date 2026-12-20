<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { boot, get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { diffUrl, pageUrl, target, targetWiki } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import LoginCard from '@/components/LoginCard.vue';
import PageListPicker from '@/components/PageListPicker.vue';
import ZField from '@/components/z/ZField.vue';
import BatchBar from '@/components/cat/BatchBar.vue';
import { sleep, useBatch } from '@/components/cat/shared';
import RuleEditor from '@/components/wsocr/RuleEditor.vue';
import { cleanText, type OcrPage, type OcrRow, type Rule } from '@/components/wsocr/clean';

type Source = 'index' | 'range' | 'list';
type Engine = 'tesseract' | 'google';
interface Settings {
  source: Source; engine: Engine; langs: string; width: number; delay: number; hyphens: boolean; unwrap: boolean; spaces: boolean;
  autoClean: boolean; onlyWanted: boolean; summary: string; overwrite: boolean; zoom: number;
}
interface Plan { title: string; exists: boolean; level: number | null; text: string; diff: string | null }
interface LogLine { id: number; ok: boolean; title: string; text: string; revid: number | null }

const KEY = 'wi-settings:wsocr';
const defaults: Settings = { source: 'index', engine: 'tesseract', langs: '', width: 1500, delay: 5, hyphens: true, unwrap: true, spaces: true, autoClean: true, onlyWanted: true, summary: '', overwrite: false, zoom: 100 };
const s = reactive<Settings>({ ...defaults, ...readStore<Partial<Settings>>(KEY, {}) });
watch(s, (v) => writeStore(KEY, v), { deep: true });

const rules = ref<Rule[]>([]);
const hf = reactive({ header: '', footer: '' });
watch(target, (w) => {
  rules.value = w ? readStore<Rule[]>(`wi-wsocr-rules:${w}`, []) : [];
  Object.assign(hf, w ? readStore(`wi-wsocr-hf:${w}`, { header: '', footer: '' }) : { header: '', footer: '' });
  if (w && !s.langs) s.langs = targetWiki.value?.lang || '';
}, { immediate: true });
watch(rules, (v) => { if (target.value) writeStore(`wi-wsocr-rules:${target.value}`, v); }, { deep: true });
watch(hf, (v) => { if (target.value) writeStore(`wi-wsocr-hf:${target.value}`, v); }, { deep: true });

const indexInput = ref('');
const range = reactive({ file: '', from: 1, to: 10 });
const rows = ref<OcrRow[]>([]);
const cur = ref(-1);
const loading = ref(false);
const error = ref('');
const notice = ref('');
const plan = ref<Plan | null>(null);
const planBusy = ref(false);
const log = ref<LogLine[]>([]);
const ocrBatch = useBatch();
const saveBatch = useBatch();
let logId = 1;

const isWikisource = computed(() => !!targetWiki.value && /wikisource$|^sourceswiki$/.test(targetWiki.value.dbname));
const row = computed(() => rows.value[cur.value] || null);
const chosen = computed(() => rows.value.filter((r) => r.on));
const toOcr = computed(() => chosen.value.filter((r) => !r.text.trim() && r.status !== 'saved'));
const toSave = computed(() => chosen.value.filter((r) => r.text.trim() && r.status === 'ocr'));
const busy = computed(() => loading.value || ocrBatch.state.running || saveBatch.state.running);
const langList = computed(() => s.langs.split(/[\s,|]+/).map((x) => x.trim()).filter(Boolean));
const opts = computed(() => ({ hyphens: s.hyphens, unwrap: s.unwrap, spaces: s.spaces }));
const counts = computed(() => ({
  total: rows.value.length,
  missing: rows.value.filter((r) => !r.exists).length,
  notProofread: rows.value.filter((r) => r.exists && r.quality === 1).length,
  done: rows.value.filter((r) => r.status === 'saved').length,
}));

function qualityOf(r: OcrRow): { text: string; cls: string } {
  if (!r.exists) return { text: t('Missing'), cls: 'bg-red-lt' };
  switch (r.quality) {
    case 0: return { text: t('Without text'), cls: '' };
    case 1: return { text: t('Not proofread'), cls: 'bg-orange-lt' };
    case 2: return { text: t('Problematic'), cls: 'bg-purple-lt' };
    case 3: return { text: t('Proofread'), cls: 'bg-yellow-lt' };
    case 4: return { text: t('Validated'), cls: 'bg-green-lt' };
    default: return { text: '?', cls: '' };
  }
}

function toRow(p: OcrPage): OcrRow {
  return { ...p, on: s.onlyWanted ? p.wanted : true, raw: '', text: '', image: null, status: '', message: '', revid: null };
}

function setRows(pages: OcrPage[], replace = true) {
  const have = new Set(replace ? [] : rows.value.map((r) => r.title));
  const fresh = pages.filter((p) => !have.has(p.title)).map(toRow);
  rows.value = replace ? fresh : [...rows.value, ...fresh];
  plan.value = null;
  if (replace || cur.value < 0) cur.value = rows.value.findIndex((r) => r.on);
  if (row.value) void loadImage(row.value);
}

async function loadIndex() {
  const w = target.value;
  if (!w || !indexInput.value.trim() || busy.value) return;
  loading.value = true;
  error.value = '';
  notice.value = '';
  try {
    const r = await get<{ index: string; file: string; pages: OcrPage[]; truncated: boolean }>(`/api/wsocr/index?wiki=${encodeURIComponent(w)}&index=${encodeURIComponent(indexInput.value.trim())}`);
    indexInput.value = r.index;
    if (!r.pages.length) notice.value = t('No pages were found for this index.');
    else if (r.truncated) notice.value = t('Only the first {n} pages are shown.', { n: r.pages.length });
    setRows(r.pages);
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.value = false;
  }
}

async function loadRange() {
  const w = target.value;
  if (!w || !range.file.trim() || busy.value) return;
  loading.value = true;
  error.value = '';
  notice.value = '';
  try {
    const r = await post<{ pages: OcrPage[] }>('/api/wsocr/range', { wiki: w, file: range.file.trim(), from: range.from, to: range.to });
    setRows(r.pages);
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.value = false;
  }
}

async function addList(list: string[], replace = false) {
  const w = target.value;
  if (!w || busy.value) return;
  loading.value = true;
  error.value = '';
  notice.value = '';
  try {
    const all: OcrPage[] = [];
    let skipped = 0;
    for (let i = 0; i < list.length; i += 500) {
      const r = await post<{ pages: OcrPage[]; skipped: number }>('/api/wsocr/status', { wiki: w, titles: list.slice(i, i + 500) });
      all.push(...r.pages);
      skipped += r.skipped;
    }
    if (skipped) notice.value = t('{n} titles outside the Page namespace were left out.', { n: skipped });
    setRows(all, replace);
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.value = false;
  }
}

async function loadImage(r: OcrRow) {
  if (r.image || !target.value) return;
  try {
    const img = await post<{ url: string | null }>('/api/wsocr/image', { wiki: target.value, title: r.title, width: s.width });
    r.image = img.url;
  } catch (e) {
    r.message = errText(e);
  }
}

function pick(i: number) {
  if (i < 0 || i >= rows.value.length) return;
  cur.value = i;
  plan.value = null;
  void loadImage(rows.value[i]);
}

function step(d: number) {
  let i = cur.value + d;
  while (i >= 0 && i < rows.value.length && !rows.value[i].on) i += d;
  if (i >= 0 && i < rows.value.length) pick(i);
}

async function ocrOne(r: OcrRow) {
  const w = target.value;
  if (!w) return;
  r.status = 'working';
  r.message = '';
  try {
    const res = await post<{ image: { url: string | null }; text: string }>('/api/wsocr/ocr', { wiki: w, title: r.title, engine: s.engine, langs: langList.value, width: s.width });
    r.image = res.image.url || r.image;
    r.raw = res.text;
    r.text = s.autoClean ? cleanText(res.text, opts.value, rules.value) : res.text.trim();
    r.status = 'ocr';
    if (!r.text.trim()) r.message = t('The OCR found no text.');
  } catch (e) {
    r.status = 'error';
    r.message = errText(e);
  }
}

async function ocrCurrent() {
  if (row.value && !busy.value) {
    plan.value = null;
    await ocrOne(row.value);
  }
}

async function ocrAll() {
  if (busy.value || !toOcr.value.length) return;
  const todo = [...toOcr.value];
  ocrBatch.begin(todo.length);
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      if (!(await ocrBatch.gate())) return;
      const r = todo[next++];
      ocrBatch.step(r.title);
      await ocrOne(r);
      ocrBatch.count(r.status === 'error' ? 'error' : 'saved');
      ocrBatch.advance();
    }
  };
  await Promise.all([worker(), worker()]);
  ocrBatch.end();
}

function applyClean(fromRaw: boolean) {
  const r = row.value;
  if (!r) return;
  r.text = cleanText(fromRaw && r.raw ? r.raw : r.text, opts.value, rules.value);
  plan.value = null;
}

function cleanAll() {
  for (const r of chosen.value) if (r.status === 'ocr' && r.raw) r.text = cleanText(r.raw, opts.value, rules.value);
  plan.value = null;
}

async function showPlan() {
  const r = row.value;
  if (!r || !target.value || planBusy.value) return;
  planBusy.value = true;
  try {
    plan.value = await post<Plan>('/api/wsocr/plan', { wiki: target.value, title: r.title, body: r.text, header: hf.header, footer: hf.footer, overwrite: s.overwrite });
  } catch (e) {
    r.message = errText(e);
  } finally {
    planBusy.value = false;
  }
}

async function saveRow(r: OcrRow): Promise<boolean> {
  try {
    const res = await post<{ title: string; revid: number | null; nochange: boolean; created: boolean }>('/api/wsocr/save', {
      wiki: target.value, title: r.title, body: r.text, header: hf.header, footer: hf.footer, summary: s.summary || undefined, engine: s.engine, overwrite: s.overwrite,
    });
    r.status = res.nochange ? 'unchanged' : 'saved';
    r.revid = res.revid;
    r.exists = true;
    r.quality = 1;
    r.message = '';
    log.value.unshift({ id: logId++, ok: true, title: res.title, text: res.nochange ? t('No change needed') : res.created ? t('Created') : t('Updated'), revid: res.revid });
    return true;
  } catch (e) {
    r.status = 'error';
    r.message = errText(e);
    log.value.unshift({ id: logId++, ok: false, title: r.title, text: r.message, revid: null });
    return false;
  }
}

async function saveCurrent() {
  const r = row.value;
  if (!r || !r.text.trim() || busy.value || !boot.user) return;
  saveBatch.begin(1);
  saveBatch.step(r.title);
  const ok = await saveRow(r);
  saveBatch.count(ok ? (r.status === 'unchanged' ? 'unchanged' : 'saved') : 'error');
  saveBatch.advance();
  saveBatch.end();
  plan.value = null;
  if (ok) step(1);
}

function skipCurrent() {
  const r = row.value;
  if (!r) return;
  r.on = false;
  r.status = r.status === 'saved' ? r.status : 'skipped';
  step(1);
}

async function saveAll() {
  if (busy.value || !boot.user || !toSave.value.length) return;
  const todo = [...toSave.value];
  saveBatch.begin(todo.length);
  for (const [i, r] of todo.entries()) {
    if (!(await saveBatch.gate())) break;
    saveBatch.step(r.title);
    const ok = await saveRow(r);
    saveBatch.count(ok ? (r.status === 'unchanged' ? 'unchanged' : 'saved') : 'error');
    saveBatch.advance();
    if (i < todo.length - 1 && !saveBatch.state.stopping) await sleep(Math.max(0, s.delay) * 1000);
  }
  saveBatch.end();
}

function selectWanted() {
  for (const r of rows.value) if (r.status !== 'saved') r.on = r.wanted;
}
function selectAll(v: boolean) {
  for (const r of rows.value) if (r.status !== 'saved') r.on = v;
}

const short = (title: string) => title.slice(title.indexOf(':') + 1);
</script>

<template>
  <div class="wi-tool wi-wsocr">
    <p v-if="!targetWiki" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a Wikisource as the target wiki to start.') }}</span></p>
    <p v-else-if="!isWikisource" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('This tool is meant for Wikisource; the chosen wiki may not have ProofreadPage.') }}</span></p>

    <div class="wi-split">
      <div class="wi-main">
        <div class="card wi-tabs-card" data-wm="blue">
          <div class="card-header">
            <ul class="nav nav-tabs card-header-tabs" role="tablist">
              <li class="nav-item"><button type="button" class="nav-link" :class="{ active: s.source === 'index' }" role="tab" :aria-selected="s.source === 'index'" @click="s.source = 'index'"><i class="ti ti-book-2 me-1"></i>{{ t('Index') }}</button></li>
              <li class="nav-item"><button type="button" class="nav-link" :class="{ active: s.source === 'range' }" role="tab" :aria-selected="s.source === 'range'" @click="s.source = 'range'"><i class="ti ti-arrows-horizontal me-1"></i>{{ t('Page range') }}</button></li>
              <li class="nav-item"><button type="button" class="nav-link" :class="{ active: s.source === 'list' }" role="tab" :aria-selected="s.source === 'list'" @click="s.source = 'list'"><i class="ti ti-list me-1"></i>{{ t('Page list') }}</button></li>
            </ul>
          </div>
          <div class="card-body">
            <div v-if="s.source === 'index'" role="tabpanel">
              <ZField :label="t('Index page or file name')" :help="t('All Page: pages of the index are listed.')">
                <div class="wi-title-row">
                  <input v-model="indexInput" class="form-control" spellcheck="false" @keydown.enter="loadIndex" />
                  <button type="button" class="btn btn-primary" :disabled="!targetWiki || !indexInput.trim() || busy" @click="loadIndex"><i class="ti ti-download me-1"></i>{{ t('Load') }}</button>
                </div>
              </ZField>
            </div>
            <div v-else-if="s.source === 'range'" role="tabpanel">
              <ZField :label="t('PDF or DjVu file')"><input v-model="range.file" class="form-control" spellcheck="false" /></ZField>
              <div class="wi-two">
                <ZField :label="t('From page')"><input v-model.number="range.from" class="form-control" type="number" min="1" /></ZField>
                <ZField :label="t('To page')"><input v-model.number="range.to" class="form-control" type="number" min="1" /></ZField>
              </div>
              <div class="wi-actions">
                <button type="button" class="btn btn-primary" :disabled="!targetWiki || !range.file.trim() || busy" @click="loadRange"><i class="ti ti-download me-1"></i>{{ t('Load') }}</button>
              </div>
            </div>
            <div v-else role="tabpanel">
              <p class="wi-lead">{{ t('Any list of pages in the Page namespace, e.g. pages starting with a file name.') }}</p>
              <PageListPicker :wiki="target" default-kind="prefix" @add="addList" @replace="(l) => addList(l, true)" />
            </div>
            <div v-if="loading" class="progress progress-sm wi-progress" :aria-label="t('Loading…')"><div class="progress-bar progress-bar-indeterminate"></div></div>
            <p v-if="notice" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ notice }}</span></p>
            <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
          </div>
        </div>

        <div class="card" data-wm="green">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-scan me-2"></i>{{ t('OCR and clean-up') }}</h3></div>
          <div class="card-body">
            <div class="wi-two">
              <ZField :label="t('OCR engine')">
                <select v-model="s.engine" class="form-select">
                  <option value="tesseract">Tesseract</option>
                  <option value="google">Google</option>
                </select>
              </ZField>
              <ZField :label="t('Languages')" :help="t('Codes, separated by commas')"><input v-model="s.langs" class="form-control" spellcheck="false" placeholder="bn, en" /></ZField>
            </div>
            <label class="form-check"><input v-model="s.autoClean" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Clean up the OCR text right away') }}</span></label>
            <label class="form-check"><input v-model="s.hyphens" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Join words split by a hyphen at the line end') }}</span></label>
            <label class="form-check"><input v-model="s.unwrap" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Remove line breaks inside paragraphs') }}</span></label>
            <label class="form-check"><input v-model="s.spaces" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Tidy spaces and blank lines') }}</span></label>
            <details class="wi-more">
              <summary>{{ t('Find and replace rules ({n})', { n: rules.filter((r) => r.on && r.find).length }) }}</summary>
              <RuleEditor v-model="rules" :wiki="target" />
            </details>
            <details class="wi-more">
              <summary>{{ t('Header and footer for new pages') }}</summary>
              <p class="wi-hint">{{ t('Existing pages keep their own header and footer.') }}</p>
              <ZField :label="t('Header')"><textarea v-model="hf.header" class="form-control wi-ocr-mono" rows="2" spellcheck="false"></textarea></ZField>
              <ZField :label="t('Footer')"><textarea v-model="hf.footer" class="form-control wi-ocr-mono" rows="2" spellcheck="false" placeholder="<references/>"></textarea></ZField>
            </details>
            <details class="wi-more">
              <summary>{{ t('Saving options') }}</summary>
              <div class="wi-two">
                <ZField :label="t('Seconds between edits')"><input v-model.number="s.delay" class="form-control" type="number" min="0" max="120" /></ZField>
                <ZField :label="t('Image width (px)')"><input v-model.number="s.width" class="form-control" type="number" min="200" max="4000" step="100" /></ZField>
              </div>
              <ZField :label="t('Own edit summary')" :help="t('Leave empty for the automatic summary.')"><input v-model="s.summary" class="form-control" maxlength="300" /></ZField>
              <label class="form-check"><input v-model="s.overwrite" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Also replace text of pages that are already proofread or without text') }}</span></label>
              <p v-if="s.overwrite" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('Proofread work will be replaced by raw OCR text and set back to not proofread.') }}</span></p>
            </details>
          </div>
        </div>

        <div v-if="rows.length" class="card" data-wm="red">
          <div class="card-header d-flex flex-wrap align-items-center gap-2">
            <h3 class="card-title m-0 wi-grow"><i class="ti ti-files me-2"></i>{{ t('Pages') }}</h3>
            <span class="badge">{{ t('{n} pages', { n: counts.total }) }}</span>
            <span v-if="counts.missing" class="badge bg-red-lt">{{ t('{n} missing', { n: counts.missing }) }}</span>
            <span v-if="counts.notProofread" class="badge bg-orange-lt">{{ t('{n} not proofread', { n: counts.notProofread }) }}</span>
            <span v-if="counts.done" class="badge bg-green-lt">{{ t('{n} saved', { n: counts.done }) }}</span>
          </div>
          <div class="card-body">
            <div class="wi-actions wi-flush-top">
              <button type="button" class="btn btn-sm" :disabled="busy" @click="selectWanted">{{ t('Only missing and not proofread') }}</button>
              <button type="button" class="btn btn-sm" :disabled="busy" @click="selectAll(true)">{{ t('Select all') }}</button>
              <button type="button" class="btn btn-sm" :disabled="busy" @click="selectAll(false)">{{ t('Select none') }}</button>
            </div>
            <div class="wi-ocr-list">
              <button
                v-for="(r, i) in rows" :key="r.title" type="button" class="wi-ocr-page" :class="[{ 'is-cur': i === cur, 'is-off': !r.on }, `is-${r.status || 'idle'}`]"
                :title="r.title + (r.message ? ` — ${r.message}` : '')" @click="pick(i)"
              >
                <input v-model="r.on" class="form-check-input" type="checkbox" :aria-label="r.title" :disabled="busy" @click.stop />
                <span class="wi-ocr-num">{{ r.label || r.n || short(r.title) }}</span>
                <span class="badge" :class="qualityOf(r).cls">{{ qualityOf(r).text }}</span>
                <i v-if="r.status === 'working'" class="ti ti-loader-2 wi-spin"></i>
                <i v-else-if="r.status === 'ocr'" class="ti ti-file-text text-blue"></i>
                <i v-else-if="r.status === 'saved' || r.status === 'unchanged'" class="ti ti-circle-check text-green"></i>
                <i v-else-if="r.status === 'error'" class="ti ti-alert-circle text-red"></i>
              </button>
            </div>
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="busy || !toOcr.length" @click="ocrAll"><i class="ti ti-scan me-1"></i>{{ t('Run OCR on {n} pages', { n: toOcr.length }) }}</button>
              <button type="button" class="btn" :disabled="busy || !toSave.length" @click="cleanAll"><i class="ti ti-wand me-1"></i>{{ t('Clean up all again') }}</button>
            </div>
            <div v-if="ocrBatch.state.running || ocrBatch.state.total" class="wi-ocr-run">
              <div class="progress progress-sm wi-progress" :aria-label="t('OCR')"><div class="progress-bar" :style="{ width: ocrBatch.progress.value + '%' }"></div></div>
              <p class="wi-hint">{{ t('OCR: {done} of {total}', { done: ocrBatch.state.done, total: ocrBatch.state.total }) }}<template v-if="ocrBatch.state.error"> · {{ t('{n} errors', { n: ocrBatch.state.error }) }}</template></p>
              <div v-if="ocrBatch.state.running" class="wi-actions">
                <button v-if="!ocrBatch.state.paused" type="button" class="btn btn-sm" @click="ocrBatch.pause()"><i class="ti ti-player-pause me-1"></i>{{ t('Pause') }}</button>
                <button v-else type="button" class="btn btn-sm btn-primary" @click="ocrBatch.resume()"><i class="ti ti-player-play me-1"></i>{{ t('Resume') }}</button>
                <button type="button" class="btn btn-sm btn-outline-danger" :disabled="ocrBatch.state.stopping" @click="ocrBatch.stop()"><i class="ti ti-player-stop me-1"></i>{{ t('Stop') }}</button>
              </div>
            </div>
            <LoginCard v-if="!boot.user" :what="t('Log in to save pages.')" />
            <div v-else class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="busy || !toSave.length" @click="saveAll"><i class="ti ti-device-floppy me-1"></i>{{ t('Save {n} pages', { n: toSave.length }) }}</button>
              <span class="wi-hint">{{ t('{s} s between edits', { s: s.delay }) }}</span>
            </div>
            <BatchBar :batch="saveBatch" />
          </div>
        </div>
      </div>

      <div class="wi-side">
        <div class="card">
          <div class="card-header d-flex flex-wrap align-items-center gap-2">
            <h3 class="card-title m-0 wi-grow"><i class="ti ti-eye me-2"></i>{{ row ? short(row.title) : t('Review') }}</h3>
            <template v-if="row">
              <button type="button" class="btn btn-sm btn-ghost-secondary btn-icon" :aria-label="t('Previous')" @click="step(-1)"><i class="ti ti-chevron-left"></i></button>
              <button type="button" class="btn btn-sm btn-ghost-secondary btn-icon" :aria-label="t('Next')" @click="step(1)"><i class="ti ti-chevron-right"></i></button>
            </template>
          </div>
          <div class="card-body">
            <p v-if="!row" class="wi-hint">{{ t('Load pages, then pick one to see its scan and OCR text side by side.') }}</p>
            <template v-else>
              <p class="wi-hint">
                <a v-if="targetWiki" :href="pageUrl(targetWiki, row.title)" target="_blank" rel="noopener">{{ row.title }}</a>
                · <span class="badge" :class="qualityOf(row).cls">{{ qualityOf(row).text }}</span>
              </p>
              <div class="wi-ocr-review">
                <div class="wi-ocr-scan">
                  <div class="wi-ocr-zoom">
                    <button type="button" class="btn btn-sm btn-ghost-secondary btn-icon" :aria-label="t('Zoom out')" :disabled="s.zoom <= 50" @click="s.zoom -= 25"><i class="ti ti-zoom-out"></i></button>
                    <span class="wi-hint">{{ s.zoom }}%</span>
                    <button type="button" class="btn btn-sm btn-ghost-secondary btn-icon" :aria-label="t('Zoom in')" :disabled="s.zoom >= 300" @click="s.zoom += 25"><i class="ti ti-zoom-in"></i></button>
                    <a v-if="row.image" :href="row.image" target="_blank" rel="noopener" class="btn btn-sm btn-ghost-secondary btn-icon" :aria-label="t('Open the image')"><i class="ti ti-external-link"></i></a>
                  </div>
                  <div class="wi-ocr-imgbox">
                    <img v-if="row.image" :src="row.image" :alt="row.title" :style="{ width: s.zoom + '%' }" />
                    <p v-else class="wi-hint">{{ t('Loading…') }}</p>
                  </div>
                </div>
                <div class="wi-ocr-text">
                  <textarea v-model="row.text" class="form-control wi-ocr-mono" spellcheck="false" :aria-label="t('Page text')" :placeholder="t('Run OCR or type the text.')" @input="plan = null"></textarea>
                </div>
              </div>
              <p v-if="row.message" class="wi-msg" :class="row.status === 'error' ? 'is-error' : 'is-notice'"><i class="ti ti-info-circle"></i><span>{{ row.message }}</span></p>
              <div class="wi-actions">
                <button type="button" class="btn" :disabled="busy || row.status === 'working'" @click="ocrCurrent"><i class="ti ti-scan me-1"></i>{{ row.raw ? t('Run OCR again') : t('Run OCR') }}</button>
                <button type="button" class="btn" :disabled="!row.text.trim() && !row.raw" @click="applyClean(false)"><i class="ti ti-wand me-1"></i>{{ t('Clean up') }}</button>
                <button v-if="row.raw" type="button" class="btn btn-ghost-secondary" @click="applyClean(true)"><i class="ti ti-refresh me-1"></i>{{ t('Back to the OCR text') }}</button>
                <button type="button" class="btn btn-ghost-secondary" :disabled="!row.text.trim() || planBusy" @click="showPlan"><i class="ti ti-arrows-diff me-1"></i>{{ t('Show changes') }}</button>
              </div>
              <div v-if="plan" class="wi-ocr-plan">
                <DiffTable v-if="plan.diff" :html="plan.diff" inline />
                <template v-else>
                  <p class="wi-hint">{{ plan.exists ? t('The full new page text:') : t('This page will be created with:') }}</p>
                  <pre class="wi-ocr-pre">{{ plan.text }}</pre>
                </template>
              </div>
              <LoginCard v-if="!boot.user" :what="t('Log in to save pages.')" />
              <div v-else class="wi-actions">
                <button type="button" class="btn btn-primary" :disabled="busy || !row.text.trim()" @click="saveCurrent"><i class="ti ti-device-floppy me-1"></i>{{ t('Save and next') }}</button>
                <button type="button" class="btn btn-ghost-secondary" :disabled="busy" @click="skipCurrent"><i class="ti ti-player-skip-forward me-1"></i>{{ t('Skip') }}</button>
              </div>
            </template>
          </div>
        </div>

        <div v-if="log.length" class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-history me-2"></i>{{ t('Log') }}</h3></div>
          <ul class="list-group list-group-flush wi-ocr-log">
            <li v-for="l in log" :key="l.id" class="list-group-item">
              <i :class="l.ok ? 'ti ti-circle-check text-green' : 'ti ti-alert-circle text-red'"></i>
              <span class="wi-grow">
                <a v-if="targetWiki" :href="pageUrl(targetWiki, l.title)" target="_blank" rel="noopener">{{ short(l.title) }}</a>
                <span class="wi-hint"> · {{ l.text }}</span>
              </span>
              <a v-if="targetWiki && l.revid" :href="diffUrl(targetWiki, l.revid)" target="_blank" rel="noopener" class="wi-hint">{{ t('diff') }}</a>
            </li>
          </ul>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-wsocr .card[data-wm] { border-top: 3px solid var(--wm); }
.wi-ocr-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: .85rem; }
.wi-ocr-list { display: flex; flex-wrap: wrap; gap: .375rem; max-height: 320px; overflow-y: auto; padding: 2px; }
.wi-ocr-page { display: inline-flex; align-items: center; gap: .375rem; border: 1px solid var(--z-border); border-radius: 6px; background: transparent; padding: .25rem .5rem; font-size: .8rem; color: inherit; cursor: pointer; }
.wi-ocr-page.is-cur { border-color: var(--wm-blue); box-shadow: 0 0 0 2px color-mix(in srgb, var(--wm-blue) 25%, transparent); }
.wi-ocr-page.is-off { opacity: .55; }
.wi-ocr-page.is-saved, .wi-ocr-page.is-unchanged { border-color: var(--wm-green); }
.wi-ocr-page.is-error { border-color: var(--wm-red); }
.wi-ocr-num { font-weight: 600; min-width: 1.5rem; text-align: center; }
.wi-ocr-review { display: grid; grid-template-columns: minmax(0, 1fr); gap: .75rem; }
.wi-ocr-zoom { display: flex; align-items: center; gap: .25rem; margin-bottom: .25rem; }
.wi-ocr-imgbox { border: 1px solid var(--z-border); border-radius: 6px; overflow: auto; height: 360px; background: #fff; }
.wi-ocr-imgbox img { display: block; max-width: none; }
.wi-ocr-text textarea { height: 360px; resize: vertical; }
.wi-ocr-plan { margin-top: .75rem; }
.wi-ocr-pre { white-space: pre-wrap; overflow-wrap: anywhere; font-size: .8rem; max-height: 300px; overflow: auto; border: 1px solid var(--z-border); border-radius: 6px; padding: .5rem; }
.wi-ocr-log .list-group-item { display: flex; align-items: flex-start; gap: .5rem; font-size: .875rem; overflow-wrap: anywhere; }
.wi-spin { animation: wi-ocr-spin 1s linear infinite; }
@keyframes wi-ocr-spin { to { transform: rotate(360deg); } }
@media (min-width: 768px) {
  .wi-ocr-review { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .wi-ocr-imgbox, .wi-ocr-text textarea { height: 560px; }
}
</style>
