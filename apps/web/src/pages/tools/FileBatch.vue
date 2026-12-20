<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { boot, get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { csv, downloadText } from '@/lib/settings';
import { diffUrl, pageUrl, target, targetWiki } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import LoginCard from '@/components/LoginCard.vue';
import PageListPicker from '@/components/PageListPicker.vue';
import ZField from '@/components/z/ZField.vue';
import BatchBar from '@/components/cat/BatchBar.vue';
import { sleep, useBatch } from '@/components/cat/shared';
import ActionEditor from '@/components/filebatch/ActionEditor.vue';
import FileGrid from '@/components/filebatch/FileGrid.vue';
import { newAction, payload, regexError, type ActionDraft, type FileInfo, type FileItem, type FilePlan, type PlanRow } from '@/components/filebatch/types';

interface Settings { delay: number; note: string; summary: string; onlyChanged: boolean }

const KEY = 'wi-settings:filebatch';
const MAX_FILES = 2000;
const defaults: Settings = { delay: 5, note: '', summary: '', onlyChanged: true };
const s = reactive<Settings>({ ...defaults, ...readStore<Partial<Settings>>(KEY, {}) });
watch(s, (v) => writeStore(KEY, v), { deep: true });

const nsList = ref<{ id: number; name: string }[]>([]);
const files = ref<FileItem[]>([]);
const paste = ref('');
const loading = reactive({ on: false, done: 0, total: 0 });
const error = ref('');
const notice = ref('');
const actions = ref<ActionDraft[]>([newAction('addcat')]);
const plans = ref<PlanRow[]>([]);
const planning = reactive({ on: false, done: 0, total: 0 });
const log = ref<{ id: number; ok: boolean; title: string; text: string; revid: number | null }[]>([]);
const batch = useBatch();
let logId = 1;

const catPrefix = computed(() => nsList.value.find((n) => n.id === 14)?.name || 'Category');
const fileNs = computed(() => nsList.value.find((n) => n.id === 6)?.name || 'File');
const otherPrefixes = computed(() => new Set(nsList.value.filter((n) => n.id !== 6 && n.id !== 0).map((n) => n.name.toLowerCase())));
const chosen = computed(() => files.value.filter((f) => f.on));
const actionPayload = computed(() => actions.value.map(payload).filter((x): x is Record<string, unknown> => !!x));
const actionErrors = computed(() => actions.value.some((a) => !!regexError(a)));
const canPlan = computed(() => !!targetWiki.value && chosen.value.length > 0 && actionPayload.value.length > 0 && !actionErrors.value && !planning.on && !batch.state.running);
const changed = computed(() => plans.value.filter((p) => p.changed && !p.error));
const toSave = computed(() => changed.value.filter((p) => p.include && p.status !== 'saved' && p.status !== 'unchanged'));
const shownPlans = computed(() => (s.onlyChanged ? plans.value.filter((p) => p.changed || p.error) : plans.value));
const planStats = computed(() => ({
  total: plans.value.length,
  changed: changed.value.length,
  same: plans.value.filter((p) => !p.changed && !p.error).length,
  errors: plans.value.filter((p) => !!p.error).length,
}));

watch(target, async (w) => {
  nsList.value = [];
  files.value = [];
  plans.value = [];
  if (!w) return;
  try {
    nsList.value = (await get<{ namespaces: { id: number; name: string }[] }>(`/api/namespaces?wiki=${encodeURIComponent(w)}`)).namespaces;
  } catch {}
}, { immediate: true });

function isFileTitle(title: string): boolean {
  const i = title.indexOf(':');
  if (i <= 0) return true;
  const head = title.slice(0, i).trim().toLowerCase();
  return !otherPrefixes.value.has(head) || head === fileNs.value.toLowerCase();
}

async function addTitles(list: string[], replace = false) {
  const wiki = targetWiki.value;
  if (!wiki) return;
  const wanted = [...new Set(list.map((x) => x.replace(/_/g, ' ').trim()).filter(Boolean).filter(isFileTitle))];
  const have = new Set(replace ? [] : files.value.map((f) => f.title));
  const fresh = wanted.filter((x) => !have.has(x)).slice(0, Math.max(0, MAX_FILES - (replace ? 0 : files.value.length)));
  error.value = '';
  notice.value = wanted.length < list.length ? t('{n} titles outside the file namespace were left out.', { n: list.length - wanted.length }) : '';
  if (replace) { files.value = []; plans.value = []; }
  if (!fresh.length) return;
  Object.assign(loading, { on: true, done: 0, total: fresh.length });
  try {
    for (let i = 0; i < fresh.length; i += 200) {
      const part = fresh.slice(i, i + 200);
      const r = await post<{ files: FileInfo[] }>('/api/filebatch/info', { wiki: wiki.dbname, titles: part });
      const seen = new Set(files.value.map((f) => f.title));
      files.value.push(...r.files.filter((f) => !seen.has(f.title)).map((f) => ({ ...f, on: true })));
      loading.done += part.length;
    }
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.on = false;
  }
}

function addPasted() {
  const list = paste.value.split('\n').map((x) => x.trim()).filter(Boolean);
  paste.value = '';
  void addTitles(list);
}

function dropFiles(titles: string[]) {
  const gone = new Set(titles);
  files.value = files.value.filter((f) => !gone.has(f.title));
  plans.value = plans.value.filter((p) => !gone.has(p.title));
}

async function plan() {
  const wiki = targetWiki.value;
  if (!wiki || !canPlan.value) return;
  const titles = chosen.value.map((f) => f.title);
  const acts = actionPayload.value;
  plans.value = [];
  error.value = '';
  Object.assign(planning, { on: true, done: 0, total: titles.length });
  try {
    const subcats: Record<string, string[]> = {};
    for (const a of actions.value) {
      if (a.type !== 'degrandparent' || !a.category.trim()) continue;
      const r = await post<{ category: string; subcats: string[] }>('/api/filebatch/subcats', { wiki: wiki.dbname, category: a.category.trim(), depth: a.depth });
      subcats[r.category] = r.subcats;
      if (!r.subcats.length) notice.value = t('{cat} has no subcategories, so de-grandparenting changes nothing.', { cat: `${catPrefix.value}:${r.category}` });
    }
    for (let i = 0; i < titles.length; i += 50) {
      const part = titles.slice(i, i + 50);
      const r = await post<{ plans: FilePlan[] }>('/api/filebatch/plan', { wiki: wiki.dbname, titles: part, actions: acts, subcats });
      plans.value.push(...r.plans.map((p): PlanRow => ({ ...p, include: p.changed && !p.error, status: '', message: '', revidSaved: null, diff: null, diffOpen: false })));
      planning.done += part.length;
    }
  } catch (e) {
    error.value = errText(e);
  } finally {
    planning.on = false;
  }
}

async function toggleDiff(row: PlanRow) {
  const wiki = targetWiki.value;
  if (!wiki) return;
  row.diffOpen = !row.diffOpen;
  if (!row.diffOpen || row.diff !== null) return;
  try {
    row.diff = (await post<{ html: string }>('/api/diff', { wiki: wiki.dbname, title: row.title, text: row.text })).html;
  } catch (e) {
    row.diff = '';
    row.message = errText(e);
  }
}

function setInclude(v: boolean) {
  for (const p of changed.value) if (p.status !== 'saved') p.include = v;
}

const short = (title: string) => title.slice(title.indexOf(':') + 1);

async function save() {
  const wiki = targetWiki.value;
  if (!wiki || !boot.user || batch.state.running || !toSave.value.length) return;
  const todo = [...toSave.value];
  batch.begin(todo.length);
  for (const [i, row] of todo.entries()) {
    if (!(await batch.gate())) break;
    batch.step(row.title);
    try {
      const r = await post<{ revid: number | null; nochange: boolean; title: string }>('/api/filebatch/save', {
        wiki: wiki.dbname, title: row.title, text: row.text, baseRevid: row.revid, detail: row.notes.join(', ').slice(0, 300), note: s.note, summary: s.summary || undefined, changes: row.notes.length,
      });
      row.status = r.nochange ? 'unchanged' : 'saved';
      row.revidSaved = r.revid;
      batch.count(r.nochange ? 'unchanged' : 'saved');
      log.value.unshift({ id: logId++, ok: true, title: r.title, text: r.nochange ? t('No change needed') : row.notes.join(', '), revid: r.revid });
    } catch (e) {
      row.status = 'error';
      row.message = errText(e);
      batch.count('error');
      log.value.unshift({ id: logId++, ok: false, title: row.title, text: row.message, revid: null });
    }
    batch.advance();
    if (i < todo.length - 1 && !batch.state.stopping) await sleep(Math.max(0, s.delay) * 1000);
  }
  batch.end();
}

function exportPlan() {
  const rows = [['title', 'changed', 'changes', 'error', 'status'], ...plans.value.map((p) => [p.title, p.changed ? 'yes' : 'no', p.notes.join('; '), p.error || '', p.status])];
  downloadText('filebatch-plan.csv', csv(rows), 'text/csv');
}
</script>

<template>
  <div class="wi-tool wi-filebatch">
    <p v-if="!targetWiki" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a target wiki to start.') }}</span></p>
    <div class="wi-split">
      <div class="wi-main">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-photo me-2"></i>{{ t('Files') }}</h3></div>
          <div class="card-body">
            <p class="wi-lead">{{ t('Get files from a category, a user\'s uploads (contributions in the File namespace), a search with filetype:, or paste names.') }}</p>
            <PageListPicker :wiki="target" default-kind="category" @add="addTitles" @replace="(l) => addTitles(l, true)" />
            <ZField :label="t('Or paste file names')" :help="t('One per line, with or without the {prefix}: prefix', { prefix: fileNs })">
              <textarea v-model="paste" class="form-control" rows="3" spellcheck="false"></textarea>
            </ZField>
            <div class="wi-actions">
              <button type="button" class="btn" :disabled="!paste.trim() || !targetWiki || loading.on" @click="addPasted"><i class="ti ti-plus me-1"></i>{{ t('Add to the list') }}</button>
              <button type="button" class="btn btn-ghost-danger" :disabled="!files.length || batch.state.running" @click="files = []; plans = []"><i class="ti ti-trash me-1"></i>{{ t('Clear') }}</button>
            </div>
            <div v-if="loading.on" class="progress progress-sm wi-progress" :aria-label="t('Loading…')"><div class="progress-bar" :style="{ width: (loading.total ? (loading.done / loading.total) * 100 : 0) + '%' }"></div></div>
            <p v-if="notice" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ notice }}</span></p>
            <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-adjustments me-2"></i>{{ t('Changes') }}</h3></div>
          <div class="card-body">
            <ActionEditor v-model="actions" :prefix="catPrefix" :disabled="planning.on || batch.state.running" />
            <details class="wi-more">
              <summary>{{ t('Saving options') }}</summary>
              <div class="wi-two">
                <ZField :label="t('Seconds between edits')"><input v-model.number="s.delay" class="form-control" type="number" min="0" max="120" /></ZField>
                <ZField :label="t('Note added to the summary')"><input v-model="s.note" class="form-control" maxlength="200" /></ZField>
              </div>
              <ZField :label="t('Own edit summary')" :help="t('Leave empty to describe the changes automatically.')"><input v-model="s.summary" class="form-control" maxlength="500" /></ZField>
            </details>
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="!canPlan" @click="plan"><i class="ti ti-eye me-1"></i>{{ t('Review changes for {n} files', { n: chosen.length }) }}</button>
            </div>
            <div v-if="planning.on" class="progress progress-sm wi-progress" :aria-label="t('Loading…')"><div class="progress-bar" :style="{ width: (planning.total ? (planning.done / planning.total) * 100 : 0) + '%' }"></div></div>
          </div>
        </div>
      </div>

      <div class="wi-side">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-layout-grid me-2"></i>{{ t('Selection') }}</h3></div>
          <div class="card-body">
            <p v-if="!files.length" class="wi-hint">{{ t('No files yet.') }}</p>
            <FileGrid v-else :items="files" :disabled="planning.on || batch.state.running" @remove="dropFiles" />
          </div>
        </div>

        <div v-if="plans.length" class="card">
          <div class="card-header d-flex flex-wrap align-items-center gap-2">
            <h3 class="card-title m-0 wi-grow"><i class="ti ti-list-check me-2"></i>{{ t('Review') }}</h3>
            <button type="button" class="btn btn-sm" @click="exportPlan"><i class="ti ti-download me-1"></i>CSV</button>
          </div>
          <div class="card-body">
            <div class="wi-actions wi-flush-top">
              <span class="badge bg-green-lt">{{ t('{n} to change', { n: planStats.changed }) }}</span>
              <span class="badge">{{ t('{n} already fine', { n: planStats.same }) }}</span>
              <span v-if="planStats.errors" class="badge bg-red-lt">{{ t('{n} with problems', { n: planStats.errors }) }}</span>
            </div>
            <div class="wi-actions">
              <label class="form-check form-check-inline"><input v-model="s.onlyChanged" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Only files that change') }}</span></label>
              <button type="button" class="btn btn-sm" :disabled="batch.state.running" @click="setInclude(true)">{{ t('Include all') }}</button>
              <button type="button" class="btn btn-sm" :disabled="batch.state.running" @click="setInclude(false)">{{ t('Include none') }}</button>
            </div>
            <div class="wi-fb-table">
              <table class="table card-table wi-fb-plan">
                <thead><tr><th class="wi-fb-c">{{ t('Save') }}</th><th>{{ t('File') }}</th><th>{{ t('Planned changes') }}</th><th></th></tr></thead>
                <tbody>
                  <template v-for="p in shownPlans" :key="p.title">
                    <tr :class="{ 'is-muted': !p.changed }">
                      <td class="wi-fb-c"><input v-if="p.changed && !p.error" v-model="p.include" class="form-check-input" type="checkbox" :disabled="batch.state.running || p.status === 'saved'" :aria-label="t('Save')" /></td>
                      <td class="wi-fb-title">
                        <a v-if="targetWiki" :href="pageUrl(targetWiki, p.title)" target="_blank" rel="noopener">{{ short(p.title) }}</a>
                        <div v-if="p.status === 'saved'" class="wi-hint"><i class="ti ti-circle-check text-green"></i> <a v-if="targetWiki && p.revidSaved" :href="diffUrl(targetWiki, p.revidSaved)" target="_blank" rel="noopener">{{ t('Saved') }}</a><template v-else>{{ t('Saved') }}</template></div>
                        <div v-else-if="p.status === 'unchanged'" class="wi-hint">{{ t('No change needed') }}</div>
                        <div v-else-if="p.status === 'error' || p.message" class="wi-hint text-red">{{ p.message }}</div>
                      </td>
                      <td>
                        <span v-if="p.error === 'missing'" class="wi-hint">{{ t('No description page on this wiki') }}</span>
                        <span v-else-if="p.error" class="wi-hint text-red">{{ p.error }}</span>
                        <span v-else-if="!p.changed" class="wi-hint">{{ t('Nothing to change') }}</span>
                        <ul v-else class="wi-fb-notes"><li v-for="(n, i) in p.notes" :key="i">{{ n }}</li></ul>
                      </td>
                      <td><button v-if="p.changed" type="button" class="btn btn-sm btn-ghost-secondary" :aria-expanded="p.diffOpen" @click="toggleDiff(p)"><i class="ti ti-arrows-diff me-1"></i>{{ t('Diff') }}</button></td>
                    </tr>
                    <tr v-if="p.diffOpen" class="wi-fb-diffrow">
                      <td colspan="4">
                        <p v-if="p.diff === null" class="wi-hint">{{ t('Loading…') }}</p>
                        <DiffTable v-else-if="p.diff" :html="p.diff" inline />
                        <p v-else class="wi-hint">{{ t('No difference') }}</p>
                      </td>
                    </tr>
                  </template>
                </tbody>
              </table>
            </div>
            <LoginCard v-if="!boot.user" :what="t('Log in to save changes.')" />
            <div v-else class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="!toSave.length || batch.state.running" @click="save"><i class="ti ti-device-floppy me-1"></i>{{ t('Save {n} files', { n: toSave.length }) }}</button>
              <span class="wi-hint">{{ t('{s} s between edits', { s: s.delay }) }}</span>
            </div>
            <BatchBar :batch="batch" />
          </div>
        </div>

        <div v-if="log.length" class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-history me-2"></i>{{ t('Log') }}</h3></div>
          <ul class="list-group list-group-flush">
            <li v-for="l in log" :key="l.id" class="list-group-item wi-fb-log">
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
.wi-fb-table { overflow-x: auto; max-height: 640px; overflow-y: auto; }
.wi-fb-plan { font-size: .875rem; }
.wi-fb-plan td { vertical-align: top; overflow-wrap: anywhere; }
.wi-fb-c { width: 2.5rem; }
.wi-fb-title { min-width: 8rem; }
.wi-fb-notes { margin: 0; padding-inline-start: 1rem; }
.wi-fb-plan tr.is-muted td { color: var(--z-fg-muted); }
.wi-fb-diffrow td { padding-top: 0; }
.wi-fb-log { display: flex; align-items: flex-start; gap: .5rem; font-size: .875rem; overflow-wrap: anywhere; }
</style>
