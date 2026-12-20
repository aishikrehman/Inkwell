<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref } from 'vue';
import type { MtEngine, WikiRef } from '@wi/shared';
import { ApiError, boot, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { lines } from '@/lib/store';
import { csv, downloadText, useToolSettings } from '@/lib/settings';
import type { ImportDraft, ImportSaved } from '@/lib/types';
import { diffUrl, pageUrl, sourceWiki, targetWiki } from '@/lib/wikis';
import LoginCard from '@/components/LoginCard.vue';
import LogToolbar from '@/components/LogToolbar.vue';
import PageListPicker from '@/components/PageListPicker.vue';
import ToolSettings from '@/components/ToolSettings.vue';
import ZField from '@/components/z/ZField.vue';
import ZEmpty from '@/components/z/ZEmpty.vue';
import ZListTools from '@/components/z/ZListTools.vue';
import ZRunStats from '@/components/z/ZRunStats.vue';
import ZSteps from '@/components/z/ZSteps.vue';
import ZToast from '@/components/z/ZToast.vue';
import ZToolHead from '@/components/z/ZToolHead.vue';
import { usePlainKeys } from '@/components/z/keys';
import { useToast } from '@/components/z/toast';

type Status = 'saved' | 'skipped' | 'error';
interface Entry { id: number; source: string; title: string; status: Status; note: string; revid: number | null; sitelink: ImportSaved['sitelink'] | null; wiki: WikiRef; src: WikiRef; at: string }

const ENGINES: { value: MtEngine; label: string }[] = [
  { value: 'none', label: 'None — links only' },
  { value: 'mint', label: 'MinT (Wikimedia)' },
  { value: 'google', label: 'Google Translate' },
];
const STATUS_LABEL: Record<Status, string> = { saved: 'Saved', skipped: 'Skipped', error: 'Error' };

const ctl = useToolSettings('importer', {
  engine: 'none' as MtEngine,
  translateTitle: false,
  fromWanted: false,
});
const s = ctl.settings;

const queue = ref<string[]>([]);
const addText = ref('');
const running = ref(false);
const loading = ref(false);
const current = ref('');
const wiki = ref<WikiRef | null>(null);
const src = ref<WikiRef | null>(null);
const draft = ref<ImportDraft | null>(null);
const title = ref('');
const text = ref('');
const overwrite = ref(false);
const conflict = ref(false);
const preview = ref<string | null>(null);
const previewing = ref(false);
const saving = ref(false);
const error = ref('');
const log = ref<Entry[]>([]);
const logFilter = ref('all');
const logSearch = ref('');
const batchStart = ref(0);
const startedAt = ref<number | null>(null);
const toaster = useToast();
let nextId = 1;

const canStart = computed(() => !running.value && !!targetWiki.value && !!sourceWiki.value && queue.value.length > 0);
const fullTitle = computed(() => (draft.value && draft.value.nsName ? `${draft.value.nsName}:${title.value.trim()}` : title.value.trim()));
const needsOverwrite = computed(() => !!draft.value?.existing || conflict.value);
const canSave = computed(() => !!boot.user && !!draft.value && !saving.value && !!title.value.trim() && !!text.value.trim() && (!needsOverwrite.value || overwrite.value));
const counts = computed(() => {
  const c: Record<Status, number> = { saved: 0, skipped: 0, error: 0 };
  for (const e of log.value) c[e.status]++;
  return c;
});
const doneInBatch = computed(() => Math.max(0, log.value.length - batchStart.value));
const batchTotal = computed(() => doneInBatch.value + queue.value.length + (current.value ? 1 : 0));
const logStatuses = computed(() => (['saved', 'skipped', 'error'] as Status[]).map((v) => ({ value: v, label: STATUS_LABEL[v], count: counts.value[v] })));
const shownLog = computed(() => {
  const q = logSearch.value.trim().toLowerCase();
  return log.value.filter((e) => (logFilter.value === 'all' || e.status === logFilter.value) && (!q || e.source.toLowerCase().includes(q) || e.title.toLowerCase().includes(q) || e.note.toLowerCase().includes(q)));
});
const pickerWiki = computed(() => (s.fromWanted ? targetWiki.value?.dbname : sourceWiki.value?.dbname) || '');
const step = computed(() => (running.value ? 3 : queue.value.length ? 2 : doneInBatch.value ? 4 : 1));
const keyHint = (label: string, key: string) => `${label} (Alt+Shift+${key})`;

function onKey(e: KeyboardEvent) {
  if (!draft.value || !e.altKey || !e.shiftKey) return;
  if (e.code === 'KeyS' && canSave.value) { e.preventDefault(); void save(); }
  else if (e.code === 'KeyK') { e.preventDefault(); skip(); }
  else if (e.code === 'KeyP') { e.preventDefault(); void doPreview(); }
}
usePlainKeys({
  s: () => { if (canSave.value) void save(); },
  k: () => skip(),
  p: () => void doPreview(),
  Escape: () => { if (running.value) stop(); },
}, () => running.value);
const listen = () => window.addEventListener('keydown', onKey);
const unlisten = () => window.removeEventListener('keydown', onKey);
onMounted(listen);
onActivated(listen);
onDeactivated(unlisten);
onBeforeUnmount(unlisten);

function addTitles(list: string[]) { queue.value = lines([...queue.value, ...list].join('\n')); }
function replaceTitles(list: string[]) { queue.value = lines(list.join('\n')); }
function addTyped() {
  addTitles(lines(addText.value));
  addText.value = '';
}
function removeAt(i: number) { queue.value = queue.value.filter((_, j) => j !== i); }
function moveUp(i: number) {
  if (i <= 0) return;
  const q = [...queue.value];
  [q[i - 1], q[i]] = [q[i], q[i - 1]];
  queue.value = q;
}

function clearEditor() {
  draft.value = null;
  title.value = '';
  text.value = '';
  overwrite.value = false;
  conflict.value = false;
  preview.value = null;
  error.value = '';
}

function start() {
  if (!canStart.value || !targetWiki.value || !sourceWiki.value) return;
  wiki.value = targetWiki.value;
  src.value = sourceWiki.value;
  running.value = true;
  batchStart.value = log.value.length;
  startedAt.value = Date.now();
  void next();
}

function push(entry: Omit<Entry, 'id' | 'at' | 'wiki' | 'src'>) {
  if (!wiki.value || !src.value) return;
  log.value.unshift({ ...entry, id: nextId++, at: new Date().toISOString(), wiki: wiki.value, src: src.value });
}

async function next() {
  clearEditor();
  current.value = '';
  while (running.value && wiki.value && src.value) {
    const item = queue.value[0];
    if (!item) break;
    queue.value = queue.value.slice(1);
    current.value = item;
    loading.value = true;
    try {
      const d = await post<ImportDraft>('/api/import/prepare', { source: src.value.dbname, wiki: wiki.value.dbname, title: item, engine: s.engine, translateTitle: s.translateTitle });
      loading.value = false;
      if (!running.value) return;
      draft.value = d;
      title.value = d.title;
      text.value = d.text;
      return;
    } catch (e) {
      loading.value = false;
      const note = e instanceof ApiError && e.code === 'missingtitle' ? t('Page not found.') : errText(e);
      push({ source: item, title: '', status: 'error', note, revid: null, sitelink: null });
      toaster.error(`${item}: ${note}`);
      current.value = '';
    }
  }
  running.value = false;
  current.value = '';
}

function stop() {
  if (current.value) queue.value = [current.value, ...queue.value];
  running.value = false;
  loading.value = false;
  current.value = '';
  clearEditor();
}

function skip() {
  if (!draft.value || saving.value) return;
  push({ source: draft.value.sourceTitle, title: '', status: 'skipped', note: '', revid: null, sitelink: null });
  void next();
}

async function doPreview() {
  if (!draft.value || !wiki.value || previewing.value) return;
  previewing.value = true;
  try {
    preview.value = (await post<{ html: string }>('/api/preview', { wiki: wiki.value.dbname, title: fullTitle.value, text: text.value })).html;
  } catch (e) {
    error.value = errText(e);
  } finally {
    previewing.value = false;
  }
}

async function save() {
  const d = draft.value;
  if (!d || !wiki.value || !src.value || !canSave.value) return;
  saving.value = true;
  error.value = '';
  try {
    const r = await post<ImportSaved>('/api/import/save', {
      source: src.value.dbname, wiki: wiki.value.dbname, title: fullTitle.value, text: text.value,
      qid: d.qid, sourceTitle: d.sourceTitle, sourceRevid: d.sourceRevid, overwrite: needsOverwrite.value && overwrite.value,
    });
    const note = r.sitelink === 'set' ? t('Linked on Wikidata') : r.sitelink === 'failed' ? t('Wikidata was not updated: {why}', { why: r.sitelinkError || '' }) : t('No Wikidata item to link');
    push({ source: d.sourceTitle, title: r.title || fullTitle.value, status: 'saved', note, revid: r.revid, sitelink: r.sitelink });
    toaster.success(t('Saved: {title}', { title: r.title || fullTitle.value }), { href: diffUrl(wiki.value!, r.revid), link: 'diff' });
    saving.value = false;
    void next();
  } catch (e) {
    saving.value = false;
    if (e instanceof ApiError && e.code === 'articleexists') {
      conflict.value = true;
      error.value = t('A page with this title already exists. Tick "Overwrite" to replace it.');
    } else {
      error.value = errText(e);
    }
    toaster.error(error.value);
  }
}

function downloadLog(format: 'txt' | 'csv') {
  const rows = shownLog.value;
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  if (format === 'csv') {
    downloadText(`importer-${stamp}.csv`, csv([['time', 'status', 'source', 'title', 'revid', 'note'], ...rows.map((e) => [e.at, e.status, e.source, e.title, e.revid, e.note])]), 'text/csv');
  } else {
    downloadText(`importer-${stamp}.txt`, rows.map((e) => `${e.at}\t${t(STATUS_LABEL[e.status])}\t${e.source}${e.title ? ` → ${e.title}` : ''}${e.revid ? `\t${diffUrl(e.wiki, e.revid)}` : ''}${e.note ? `\t${e.note}` : ''}`).join('\n'));
  }
}
async function copyFailed() {
  try { await navigator.clipboard.writeText(log.value.filter((e) => e.status === 'error').map((e) => e.source).join('\n')); } catch {}
}
</script>

<template>
  <div class="wi-tool">
    <ZToolHead icon="download" wm="green" :description="t('Copies pages from the source wiki to the target wiki and changes their links to local pages.')" />
    <ZSteps :step="step" :labels="['Pages', 'Options', 'Edit', 'Saved']" />
    <div class="wi-importer">
      <div class="wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-list-numbers me-2"></i>{{ t('Queue') }}</h3><span class="badge bg-blue-lt ms-auto">{{ t('{n} in queue', { n: queue.length }) }}</span></div>
          <div class="card-body">
            <ZField :label="t('Pages to import')" :help="t('One source-wiki title per line')">
              <textarea v-model="addText" class="form-control" rows="3" spellcheck="false"></textarea>
            </ZField>
            <ZListTools v-model="addText" />
            <div class="wi-actions wi-tight">
              <button type="button" class="btn" :disabled="!addText.trim()" @click="addTyped"><i class="ti ti-plus me-1"></i>{{ t('Add to queue') }}</button>
              <button v-if="queue.length" type="button" class="btn btn-ghost-danger" @click="queue = []"><i class="ti ti-trash me-1"></i>{{ t('Clear queue') }}</button>
            </div>
            <label class="form-check form-switch wi-flush-top">
              <input v-model="s.fromWanted" class="form-check-input" type="checkbox" />
              <span class="form-check-label">{{ t("From the target wiki's wanted pages") }}<small class="form-hint d-block">{{ t('Lists pages the target wiki links to but does not have, as source-wiki titles.') }}</small></span>
            </label>
            <PageListPicker :wiki="pickerWiki" :map-to="s.fromWanted ? sourceWiki?.dbname : undefined" :default-kind="s.fromWanted ? 'wanted' : undefined" @add="addTitles" @replace="replaceTitles" />

            <ol v-if="current || queue.length" class="wi-queue list-group">
              <li v-if="current" class="is-current">
                <i class="ti ti-arrow-right"></i>
                <span class="wi-queue-title">{{ current }}</span>
                <span class="wi-hint">{{ loading ? t('Preparing…') : t('In the editor') }}</span>
              </li>
              <li v-for="(q, i) in queue" :key="q">
                <i class="ti ti-clock"></i>
                <span class="wi-queue-title">{{ q }}</span>
                <button type="button" class="btn btn-sm btn-icon btn-ghost-secondary" :disabled="i === 0" :aria-label="t('Move up')" :title="t('Move up')" @click="moveUp(i)"><i class="ti ti-arrow-up"></i></button>
                <button type="button" class="btn btn-sm btn-icon btn-ghost-danger" :aria-label="t('Remove')" :title="t('Remove')" @click="removeAt(i)"><i class="ti ti-trash"></i></button>
              </li>
            </ol>
            <ZEmpty v-else icon="list-numbers" wm="green" :text="t('The queue is empty. Add titles above or get them automatically.')" />

            <ZField :label="t('Translation')" :disabled="running" class="mt-3">
              <div class="wi-inline-radios">
                <label v-for="en in ENGINES" :key="en.value" class="form-check form-check-inline"><input v-model="s.engine" class="form-check-input" type="radio" name="wi-engine" :value="en.value" /><span class="form-check-label">{{ t(en.label) }}</span></label>
              </div>
              <label class="form-check"><input v-model="s.translateTitle" class="form-check-input" type="checkbox" :disabled="running || s.engine === 'none'" /><span class="form-check-label">{{ t('Translate the title too') }}</span></label>
            </ZField>
            <ToolSettings :ctl="ctl" />

            <div class="wi-actions wi-sticky-m">
              <button v-if="!running" type="button" class="btn btn-primary" :disabled="!canStart" @click="start"><i class="ti ti-player-play me-1"></i>{{ t('Start') }}</button>
              <button v-else type="button" class="btn btn-danger" @click="stop"><i class="ti ti-player-stop me-1"></i>{{ t('Stop') }}<kbd class="wi-kbd ms-2">Esc</kbd></button>
            </div>
            <p v-if="!targetWiki || !sourceWiki" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a target wiki and a source wiki to start.') }}</span></p>
          </div>
        </div>

        <ZRunStats v-if="running || doneInBatch" :done="doneInBatch" :total="batchTotal" :saved="counts.saved" :skipped="counts.skipped" :errors="counts.error" :running="running" :current="current" :started-at="startedAt" />
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-history me-2"></i>{{ t('History') }}</h3></div>
          <div class="card-body">
            <ZEmpty v-if="!log.length" icon="history" :text="t('Imported, skipped and failed pages are listed here.')" />
            <template v-else>
              <LogToolbar v-model:filter="logFilter" v-model:search="logSearch" :statuses="logStatuses" :failed="counts.error" @download="downloadLog" @copy-failed="copyFailed" />
              <p v-if="!shownLog.length" class="wi-hint">{{ t('Nothing matches.') }}</p>
              <ul class="wi-log">
                <li v-for="e in shownLog" :key="e.id" :class="'is-' + e.status">
                  <div class="wi-log-main">
                    <span class="badge" :class="e.status === 'saved' ? 'bg-green-lt' : e.status === 'error' ? 'bg-red-lt' : 'bg-blue-lt'">{{ t(STATUS_LABEL[e.status]) }}</span>
                    <a :href="pageUrl(e.src, e.source)" target="_blank" rel="noopener">{{ e.source }}</a>
                    <template v-if="e.title">
                      <span class="wi-hint">→</span>
                      <a :href="pageUrl(e.wiki, e.title)" target="_blank" rel="noopener">{{ e.title }}</a>
                    </template>
                    <a v-if="e.revid" :href="diffUrl(e.wiki, e.revid)" target="_blank" rel="noopener">({{ t('diff') }})</a>
                  </div>
                  <p v-if="e.note" class="wi-hint" :class="{ 'wi-bad': e.status === 'error' || e.sitelink === 'failed' }">{{ e.note }}</p>
                </li>
              </ul>
            </template>
          </div>
        </div>
      </div>

      <div class="wi-col">
        <section class="card wi-review wi-editor">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-pencil me-2"></i>{{ t('Editor') }}</h3></div>
          <div class="card-body">
            <template v-if="loading">
              <p class="wi-hint">{{ t('Preparing {title}…', { title: current }) }}</p>
              <div class="progress progress-sm wi-progress" :aria-label="t('Loading…')"><div class="progress-bar progress-bar-indeterminate"></div></div>
            </template>
            <ZEmpty v-else-if="!draft" icon="file-import" wm="green" :title="t('Nothing to edit yet')" :text="t('Start the queue to edit pages here before saving.')" />
            <template v-else>
              <p class="wi-hint wi-editor-meta">
                {{ t('From') }}: <a :href="pageUrl(src!, draft.sourceTitle)" target="_blank" rel="noopener">{{ draft.sourceTitle }}</a>
                · {{ t('{n} changes', { n: draft.analysis.changes.length }) }}
                <template v-if="draft.analysis.missing.length"> · {{ t('{n} missing', { n: draft.analysis.missing.length }) }}</template>
              </p>
              <div v-if="needsOverwrite" class="alert alert-warning">
                <p class="wi-flush">{{ draft.existing ? t('This page already exists here as {title}. Saving will overwrite it.', { title: draft.existing }) : t('A page with this title already exists. Saving will overwrite it.') }}</p>
                <label class="form-check m-0"><input v-model="overwrite" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Overwrite') }}</span></label>
              </div>
              <div class="wi-title-row">
                <ZField class="wi-ns" :label="t('Namespace')">
                  <input class="form-control" :value="draft.nsName || t('(Main)')" readonly />
                </ZField>
                <ZField class="wi-grow" :label="t('Title')">
                  <input v-model="title" class="form-control" spellcheck="false" @input="conflict = false" />
                </ZField>
              </div>
              <ZField :label="t('Wikitext')" :help="t('{n} characters', { n: text.length })">
                <textarea v-model="text" class="form-control wi-wikitext" rows="18" spellcheck="false"></textarea>
              </ZField>
              <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
              <LoginCard v-if="!boot.user" :what="t('Log in to import pages.')" />
              <div v-if="preview !== null" class="wi-preview" v-html="preview"></div>
            </template>
          </div>
          <div v-if="draft && !loading" class="card-footer wi-review-bar">
            <button v-if="boot.user" type="button" class="btn btn-primary" :disabled="!canSave" :title="keyHint(t('Save & next'), 'S')" @click="save"><i class="ti ti-check me-1"></i>{{ saving ? t('Saving…') : t('Save & next') }}<kbd class="wi-kbd">S</kbd></button>
            <button type="button" class="btn" :disabled="saving" :title="keyHint(t('Skip'), 'K')" @click="skip"><i class="ti ti-x me-1"></i>{{ t('Skip') }}<kbd class="wi-kbd">K</kbd></button>
            <button type="button" class="btn btn-ghost-secondary" :disabled="previewing" :title="keyHint(t('Preview'), 'P')" @click="doPreview"><i class="ti ti-eye me-1"></i>{{ previewing ? t('Loading…') : t('Preview') }}<kbd class="wi-kbd">P</kbd></button>
            <a class="btn btn-ghost-secondary" :href="pageUrl(src!, draft.sourceTitle)" target="_blank" rel="noopener"><i class="ti ti-external-link me-1"></i>{{ t('Open source page') }}</a>
          </div>
        </section>
      </div>
    </div>
    <ZToast />
  </div>
</template>
