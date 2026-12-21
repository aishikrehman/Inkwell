<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { boot, post } from '@/lib/api';
import { errText, lang as uiLang, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { usePrefill } from '@/lib/prefill';
import { downloadText, sleep } from '@/lib/settings';
import LoginCard from '@/components/LoginCard.vue';
import ZField from '@/components/z/ZField.vue';
import ZFold from '@/components/z/ZFold.vue';
import {
  EXAMPLE_CSV, EXAMPLE_V1, FIELD_LABEL, STATUS, timeText, wikidataDiff, wikidataUrl,
  type BsEdit, type BsPlan, type BsSaveResult, type BsSnak, type BsStatus, type BsValidation, type BsValue,
} from '@/components/batchstatements/batch';

interface Settings { delay: number; summary: string; pageSize: number }
interface RunState { status: 'idle' | 'saving' | 'saved' | 'unchanged' | 'failed'; id?: string; revid?: number | null; error?: string }
interface LogLine { key: string; id: string; ok: boolean; text: string; revid: number | null }
type Filter = 'all' | 'changes' | BsStatus;

const KEY = 'wi-settings:batchstatements';
const TEXT_KEY = 'wi-batchstatements-text';
const s = reactive<Settings>({ delay: 5, summary: '', pageSize: 50, ...readStore<Partial<Settings>>(KEY, {}) });
watch(s, (v) => writeStore(KEY, v), { deep: true });

const text = ref(readStore<string>(TEXT_KEY, ''));
const preIds = usePrefill().ids.filter((x) => !new RegExp(`^${x}\\t`, 'm').test(text.value));
if (preIds.length) text.value = [...preIds.map((x) => `${x}\t`), text.value.replace(/^\n+/, '')].filter(Boolean).join('\n');
let saveTimer: ReturnType<typeof setTimeout> | null = null;
watch(text, (v) => {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => writeStore(TEXT_KEY, v.length < 200_000 ? v : ''), 500);
});

const editor = ref<HTMLTextAreaElement | null>(null);
const result = ref<BsValidation | null>(null);
const validatedText = ref('');
const validating = ref(false);
const error = ref('');
const notice = ref('');
const filter = ref<Filter>('all');
const page = ref(0);
const runs = reactive<Record<string, RunState>>({});
const log = ref<LogLine[]>([]);
const batch = reactive({ running: false, paused: false, stopping: false, done: 0, total: 0, current: '' });
let wake: (() => void) | null = null;

const labels = computed(() => result.value?.labels || {});
const stale = computed(() => !!result.value && validatedText.value !== text.value);
const format = computed(() => (/^\s*"?qid"?\s*(,|$)/i.test(text.value.split(/\r?\n/).find((l) => l.trim()) || '') ? 'csv' : 'v1'));
const lineCount = computed(() => text.value.split(/\r?\n/).filter((l) => l.trim()).length);
const savable = computed(() => (result.value?.plans || []).filter((p) => p.changes > 0 && p.v1 && !p.missing));
const pending = computed(() => savable.value.filter((p) => !['saved', 'unchanged'].includes(runs[p.key]?.status || 'idle')));
const shown = computed(() => {
  const list = result.value?.plans || [];
  if (filter.value === 'all') return list;
  if (filter.value === 'changes') return list.filter((p) => p.changes > 0);
  return list.filter((p) => p.rows.some((r) => r.status === filter.value));
});
const pageCount = computed(() => Math.max(1, Math.ceil(shown.value.length / s.pageSize)));
const pageItems = computed(() => shown.value.slice(page.value * s.pageSize, (page.value + 1) * s.pageSize));
const progress = computed(() => (batch.total ? Math.round((batch.done / batch.total) * 100) : 0));
const totalChanges = computed(() => pending.value.reduce((n, p) => n + p.changes, 0));
watch([filter, () => s.pageSize], () => { page.value = 0; });
watch(pageCount, (n) => { if (page.value >= n) page.value = n - 1; });

const COUNT_CHIPS: { key: BsStatus; label: string }[] = [
  { key: 'new', label: 'New' },
  { key: 'update', label: 'Adds to existing' },
  { key: 'remove', label: 'Remove' },
  { key: 'present', label: 'Already present' },
  { key: 'error', label: 'Errors' },
];

