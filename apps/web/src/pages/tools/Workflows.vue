<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { boot, get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { diffUrl, pageUrl, source, target, targetWiki } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import LoginCard from '@/components/LoginCard.vue';
import PageListPicker from '@/components/PageListPicker.vue';
import ZEmpty from '@/components/z/ZEmpty.vue';
import ZField from '@/components/z/ZField.vue';
import ZFold from '@/components/z/ZFold.vue';
import { toast } from '@/components/z/toast';
import RunBar from '@/components/batchmove/RunBar.vue';
import { useRunner } from '@/components/batchmove/runner';
import StepEditor from '@/components/recipes/StepEditor.vue';
import { DEFAULT_OPTIONS, TOOLS, type StepTool } from '@/components/recipes/shared';
import { download, takeHandoff } from '@/components/devdata/handoff';
import StepCard from '@/components/workflows/StepCard.vue';
import { asToolStep, blank, newStep, SOURCES, STEP_TYPES, type Plan, type Saved, type WfStep, type Workflow } from '@/components/workflows/shared';

interface Item { title: string; on: boolean; open: boolean; state: 'waiting' | 'checking' | 'ready' | 'unchanged' | 'error' | 'saving' | 'saved'; plan: Plan | null; error: string; result: string; revid: number | null }

const DRAFT = 'wi-workflows:draft';
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const wf = reactive<Workflow>({ ...blank(), ...readStore<Partial<Workflow>>(DRAFT, {}) });
watch(wf, (v) => writeStore(DRAFT, v), { deep: true });
const currentId = ref<number | null>(readStore<number | null>('wi-workflows:id', null));
watch(currentId, (v) => writeStore('wi-workflows:id', v));
const saved = ref<Saved[]>([]);
const addType = ref<WfStep['type']>('tool');
const addTool = ref<StepTool>('kitcat');
const delay = ref(readStore<number>('wi-workflows:delay', 5));
watch(delay, (v) => writeStore('wi-workflows:delay', v));
const items = ref<Item[]>([]);
const error = ref('');
const notice = ref('');
const busy = ref(false);
const checking = reactive({ on: false, stop: false, done: 0, total: 0 });
const { run, progress, pause, resume, stop, each } = useRunner();
const route = useRoute();

if (route.query.list === 'handoff') {
  const h = takeHandoff();
  if (h) { wf.source.kind = 'list'; wf.source.value = h.titles.join('\n'); }
}

const srcMeta = computed(() => SOURCES.find((x) => x.value === wf.source.kind) || SOURCES[0]);
const ready = computed(() => items.value.filter((i) => i.on && i.state === 'ready'));
const wikiUrl = (title: string) => (targetWiki.value ? pageUrl(targetWiki.value, title) : '#');
const diffLink = (revid: number) => (targetWiki.value ? diffUrl(targetWiki.value, revid) : '#');
const needsSource = computed(() => wf.steps.some((s) => s.type === 'tool' && TOOLS.find((x) => x.id === s.tool)?.source));
const valid = computed(() => !!wf.name.trim() && wf.steps.length > 0);

watch(() => [JSON.stringify(wf.steps), wf.summary, wf.minor], () => { for (const i of items.value) if (i.state !== 'saved') { i.state = 'waiting'; i.plan = null; } });
watch(target, () => { items.value = []; });

async function loadSaved() {
  if (!boot.user) return;
  try {
    saved.value = (await get<{ workflows: Saved[] }>('/api/workflows')).workflows;
  } catch (e) {
    error.value = errText(e);
  }
}
watch(() => boot.user, () => void loadSaved(), { immediate: true });

function open(s: Saved) {
  if (!s.workflow) return;
  Object.assign(wf, blank(), clone(s.workflow));
  currentId.value = s.id;
  items.value = [];
}

function fresh() {
  Object.assign(wf, blank());
  currentId.value = null;
  items.value = [];
}

async function save() {
  error.value = '';
  try {
    const r = await post<{ id: number }>('/api/workflows/save', { id: currentId.value || undefined, wiki: target.value, workflow: wf });
    currentId.value = r.id;
    toast('success', t('Saved {title}.', { title: wf.name }));
    await loadSaved();
  } catch (e) {
    error.value = errText(e);
  }
}

async function remove() {
  if (!currentId.value || !window.confirm(t('Delete the workflow {name}?', { name: wf.name }))) return;
  try {
    await post(`/api/workflows/${currentId.value}/delete`, {});
    currentId.value = null;
    await loadSaved();
  } catch (e) {
    error.value = errText(e);
  }
}

function addStep() {
  wf.steps.push(newStep(addType.value, addTool.value, DEFAULT_OPTIONS[addTool.value]()));
}

function moveStep(i: number, d: number) {
  const j = i + d;
  if (j < 0 || j >= wf.steps.length) return;
  const s = wf.steps;
  [s[i], s[j]] = [s[j], s[i]];
}

function exportJson() { download(`${wf.name || 'workflow'}.json`, JSON.stringify(wf, null, 2), 'application/json'); }

async function importJson(ev: Event) {
  const f = (ev.target as HTMLInputElement).files?.[0];
  if (!f) return;
  try {
    const v = JSON.parse(await f.text()) as Workflow;
    if (!Array.isArray(v.steps)) throw new Error(t('This is not a workflow.'));
    Object.assign(wf, blank(), v);
    currentId.value = null;
  } catch (e) {
    error.value = errText(e);
  }
  (ev.target as HTMLInputElement).value = '';
}

function addTitles(list: string[], replace: boolean) {
  wf.source.kind = 'list';
  const have = replace ? [] : wf.source.value.split('\n').map((x) => x.trim()).filter(Boolean);
  wf.source.value = [...new Set([...have, ...list])].join('\n');
}

async function getPages() {
  error.value = '';
  notice.value = '';
  busy.value = true;
  try {
    const r = await post<{ titles: string[]; truncated: boolean; missing: number }>('/api/workflows/list', { wiki: target.value, source: wf.source });
    items.value = r.titles.map((title) => ({ title, on: true, open: false, state: 'waiting', plan: null, error: '', result: '', revid: null }));
    notice.value = t('{n} pages.', { n: r.titles.length }) + (r.truncated ? ` ${t('The list was cut short.')}` : '') + (r.missing ? ` ${t('{n} items have no page on {wiki}.', { n: r.missing, wiki: target.value })}` : '');
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

async function checkOne(i: Item) {
  i.state = 'checking';
  i.error = '';
  try {
    const p = await post<Plan>('/api/workflows/plan', { wiki: target.value, source: needsSource.value ? source.value : undefined, title: i.title, workflow: wf });
    i.plan = p;
    const failed = p.steps.find((s) => s.error);
    i.state = failed ? 'error' : p.changed || p.move || p.wikidata.length ? 'ready' : 'unchanged';
    if (failed) i.error = t('Step {n}: {error}', { n: failed.index + 1, error: failed.error || '' });
  } catch (e) {
    i.state = 'error';
    i.error = errText(e);
  }
}

async function checkAll() {
  if (!valid.value) return;
  const list = items.value.filter((i) => i.on && (i.state === 'waiting' || i.state === 'error'));
  Object.assign(checking, { on: true, stop: false, done: 0, total: list.length });
  for (const i of list) {
    if (checking.stop) break;
    await checkOne(i);
    checking.done++;
  }
  checking.on = false;
}

async function runOne(i: Item): Promise<boolean> {
  if (!i.plan) return false;
  i.state = 'saving';
  try {
    const r = await post<{ revid: number | null; moved: string | null; wikidata: number; errors: string[]; nochange: boolean }>('/api/workflows/run', { wiki: target.value, source: needsSource.value ? source.value : undefined, title: i.title, workflow: wf, baseRevid: i.plan.revid });
    i.state = r.errors.length ? 'error' : 'saved';
    i.revid = r.revid;
    i.error = r.errors.join('; ');
    i.result = [r.revid ? t('Saved') : '', r.moved ? t('Moved to {title}', { title: r.moved }) : '', r.wikidata ? t('{n} Wikidata changes', { n: r.wikidata }) : ''].filter(Boolean).join(' · ') || t('No change');
    return !r.nochange;
  } catch (e) {
    i.state = 'error';
    i.error = errText(e);
    return false;
  }
}

async function runAll() {
  const queue = [...ready.value];
  if (!queue.length || !window.confirm(t('Run the workflow on {n} pages on {wiki}?', { n: queue.length, wiki: target.value }))) return;
  await each(queue, () => delay.value, (i) => i.title, runOne);
}

const STATE: Record<Item['state'], [string, string, string]> = {
  waiting: ['bg-secondary-lt', 'clock', 'Not checked'],
  checking: ['bg-blue-lt', 'loader-2', 'Checking…'],
  ready: ['bg-yellow-lt', 'pencil', 'Will change'],
  unchanged: ['bg-secondary-lt', 'equal', 'No change'],
  error: ['bg-red-lt', 'alert-circle', 'Error'],
  saving: ['bg-blue-lt', 'loader-2', 'Saving…'],
  saved: ['bg-green-lt', 'check', 'Done'],
};
</script>

<template>
  <div class="wi-tool wi-workflows" data-wm="blue">
    <div class="row g-3">
      <div class="col-12 col-xl-5 wi-col">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title"><i class="ti ti-route me-1"></i>{{ t('Workflow') }}</h3>
            <div class="card-actions">
              <button type="button" class="btn btn-sm btn-ghost-secondary" @click="fresh"><i class="ti ti-plus me-1"></i>{{ t('New') }}</button>
            </div>
          </div>
          <div class="card-body">
            <div v-if="saved.length" class="wi-wf-saved">
              <button v-for="s in saved" :key="s.id" type="button" class="btn btn-sm" :class="{ 'btn-primary': s.id === currentId }" @click="open(s)">{{ s.name }}</button>
            </div>
            <ZField :label="t('Name')"><input v-model="wf.name" class="form-control" maxlength="120" /></ZField>
            <h4 class="wi-wf-h"><i class="ti ti-list me-1"></i>{{ t('1. Pages') }}</h4>
            <div class="wi-two">
              <ZField :label="t('Source')">
                <select v-model="wf.source.kind" class="form-select"><option v-for="x in SOURCES" :key="x.value" :value="x.value">{{ t(x.label) }}</option></select>
              </ZField>
              <ZField :label="t('At most')"><input v-model.number="wf.source.limit" class="form-control" type="number" min="1" max="5000" /></ZField>
            </div>
            <ZField :label="t(srcMeta.field)" :help="wf.source.kind === 'sparql' ? t('Items in the first column with items become their pages on this wiki.') : undefined">
              <textarea v-if="wf.source.kind === 'list' || wf.source.kind === 'sparql'" v-model="wf.source.value" class="form-control wi-mono" rows="5"></textarea>
              <input v-else v-model="wf.source.value" class="form-control" />
            </ZField>
            <ZField v-if="wf.source.kind === 'category'" :label="t('Subcategory depth')"><input v-model.number="wf.source.depth" class="form-control" type="number" min="0" max="5" /></ZField>
            <ZFold v-if="wf.source.kind === 'list'" :title="t('Other page lists')" icon="list">
              <PageListPicker v-if="target" :wiki="target" @add="addTitles($event, false)" @replace="addTitles($event, true)" />
            </ZFold>

            <h4 class="wi-wf-h"><i class="ti ti-stack-2 me-1"></i>{{ t('2. Steps') }}</h4>
            <ol class="wi-wf-steps">
              <template v-for="(st, i) in wf.steps" :key="i">
                <StepEditor v-if="st.type === 'tool'" :step="asToolStep(st)" :index="i" :count="wf.steps.length" @up="moveStep(i, -1)" @down="moveStep(i, 1)" @remove="wf.steps.splice(i, 1)" />
                <StepCard v-else :step="st" :index="i" :count="wf.steps.length" @up="moveStep(i, -1)" @down="moveStep(i, 1)" @remove="wf.steps.splice(i, 1)" />
              </template>
            </ol>
            <div class="wi-wf-add">
              <select v-model="addType" class="form-select" :aria-label="t('Step type')"><option v-for="x in STEP_TYPES" :key="x.value" :value="x.value">{{ t(x.label) }}</option></select>
              <select v-if="addType === 'tool'" v-model="addTool" class="form-select" :aria-label="t('Tool')"><option v-for="x in TOOLS" :key="x.id" :value="x.id">{{ t(x.label) }}</option></select>
              <button type="button" class="btn" @click="addStep"><i class="ti ti-plus me-1"></i>{{ t('Add step') }}</button>
            </div>

            <h4 class="wi-wf-h"><i class="ti ti-settings me-1"></i>{{ t('3. Saving') }}</h4>
            <ZField :label="t('Edit summary note')"><input v-model="wf.summary" class="form-control" maxlength="300" /></ZField>
            <div class="wi-two">
              <ZField :label="t('Delay between edits (seconds)')"><input v-model.number="delay" class="form-control" type="number" min="0" max="120" /></ZField>
              <ZField :label="'\u00a0'"><label class="form-check mt-2"><input v-model="wf.minor" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Minor edits') }}</span></label></ZField>
            </div>
            <div class="wi-actions">
              <label class="btn btn-sm btn-ghost-secondary mb-0"><i class="ti ti-file-import me-1"></i>{{ t('Import') }}<input type="file" accept="application/json,.json" class="visually-hidden" @change="importJson" /></label>
              <button type="button" class="btn btn-sm btn-ghost-secondary" @click="exportJson"><i class="ti ti-file-export me-1"></i>{{ t('Export') }}</button>
              <button v-if="currentId" type="button" class="btn btn-sm btn-ghost-danger" @click="remove"><i class="ti ti-trash me-1"></i>{{ t('Delete') }}</button>
              <button type="button" class="btn" :disabled="!boot.user || !valid" :title="boot.user ? '' : t('Log in to keep workflows.')" @click="save"><i class="ti ti-device-floppy me-1"></i>{{ t('Keep') }}</button>
            </div>
          </div>
        </div>
      </div>

      <div class="col-12 col-xl-7 wi-col">
        <div v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>
        <div v-if="notice" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ notice }}</span></div>
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-checklist me-1"></i>{{ t('Review and run') }}</h3></div>
          <div class="card-body">
            <div class="wi-actions mt-0">
              <button type="button" class="btn" :class="{ 'btn-primary': !items.length }" :disabled="busy || !target || run.running" @click="getPages"><i class="ti ti-list-search me-1"></i>{{ t('Get pages') }}</button>
              <button v-if="!checking.on" type="button" class="btn" :class="{ 'btn-primary': items.length && !ready.length }" :disabled="!items.length || !valid || run.running" @click="checkAll"><i class="ti ti-eye-check me-1"></i>{{ t('Check pages') }}</button>
              <button v-else type="button" class="btn btn-danger" @click="checking.stop = true"><i class="ti ti-player-stop me-1"></i>{{ t('Stop') }}</button>
            </div>
            <div v-if="checking.on" class="progress wi-progress" role="progressbar" :aria-label="t('Progress')"><div class="progress-bar" :style="{ width: Math.round(checking.done / Math.max(1, checking.total) * 100) + '%' }"></div></div>
          </div>
          <div v-if="!items.length" class="card-body pt-0"><ZEmpty icon="route" :text="t('Make a workflow, get its pages and check them.')" wm="blue" /></div>
          <ul v-else class="list-group list-group-flush wi-wf-items">
            <li v-for="i in items" :key="i.title" class="list-group-item">
              <div class="wi-wf-row">
                <input v-model="i.on" class="form-check-input" type="checkbox" :disabled="run.running || i.state === 'saved'" :aria-label="i.title" />
                <a :href="wikiUrl(i.title)" target="_blank" rel="noopener" class="wi-wf-t">{{ i.title }}</a>
                <span class="badge" :class="STATE[i.state][0]"><i :class="`ti ti-${STATE[i.state][1]} me-1`"></i>{{ t(STATE[i.state][2]) }}</span>
                <small v-if="i.result" class="text-secondary">{{ i.result }}</small>
                <a v-if="i.revid" :href="diffLink(i.revid)" target="_blank" rel="noopener" class="small">{{ t('diff') }}</a>
                <button v-if="i.plan && (i.plan.changed || i.plan.move || i.plan.wikidata.length)" type="button" class="btn btn-sm btn-ghost-secondary ms-auto" :aria-expanded="i.open" @click="i.open = !i.open"><i :class="`ti ti-chevron-${i.open ? 'up' : 'down'}`"></i><span class="visually-hidden">{{ t('Show changes') }}</span></button>
              </div>
              <div v-if="i.error" class="text-danger small">{{ i.error }}</div>
              <div v-if="i.open && i.plan" class="wi-wf-plan">
                <p v-if="i.plan.move" class="mb-1"><span class="badge bg-purple-lt"><i class="ti ti-arrows-right-left me-1"></i>{{ t('Move') }}</span> {{ i.plan.move.from }} → <strong>{{ i.plan.move.to }}</strong></p>
                <p v-for="(w, k) in i.plan.wikidata" :key="k" class="mb-1"><span class="badge bg-blue-lt"><i class="ti ti-database-edit me-1"></i>{{ i.plan.qid || t('no item') }}</span> {{ w.op }} ({{ w.lang }}): <strong>{{ w.value }}</strong></p>
                <p class="small text-secondary mb-1">{{ i.plan.summary }}</p>
                <DiffTable v-if="i.plan.diff" :html="i.plan.diff" inline />
              </div>
            </li>
          </ul>
          <div v-if="items.length" class="card-body">
            <LoginCard v-if="!boot.user" :what="t('Log in to run the workflow.')" />
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="!boot.user || run.running || checking.on || !ready.length" @click="runAll"><i class="ti ti-player-play me-1"></i>{{ t('Run on {n} pages', { n: ready.length }) }}</button>
            </div>
            <RunBar :run="run" :progress="progress" @pause="pause" @resume="resume" @stop="stop" />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-wf-saved { display: flex; flex-wrap: wrap; gap: .375rem; margin-bottom: 1rem; }
.wi-wf-h { font-size: .95rem; margin: 1.25rem 0 .5rem; }
.wi-wf-steps { list-style: none; padding: 0; margin: 0 0 .5rem; display: grid; gap: .5rem; }
.wi-wf-add { display: flex; flex-wrap: wrap; gap: .5rem; }
.wi-wf-add .form-select { flex: 1 1 10rem; }
.wi-wf-items { max-height: 70vh; overflow: auto; }
.wi-wf-row { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
.wi-wf-t { overflow-wrap: anywhere; font-weight: 600; }
.wi-wf-plan { margin-top: .5rem; padding: .5rem; border-radius: 6px; background: var(--z-bg-surface-secondary, #f6f8fa); overflow-x: auto; }
</style>