function label(id: string): string {
  return labels.value[id] || '';
}

function valueText(v: BsValue): string {
  switch (v.type) {
    case 'entity': return label(v.id) ? `${label(v.id)} (${v.id})` : v.id;
    case 'string': return v.text;
    case 'monolingual': return `${v.text} (${v.lang})`;
    case 'quantity': {
      const unit = v.unit ? ` ${label(v.unit) || v.unit}` : '';
      return `${v.amount.replace(/^\+/, '')}${v.tolerance ? ` ±${v.tolerance}` : ''}${unit}`;
    }
    case 'time': return `${timeText(v.time, v.precision)}${v.julian ? ` (${t('Julian')})` : ''}`;
    case 'globe': return `${v.lat}, ${v.lon}`;
    case 'somevalue': return t('unknown value');
    case 'novalue': return t('no value');
  }
}

function snakLine(sn: BsSnak): string {
  return `${label(sn.property) || sn.property}: ${valueText(sn.value)}`;
}

function what(c: BsEdit): { prop: string; id: string } {
  if (c.op === 'term') return { prop: `${t(FIELD_LABEL[c.field])} · ${c.lang}`, id: '' };
  return { prop: label(c.snak.property) || c.snak.property, id: c.snak.property };
}

function entityTitle(p: BsPlan): string {
  const r = runs[p.key];
  if (p.create) return r?.id || t('New item');
  return p.id || p.key;
}

function rowCounts(p: BsPlan) {
  const out: Partial<Record<BsStatus, number>> = {};
  for (const r of p.rows) out[r.status] = (out[r.status] || 0) + 1;
  return out;
}

async function validate() {
  error.value = '';
  notice.value = '';
  if (!text.value.trim()) { error.value = t('Write or paste a batch first.'); return; }
  if (batch.running) return;
  validating.value = true;
  try {
    const r = await post<BsValidation>('/api/batchstatements/validate', { text: text.value, uselang: uiLang.value });
    result.value = r;
    validatedText.value = text.value;
    for (const k of Object.keys(runs)) delete runs[k];
    page.value = 0;
    filter.value = r.counts.error ? 'error' : 'all';
    if (!r.plans.length && !r.errors.length) notice.value = t('No commands found.');
  } catch (e) {
    error.value = errText(e);
  } finally {
    validating.value = false;
  }
}

function useExample(kind: 'v1' | 'csv') {
  if (text.value.trim() && !window.confirm(t('Replace the current batch with the example?'))) return;
  text.value = kind === 'csv' ? EXAMPLE_CSV : EXAMPLE_V1;
  result.value = null;
}

function clearAll() {
  if (batch.running) return;
  if (text.value.trim() && !window.confirm(t('Clear the batch?'))) return;
  text.value = '';
  result.value = null;
  log.value = [];
}

function goToLine(line: number) {
  const el = editor.value;
  if (!el) return;
  const lines = text.value.split('\n');
  const start = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
  const end = start + (lines[line - 1]?.length || 0);
  el.focus();
  el.setSelectionRange(start, end);
  const lh = parseFloat(getComputedStyle(el).lineHeight) || 20;
  el.scrollTop = Math.max(0, (line - 3) * lh);
}

async function copyV1() {
  const out = result.value?.v1 || '';
  if (!out) return;
  try {
    await navigator.clipboard.writeText(out);
    notice.value = t('The batch was copied in V1 form.');
  } catch {
    downloadText('batch.txt', out);
  }
}
function downloadV1() {
  if (result.value?.v1) downloadText('batch-v1.txt', result.value.v1);
}
function putV1() {
  if (!result.value?.v1) return;
  text.value = result.value.v1;
}

async function saveOne(p: BsPlan): Promise<RunState['status']> {
  runs[p.key] = { status: 'saving' };
  batch.current = entityTitle(p);
  try {
    const r = await post<BsSaveResult>('/api/batchstatements/save', { text: p.v1, summary: s.summary, baserevid: p.create ? undefined : p.revid || undefined });
    runs[p.key] = { status: r.nochange ? 'unchanged' : 'saved', id: r.id, revid: r.revid };
    log.value.unshift({ key: p.key, id: r.id, ok: true, revid: r.nochange ? null : r.revid, text: r.nochange ? t('No change') : t('{n} changes saved', { n: r.changes }) });
    return runs[p.key].status;
  } catch (e) {
    runs[p.key] = { status: 'failed', error: errText(e) };
    log.value.unshift({ key: p.key, id: entityTitle(p), ok: false, revid: null, text: errText(e) });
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

async function saveAll() {
  const queue = [...pending.value];
  if (!queue.length || batch.running) return;
  const creates = queue.filter((p) => p.create).length;
  const msg = t('Save {changes} changes on {n} Wikidata entities?', { changes: totalChanges.value, n: queue.length }) + (creates ? `\n${t('{n} new items will be created.', { n: creates })}` : '');
  if (!window.confirm(msg)) return;
  Object.assign(batch, { running: true, paused: false, stopping: false, done: 0, total: queue.length, current: '' });
  try {
    for (let i = 0; i < queue.length; i++) {
      if (!(await gate())) break;
      const r = await saveOne(queue[i]);
      batch.done++;
      if (i < queue.length - 1 && r === 'saved') await wait(s.delay);
    }
  } finally {
    Object.assign(batch, { running: false, paused: false, stopping: false, current: '' });
  }
}

async function saveSingle(p: BsPlan) {
  if (batch.running) return;
  if (p.create && !window.confirm(t('Create this new item on Wikidata?'))) return;
  await saveOne(p);
  batch.current = '';
}

const runBadge = (p: BsPlan): [string, string] | null => {
  const r = runs[p.key];
  if (!r || r.status === 'idle') return null;
  return ({ saving: ['bg-blue-lt', 'Saving…'], saved: ['bg-green-lt', 'Saved'], unchanged: ['bg-secondary-lt', 'No change'], failed: ['bg-red-lt', 'Error'] } as const)[r.status] as [string, string];
};
</script>

<template>
  <div class="wi-tool wi-bs">
    <div class="row g-3">
      <div class="col-12 col-xl-5 wi-col">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title"><i class="ti ti-terminal-2 me-1"></i>{{ t('Batch') }}</h3>
            <div class="card-actions">
              <span class="badge" :class="format === 'csv' ? 'bg-green-lt' : 'bg-blue-lt'">{{ format === 'csv' ? 'CSV' : 'V1' }}</span>
            </div>
          </div>
          <div class="card-body">
            <ZField :label="t('Commands')" :help="t('QuickStatements V1 (tab or | between fields) or CSV with a qid column. {n} lines.', { n: lineCount })">
              <textarea
                ref="editor"
                v-model="text"
                class="form-control wi-mono wi-bs-editor"
                rows="16"
                spellcheck="false"
                autocomplete="off"
                :placeholder="'Q42\tP31\tQ5\nQ42\tLen\t&quot;Douglas Adams&quot;'"
                :disabled="batch.running"
              ></textarea>
            </ZField>
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="validating || batch.running || !text.trim()" @click="validate">
                <span v-if="validating" class="spinner-border spinner-border-sm me-1" role="status"></span><i v-else class="ti ti-checks me-1"></i>{{ t('Validate') }}
              </button>
              <button type="button" class="btn" :disabled="batch.running" @click="useExample('v1')"><i class="ti ti-bulb me-1"></i>{{ t('Example') }}</button>
              <button type="button" class="btn" :disabled="batch.running" @click="useExample('csv')"><i class="ti ti-file-spreadsheet me-1"></i>{{ t('CSV example') }}</button>
              <button type="button" class="btn btn-ghost-secondary" :disabled="batch.running || !text" @click="clearAll"><i class="ti ti-eraser me-1"></i>{{ t('Clear') }}</button>
            </div>
            <div v-if="stale" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('The batch changed since it was checked. Validate again before saving.') }}</span></div>
          </div>
        </div>

        <ZFold :title="t('Syntax')" :description="t('Commands, values, qualifiers and references.')" icon="help">
          <div class="wi-bs-help">
            <table class="table table-sm wi-bs-syntax">
              <tbody>
                <tr><td><code>Q42 → P31 → Q5</code></td><td>{{ t('Add a statement (fields separated by tabs or |).') }}</td></tr>
                <tr><td><code>CREATE</code> / <code>LAST</code></td><td>{{ t('Create a new item; LAST is the item made by the latest CREATE.') }}</td></tr>
                <tr><td><code>Len "…"</code> <code>Den</code> <code>Aen</code></td><td>{{ t('Label, description, alias in a language.') }}</td></tr>
                <tr><td><code>Senwiki "…"</code></td><td>{{ t('Sitelink to a wiki.') }}</td></tr>
                <tr><td><code>-Q42 → P31 → Q5</code></td><td>{{ t('Remove statements with this value.') }}</td></tr>
                <tr><td><code>Q5</code> <code>P17</code> <code>L7</code> <code>L7-S1</code></td><td>{{ t('Item, property, lexeme, form or sense.') }}</td></tr>
                <tr><td><code>"text"</code></td><td>{{ t('String, external id, URL, Commons file.') }}</td></tr>
                <tr><td><code>en:"text"</code></td><td>{{ t('Monolingual text.') }}</td></tr>
                <tr><td><code>1.80~0.05U11573</code></td><td>{{ t('Quantity with optional ±tolerance and unit item.') }}</td></tr>
                <tr><td><code>+1967-01-17T00:00:00Z/11</code></td><td>{{ t('Time; /11 day, /10 month, /9 year; add /J for Julian.') }}</td></tr>
                <tr><td><code>@23.71/90.41</code></td><td>{{ t('Globe coordinate (latitude/longitude).') }}</td></tr>
                <tr><td><code>somevalue</code> <code>novalue</code></td><td>{{ t('Unknown value, no value.') }}</td></tr>
                <tr><td><code>… P580 → +2001-…/9</code></td><td>{{ t('Pairs after the main value are qualifiers.') }}</td></tr>
                <tr><td><code>… S854 → "https://…"</code></td><td>{{ t('Sxxx pairs form one reference; !Sxxx starts another.') }}</td></tr>
                <tr><td><code>/* … */</code></td><td>{{ t('A comment at the end of a line is added to the edit summary.') }}</td></tr>
                <tr><td><code>qid,Len,P31,qal580,S854,#</code></td><td>{{ t('CSV header: empty qid creates an item; qal and S columns belong to the property column before them; # is a comment.') }}</td></tr>
              </tbody>
            </table>
            <p class="form-hint mb-0">{{ t('Merging items is not done here; use the merge tool.') }} <RouterLink to="/tool/wdmerge">{{ t('Merge items') }}</RouterLink></p>
          </div>
        </ZFold>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-settings me-1"></i>{{ t('Saving') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Edit summary')" :help="t('Added after “Batch statements: N changes”. “· {site}” is added at the end.')">
              <input v-model="s.summary" class="form-control" maxlength="200" />
            </ZField>
            <div class="wi-two">
              <ZField :label="t('Delay between edits (seconds)')">
                <input v-model.number="s.delay" class="form-control" type="number" min="0" max="120" />
              </ZField>
              <ZField :label="t('Entities per page')">
                <select v-model.number="s.pageSize" class="form-select">
                  <option v-for="n in [25, 50, 100, 200]" :key="n" :value="n">{{ n }}</option>
                </select>
              </ZField>
            </div>
          </div>
        </div>
      </div>

      <div class="col-12 col-xl-7 wi-col">
        <div v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>
        <div v-if="notice" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ notice }}</span></div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title"><i class="ti ti-list-check me-1"></i>{{ t('Planned edits') }}</h3>
            <div v-if="result" class="card-actions wi-bs-export">
              <button type="button" class="btn btn-sm" :disabled="!result.v1" :title="t('Copy the batch in V1 form')" @click="copyV1"><i class="ti ti-copy me-1"></i>{{ t('Copy V1') }}</button>
              <button type="button" class="btn btn-sm" :disabled="!result.v1" @click="downloadV1"><i class="ti ti-download me-1"></i>{{ t('Download') }}</button>
              <button v-if="result.format === 'csv'" type="button" class="btn btn-sm" :disabled="!result.v1 || batch.running" @click="putV1"><i class="ti ti-transform me-1"></i>{{ t('Convert to V1') }}</button>
            </div>
          </div>
          <div v-if="!result" class="card-body text-secondary">{{ t('Write a batch and validate it to see what will change.') }}</div>
          <template v-else>
            <div class="card-body wi-bs-bar">
              <div class="wi-bs-stats">
                <div class="wi-bs-stat"><strong>{{ result.counts.entities }}</strong><span>{{ t('Entities') }}</span></div>
                <div class="wi-bs-stat"><strong>{{ result.counts.edits }}</strong><span>{{ t('Edits') }}</span></div>
                <button v-for="c in COUNT_CHIPS" :key="c.key" type="button" class="wi-bs-stat" :class="[STATUS[c.key].cls, { active: filter === c.key }]" :aria-pressed="filter === c.key" @click="filter = filter === c.key ? 'all' : c.key">
                  <strong>{{ result.counts[c.key] }}</strong><span>{{ t(c.label) }}</span>
                </button>
              </div>
              <div class="wi-bs-filter">
                <select v-model="filter" class="form-select form-select-sm" :aria-label="t('Show')">
                  <option value="all">{{ t('All entities') }}</option>
                  <option value="changes">{{ t('Only entities with changes') }}</option>
                  <option v-for="(v, k) in STATUS" :key="k" :value="k">{{ t(v.label) }}</option>
                </select>
              </div>
            </div>

            <div v-if="result.errors.length" class="card-body wi-bs-errors">
              <h4 class="wi-bs-sub"><i class="ti ti-alert-triangle me-1"></i>{{ t('{n} lines could not be read', { n: result.errors.length }) }}</h4>
              <ul class="wi-log">
                <li v-for="(e, i) in result.errors.slice(0, 200)" :key="i" class="is-error">
                  <button type="button" class="btn btn-sm btn-ghost-secondary wi-bs-line" @click="goToLine(e.line)">{{ t('Line {n}', { n: e.line }) }}</button>
                  <span>{{ e.message }}</span>
                </li>
              </ul>
            </div>

            <div v-if="!shown.length" class="card-body text-secondary">{{ t('Nothing to show with this filter.') }}</div>
            <div v-for="p in pageItems" :key="p.key" class="wi-bs-entity">
              <div class="wi-bs-head">
                <div class="wi-grow wi-bs-name">
                  <i :class="p.create ? 'ti ti-square-plus' : 'ti ti-box'" aria-hidden="true"></i>
                  <a v-if="!p.create || runs[p.key]?.id" :href="wikidataUrl(p.create ? runs[p.key]!.id! : p.id!)" target="_blank" rel="noopener"><strong>{{ entityTitle(p) }}</strong></a>
                  <strong v-else>{{ entityTitle(p) }}</strong>
                  <span v-if="p.id && label(p.id)" class="wi-bs-label">{{ label(p.id) }}</span>
                  <span v-if="p.redirectedFrom" class="badge bg-yellow-lt">{{ t('redirect from {id}', { id: p.redirectedFrom }) }}</span>
                  <span v-if="p.missing" class="badge bg-red-lt">{{ t('Not found') }}</span>
                </div>
                <span v-for="(n, k) in rowCounts(p)" :key="k" class="wi-bs-pill" :class="STATUS[k as BsStatus].cls" :title="t(STATUS[k as BsStatus].label)"><i :class="`ti ti-${STATUS[k as BsStatus].icon}`"></i>{{ n }}</span>
                <span v-if="runBadge(p)" class="badge" :class="runBadge(p)![0]">{{ t(runBadge(p)![1]) }}</span>
                <a v-if="runs[p.key]?.revid" :href="wikidataDiff(runs[p.key]!.revid!)" target="_blank" rel="noopener" class="btn btn-sm btn-ghost-secondary"><i class="ti ti-arrows-diff me-1"></i>{{ t('diff') }}</a>
                <button
                  v-if="p.changes > 0 && p.v1 && !p.missing && !['saved', 'unchanged'].includes(runs[p.key]?.status || '')"
                  type="button" class="btn btn-sm btn-primary"
                  :disabled="!boot.user || batch.running || stale || runs[p.key]?.status === 'saving'"
                  @click="saveSingle(p)"
                ><i class="ti ti-device-floppy me-1"></i>{{ t('Save') }}</button>
              </div>
              <div v-if="runs[p.key]?.error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ runs[p.key]!.error }}</span></div>
              <div class="table-responsive">
                <table class="table table-sm wi-bs-table">
                  <tbody>
                    <tr v-for="r in p.rows" :key="`${r.line}:${r.v1}`" :class="STATUS[r.status].cls">
                      <td class="wi-bs-ln"><button type="button" class="btn btn-link btn-sm p-0" :title="t('Show in the editor')" @click="goToLine(r.line)">{{ r.line }}</button></td>
                      <td class="wi-bs-prop">
                        <template v-if="r.command.op === 'claim' && r.command.remove"><i class="ti ti-minus text-danger me-1"></i></template>
                        <span>{{ what(r.command).prop }}</span>
                        <a v-if="what(r.command).id" :href="wikidataUrl(what(r.command).id)" target="_blank" rel="noopener" class="wi-bs-id">{{ what(r.command).id }}</a>
                      </td>
                      <td class="wi-bs-val">
                        <template v-if="r.command.op === 'term'">{{ r.command.text }}</template>
                        <template v-else>
                          <a v-if="r.command.snak.value.type === 'entity'" :href="wikidataUrl(r.command.snak.value.id)" target="_blank" rel="noopener">{{ valueText(r.command.snak.value) }}</a>
                          <span v-else>{{ valueText(r.command.snak.value) }}</span>
                          <ul v-if="r.command.qualifiers.length || r.command.references.length" class="wi-bs-snaks">
                            <li v-for="(q, i) in r.command.qualifiers" :key="`q${i}`"><i class="ti ti-corner-down-right"></i>{{ snakLine(q) }}</li>
                            <li v-for="(ref, i) in r.command.references" :key="`r${i}`" class="is-ref"><i class="ti ti-book-2"></i>{{ ref.map(snakLine).join(' · ') }}</li>
                          </ul>
                        </template>
                        <div v-if="r.message" class="wi-bs-msg">{{ r.message }}</div>
                      </td>
                      <td class="wi-bs-st"><span class="wi-bs-pill" :class="STATUS[r.status].cls"><i :class="`ti ti-${STATUS[r.status].icon}`"></i>{{ t(STATUS[r.status].label) }}</span></td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
            <div v-if="pageCount > 1" class="card-body wi-bs-bar">
              <button type="button" class="btn btn-sm" :disabled="page === 0" @click="page--"><i class="ti ti-chevron-left"></i>{{ t('Previous') }}</button>
              <span>{{ t('Page {page} of {pages}', { page: page + 1, pages: pageCount }) }}</span>
              <button type="button" class="btn btn-sm" :disabled="page >= pageCount - 1" @click="page++">{{ t('Next') }}<i class="ti ti-chevron-right"></i></button>
            </div>
          </template>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-player-play me-1"></i>{{ t('Run') }}</h3></div>
          <div class="card-body">
            <LoginCard v-if="!boot.user" :what="t('Log in to save the batch on Wikidata with your account.')" />
            <p v-if="!result" class="text-secondary mb-0">{{ t('Validate the batch first.') }}</p>
            <p v-else-if="!savable.length" class="text-secondary mb-0">{{ t('Nothing to save: every value is already present or has an error.') }}</p>
            <template v-else>
              <div class="wi-actions">
                <button type="button" class="btn btn-primary" :disabled="!boot.user || batch.running || stale || !pending.length" @click="saveAll">
                  <i class="ti ti-device-floppy me-1"></i>{{ t('Save all ({n} entities, {changes} changes)', { n: pending.length, changes: totalChanges }) }}
                </button>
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
            </template>
            <ul v-if="log.length" class="wi-log">
              <li v-for="(x, i) in log.slice(0, 300)" :key="i" :class="x.ok ? 'is-saved' : 'is-error'">
                <a v-if="/^[QPL]\d/.test(x.id)" :href="wikidataUrl(x.id)" target="_blank" rel="noopener">{{ x.id }}</a><span v-else>{{ x.id }}</span>
                <span v-if="label(x.id)" class="text-secondary"> {{ label(x.id) }}</span> — {{ x.text }}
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
.wi-bs-editor { min-height: 18rem; resize: vertical; white-space: pre; overflow-wrap: normal; overflow-x: auto; tab-size: 4; }
.wi-bs-help { padding: 0 1rem 1rem; }
.wi-bs-syntax td { vertical-align: top; overflow-wrap: anywhere; font-size: .8125rem; }
.wi-bs-syntax td:first-child { width: 45%; }
.wi-bs-export { display: flex; flex-wrap: wrap; gap: .35rem; }
.wi-bs-bar { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem 1rem; padding-top: .75rem; padding-bottom: .75rem; }
.wi-bs-stats { display: flex; flex-wrap: wrap; gap: .5rem; flex: 1 1 auto; }
.wi-bs-stat { display: flex; flex-direction: column; align-items: flex-start; min-width: 5.5rem; padding: .4rem .7rem; border: 1px solid var(--z-border, #eaecf0); border-left-width: 4px; border-radius: 6px; background: var(--z-surface, #fff); font: inherit; color: inherit; text-align: left; }
.wi-bs-stat strong { font-size: 1.1rem; line-height: 1.2; }
.wi-bs-stat span { font-size: .75rem; color: var(--z-muted, #72777d); }
button.wi-bs-stat { cursor: pointer; }
button.wi-bs-stat.active { box-shadow: 0 0 0 2px var(--z-brand, #36c); }
.wi-bs-stat.is-new { border-left-color: #339966; }
.wi-bs-stat.is-update { border-left-color: #006699; }
.wi-bs-stat.is-remove, .wi-bs-stat.is-error { border-left-color: #990000; }
.wi-bs-stat.is-present { border-left-color: #a2a9b1; }
.wi-bs-filter { flex: 0 1 14rem; min-width: 10rem; }
.wi-bs-errors { border-top: 1px solid var(--z-border, #eaecf0); }
.wi-bs-sub { font-size: .875rem; margin: 0 0 .25rem; color: #990000; }
.wi-bs-line { padding: 0 .35rem; margin-right: .35rem; font-family: ui-monospace, Consolas, monospace; }
.wi-bs-entity { border-top: 1px solid var(--z-border, #eaecf0); padding: .75rem 1rem; }
.wi-bs-head { display: flex; flex-wrap: wrap; align-items: center; gap: .35rem .5rem; }
.wi-bs-name { display: flex; flex-wrap: wrap; align-items: center; gap: .25rem .5rem; min-width: 0; overflow-wrap: anywhere; }
.wi-bs-label { color: var(--z-muted, #72777d); }
.wi-bs-pill { display: inline-flex; align-items: center; gap: .2rem; padding: .05rem .45rem; border-radius: 999px; font-size: .75rem; white-space: nowrap; background: #eaecf0; color: #54595d; }
.wi-bs-pill.is-new { background: rgba(51, 153, 102, .14); color: #1f6e48; }
.wi-bs-pill.is-update { background: rgba(0, 102, 153, .13); color: #005580; }
.wi-bs-pill.is-remove, .wi-bs-pill.is-error { background: rgba(153, 0, 0, .1); color: #990000; }
.wi-bs-table { margin: .5rem 0 0; }
.wi-bs-table td { vertical-align: top; overflow-wrap: anywhere; }
.wi-bs-table tr.is-present td { color: var(--z-muted, #72777d); }
.wi-bs-table tr.is-error td { background: rgba(153, 0, 0, .04); }
.wi-bs-ln { width: 1%; white-space: nowrap; font-family: ui-monospace, Consolas, monospace; }
.wi-bs-prop { width: 32%; }
.wi-bs-id { margin-left: .3rem; font-size: .75rem; color: var(--z-muted, #72777d); }
.wi-bs-st { width: 1%; white-space: nowrap; text-align: right; }
.wi-bs-snaks { list-style: none; margin: .2rem 0 0; padding: 0; font-size: .8125rem; color: var(--z-muted, #72777d); }
.wi-bs-snaks li { display: flex; gap: .3rem; align-items: baseline; }
.wi-bs-snaks li.is-ref { color: #006699; }
.wi-bs-msg { font-size: .8125rem; margin-top: .15rem; color: #990000; }
tr.is-update .wi-bs-msg, tr.is-present .wi-bs-msg, tr.is-new .wi-bs-msg { color: var(--z-muted, #72777d); }
@media (max-width: 575.98px) {
  .wi-bs-prop { width: auto; }
  .wi-bs-st { white-space: normal; }
  .wi-bs-entity { padding: .75rem .5rem; }
}
</style>
