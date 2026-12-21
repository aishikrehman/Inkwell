<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { boot, get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { lines, readStore, writeStore } from '@/lib/store';
import { diffUrl, pageUrl, target, targetWiki } from '@/lib/wikis';
import ZField from '@/components/z/ZField.vue';
import ZModal from '@/components/z/ZModal.vue';
import DiffTable from '@/components/DiffTable.vue';
import LoginCard from '@/components/LoginCard.vue';
import PageListPicker from '@/components/PageListPicker.vue';
import LinkRow from '@/components/disambig/LinkRow.vue';
import { choiceOf, useRun, type Analysis, type Applied, type Choice, type DabOption, type Item, type Mode, type Saved } from '@/components/disambig/shared';

interface Settings { mode: Mode; perSection: boolean; delay: number; confirmOver: number; minor: boolean; autoDup: boolean; summary: string; dabTitle: string }
const DEFAULTS: Settings = { mode: 'dab', perSection: false, delay: 5, confirmOver: 20, minor: false, autoDup: false, summary: '', dabTitle: '' };
const KEY = 'wi-disambig:settings';
const ITEMS_KEY = 'wi-disambig:pages';

function loadSettings(): Settings {
  const raw = readStore<Partial<Settings>>(KEY, {});
  const out = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) {
    const v = raw[k];
    if (v !== undefined && typeof v === typeof DEFAULTS[k]) (out as Record<string, unknown>)[k] = v;
  }
  if (out.mode !== 'dab' && out.mode !== 'dup') out.mode = 'dab';
  return out;
}
const s = reactive<Settings>(loadSettings());
watch(s, (v) => writeStore(KEY, v), { deep: true });

const items = ref<Item[]>(readStore<Item[]>(ITEMS_KEY, []).filter((i) => i && typeof i.title === 'string'));
watch(items, (v) => writeStore(ITEMS_KEY, v.slice(0, 5000)), { deep: true });
const paste = ref('');
const listBusy = ref(false);
const listErr = ref('');
const pending = computed(() => items.value.filter((i) => i.state === 'pending'));

const run = useRun();
const review = ref<(Analysis & { item: Item }) | null>(null);
const choices = ref<Record<number, Choice>>({});
const optionCache = reactive<Record<string, DabOption[] | 'loading' | string>>({});
const preview = ref<{ applied: Applied; diff: string | null } | null>(null);
const reviewErr = ref('');
const busy = ref(false);
const confirmOpen = ref(false);
let confirmDone: ((ok: boolean) => void) | null = null;
let decide: ((v: 'save' | 'skip') => void) | null = null;
const log = ref<{ id: number; title: string; type: 'success' | 'info' | 'error'; message: string; revid: number | null }[]>([]);
let logId = 1;

watch(target, () => { for (const k of Object.keys(optionCache)) delete optionCache[k]; });
watch(choices, () => { preview.value = null; }, { deep: true });

const auto = computed(() => s.mode === 'dup' && s.autoDup);
const canStart = computed(() => !run.state.running && !!targetWiki.value && !!boot.user && pending.value.length > 0);
const groups = computed(() => {
  const r = review.value;
  if (!r) return [];
  if (r.mode === 'dup') return [{ dab: '', links: r.links }];
  const by = new Map<string, typeof r.links>();
  for (const l of r.links) {
    const k = l.dab || '';
    if (!by.has(k)) by.set(k, []);
    by.get(k)!.push(l);
  }
  return [...by.entries()].map(([dab, links]) => ({ dab, links }));
});
const firstSection = (id?: number) => (id === undefined ? null : review.value?.firsts?.find((f) => f.id === id)?.section ?? null);
const changedCount = computed(() => Object.values(choices.value).filter((c) => choiceOf(c).action !== 'keep').length);

function addTitles(list: string[], replace = false) {
  if (replace) items.value = [];
  const have = new Set(items.value.map((i) => i.title));
  for (const title of list) if (!have.has(title)) { items.value.push({ title, state: 'pending', message: '', revid: null }); have.add(title); }
}
function addPasted() {
  addTitles(lines(paste.value));
  paste.value = '';
}
async function addBacklinks() {
  const wiki = targetWiki.value;
  if (!wiki || !s.dabTitle.trim()) return;
  listBusy.value = true;
  listErr.value = '';
  try {
    const r = await post<{ titles: string[] }>('/api/lists', { wiki: wiki.dbname, kind: 'backlinks', params: { title: s.dabTitle.trim(), namespaces: [0] }, limit: 500 });
    addTitles(r.titles);
    if (!r.titles.length) listErr.value = t('No articles link to this page.');
  } catch (e) {
    listErr.value = errText(e);
  } finally {
    listBusy.value = false;
  }
}
async function addReport() {
  const wiki = targetWiki.value;
  if (!wiki) return;
  listBusy.value = true;
  listErr.value = '';
  try {
    const r = await get<{ titles: string[]; truncated: boolean }>(`/api/disambig/pages?wiki=${encodeURIComponent(wiki.dbname)}&limit=500`);
    addTitles(r.titles);
    if (!r.titles.length) listErr.value = t('The report is empty on this wiki.');
  } catch (e) {
    listErr.value = errText(e);
  } finally {
    listBusy.value = false;
  }
}
function note(item: Item, state: Item['state'], message: string, revid: number | null = null) {
  Object.assign(item, { state, message, revid });
  log.value.unshift({ id: logId++, title: item.title, type: state === 'saved' ? 'success' : state === 'error' ? 'error' : 'info', message, revid });
  if (log.value.length > 500) log.value.length = 500;
}

async function loadOptions(dab: string) {
  const wiki = targetWiki.value;
  if (!wiki || !dab || optionCache[dab]) return;
  optionCache[dab] = 'loading';
  try {
    optionCache[dab] = (await get<{ options: DabOption[] }>(`/api/disambig/options?wiki=${encodeURIComponent(wiki.dbname)}&title=${encodeURIComponent(dab)}`)).options;
  } catch (e) {
    optionCache[dab] = errText(e);
  }
}
const optionsOf = (dab: string): DabOption[] | null => (Array.isArray(optionCache[dab]) ? (optionCache[dab] as DabOption[]) : null);
const optionState = (dab: string) => optionCache[dab];

function setGroup(dab: string, value: string) {
  if (!value || !review.value) return;
  for (const l of review.value.links) if ((l.dab || '') === dab) choices.value[l.id] = { value, other: choices.value[l.id]?.other || '' };
}

function ask(): Promise<boolean> {
  confirmOpen.value = true;
  return new Promise((r) => { confirmDone = r; });
}
function answer(ok: boolean) {
  confirmOpen.value = false;
  const d = confirmDone;
  confirmDone = null;
  if (d) d(ok);
}

async function start() {
  const wiki = targetWiki.value;
  if (!canStart.value || !wiki) return;
  if (auto.value && pending.value.length > s.confirmOver && !(await ask())) return;
  const todo = [...pending.value];
  const mode = s.mode;
  run.begin(todo.length);
  for (const item of todo) {
    if (!(await run.gate())) break;
    run.state.current = item.title;
    reviewErr.value = '';
    let savedOne = false;
    try {
      const a = await post<Analysis>('/api/disambig/analyze', { wiki: wiki.dbname, title: item.title, mode, perSection: s.perSection });
      if (!a.links.length) {
        note(item, 'nochange', a.hidden?.length ? t('Links to {pages} come from templates', { pages: a.hidden.join(', ') }) : mode === 'dup' ? t('No duplicate links') : t('No links to disambiguation pages'));
      } else {
        const next: Record<number, Choice> = {};
        for (const l of a.links) next[l.id] = { value: mode === 'dup' ? 'unlink' : 'keep', other: '' };
        review.value = { ...a, item };
        choices.value = next;
        preview.value = null;
        if (mode === 'dab') for (const d of new Set(a.links.map((l) => l.dab || ''))) void loadOptions(d);
        let choice: 'save' | 'skip' = 'save';
        if (auto.value) await makePreview();
        else choice = await new Promise<'save' | 'skip'>((r) => { decide = r; });
        decide = null;
        if (run.state.stopping) break;
        if (choice === 'skip') note(item, 'skipped', t('Skipped'));
        else savedOne = await save(item);
      }
    } catch (e) {
      note(item, 'error', errText(e));
    }
    run.state.done++;
    if (savedOne && run.state.done < run.state.total && !(await run.wait(s.delay * 1000))) break;
  }
  review.value = null;
  preview.value = null;
  decide = null;
  run.end();
}

async function makePreview(): Promise<boolean> {
  const r = review.value;
  const wiki = targetWiki.value;
  if (!r || !wiki) return false;
  reviewErr.value = '';
  const list = r.links.map((l) => ({ start: l.start, end: l.end, raw: l.raw, ...choiceOf(choices.value[l.id] || { value: 'keep', other: '' }) }));
  try {
    const applied = await post<Applied>('/api/disambig/apply', { wiki: wiki.dbname, text: r.text, choices: list });
    preview.value = { applied, diff: null };
    const html = applied.text === r.text ? '' : (await post<{ html: string }>('/api/diff', { wiki: wiki.dbname, title: r.title, text: applied.text })).html;
    if (preview.value && preview.value.applied === applied) preview.value.diff = html;
    return true;
  } catch (e) {
    reviewErr.value = errText(e);
    return false;
  }
}

async function save(item: Item): Promise<boolean> {
  const r = review.value;
  const wiki = targetWiki.value;
  const p = preview.value;
  if (!r || !wiki || !p) return false;
  if (p.applied.text === r.text) { note(item, 'nochange', t('No change needed')); return false; }
  busy.value = true;
  try {
    const dabs = [...new Set(r.links.filter((l) => choiceOf(choices.value[l.id]).action !== 'keep').map((l) => l.dab || ''))].filter(Boolean);
    const res = await post<Saved>('/api/disambig/save', {
      wiki: wiki.dbname, title: r.title, text: p.applied.text, baseRevid: r.revid, mode: r.mode, retargeted: p.applied.retargeted, unlinked: p.applied.unlinked,
      dabs, summary: s.summary.trim(), minor: s.minor,
    });
    note(item, res.nochange ? 'nochange' : 'saved', res.nochange ? t('No change needed') : t('{r} retargeted, {u} unlinked', { r: p.applied.retargeted, u: p.applied.unlinked }), res.revid);
    return !res.nochange;
  } catch (e) {
    note(item, 'error', errText(e));
    if (auto.value) run.pause();
    return false;
  } finally {
    busy.value = false;
  }
}

function choose(v: 'save' | 'skip') {
  const d = decide;
  if (d) d(v);
}
function stop() {
  run.stop();
  choose('skip');
}

const STATE_ICON: Record<string, string> = { pending: 'clock', saved: 'circle-check', nochange: 'equal', skipped: 'player-skip-forward', error: 'alert-circle' };
const STATE_BADGE: Record<Item['state'], string> = { pending: 'bg-secondary-lt', saved: 'bg-green-lt', nochange: 'bg-blue-lt', skipped: 'bg-orange-lt', error: 'bg-red-lt' };
const STATE_LABEL: Record<Item['state'], string> = { pending: 'Waiting', saved: 'Saved', nochange: 'No change', skipped: 'Skipped', error: 'Error' };
const delay = computed({ get: () => String(s.delay), set: (v: string) => { s.delay = Math.max(0, Math.min(120, Number(v) || 0)); } });
const confirmOver = computed({ get: () => String(s.confirmOver), set: (v: string) => { s.confirmOver = Math.max(1, Math.min(5000, Number(v) || 20)); } });
</script>

<template>
  <div class="wi-tool wi-disambig">
    <div class="row g-3">
      <div class="col-12 col-xl-5 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-arrows-split me-1"></i>{{ t('What to fix') }}</h3></div>
          <div class="card-body">
            <ZField :disabled="run.state.running">
              <label class="form-check"><input v-model="s.mode" class="form-check-input" type="radio" name="wi-dab-mode" value="dab" /><span class="form-check-label" :title="t('Finds links to pages the wiki marks as disambiguation pages (the Disambiguator extension) and lets you choose the right page from the links on each disambiguation page.')">{{ t('Links to disambiguation pages') }}</span></label>
              <label class="form-check"><input v-model="s.mode" class="form-check-input" type="radio" name="wi-dab-mode" value="dup" /><span class="form-check-label" :title="t('Keeps the first link to each page in the main text and removes the link (not the text) from the repeats. Links in templates and references are left alone.')">{{ t('Duplicate links') }}</span></label>
            </ZField>
            <template v-if="s.mode === 'dup'">
              <label class="form-check wi-flush-top"><input v-model="s.perSection" class="form-check-input" type="checkbox" :disabled="run.state.running" /><span class="form-check-label">{{ t('Keep the first link in each section') }}</span></label>
              <label class="form-check"><input v-model="s.autoDup" class="form-check-input" type="checkbox" :disabled="run.state.running" /><span class="form-check-label">{{ t('Save automatically without review') }}</span></label>
            </template>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-files me-1"></i>{{ t('Pages') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Articles linking to a disambiguation page')">
              <div class="wi-row">
                <input v-model.trim="s.dabTitle" class="form-control" :placeholder="t('Disambiguation page')" @keydown.enter.prevent="addBacklinks" />
                <button type="button" class="btn" :disabled="!targetWiki || !s.dabTitle || listBusy" @click="addBacklinks"><i class="ti ti-plus me-1"></i>{{ t('Add') }}</button>
              </div>
            </ZField>
            <div class="wi-actions">
              <button type="button" class="btn" :disabled="!targetWiki || listBusy" title="Special:DisambiguationPageLinks" @click="addReport"><i class="ti ti-report me-1"></i>{{ t('Add from the report') }}</button>
            </div>
            <p v-if="listErr" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ listErr }}</span></p>
            <PageListPicker :wiki="target" default-kind="backlinks" @add="addTitles($event)" @replace="addTitles($event, true)" />
            <ZField :label="t('Or paste titles')">
              <textarea v-model="paste" class="form-control" rows="3" spellcheck="false"></textarea>
            </ZField>
            <div class="wi-actions">
              <button type="button" class="btn" :disabled="!paste.trim()" @click="addPasted"><i class="ti ti-plus me-1"></i>{{ t('Add') }}</button>
              <button type="button" class="btn" :disabled="run.state.running || !items.length" @click="items = items.filter((i) => i.state === 'pending')">{{ t('Remove finished') }}</button>
              <button type="button" class="btn btn-ghost-danger" :disabled="run.state.running || !items.length" @click="items = []"><i class="ti ti-trash me-1"></i>{{ t('Clear') }}</button>
            </div>
            <ul v-if="items.length" class="list-group wi-dab-items">
              <li v-for="i in items" :key="i.title" class="list-group-item" :class="{ 'is-current': run.state.current === i.title }">
                <span class="wi-grow wi-dab-title">{{ i.title }}</span>
                <span class="badge" :class="STATE_BADGE[i.state]" :title="i.message"><i :class="`ti ti-${STATE_ICON[i.state]} me-1`"></i>{{ t(STATE_LABEL[i.state]) }}</span>
                <button v-if="!run.state.running" type="button" class="btn btn-sm btn-icon btn-ghost-danger" :aria-label="t('Remove')" @click="items = items.filter((x) => x !== i)"><i class="ti ti-x"></i></button>
              </li>
            </ul>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-adjustments me-1"></i>{{ t('Options') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Edit summary')" :help="t('Leave empty for an automatic summary.')">
              <input v-model="s.summary" class="form-control" maxlength="400" />
            </ZField>
            <div class="wi-two">
              <ZField :label="t('Seconds between edits')"><input v-model="delay" type="number" min="0" max="120" class="form-control" /></ZField>
              <ZField :label="t('Ask before auto-saving more than')"><input v-model="confirmOver" type="number" min="1" max="5000" class="form-control" /></ZField>
            </div>
            <label class="form-check"><input v-model="s.minor" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Mark edits as minor') }}</span></label>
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
              <button type="button" class="btn btn-primary" :disabled="!canStart" @click="start"><i class="ti ti-player-play me-1"></i>{{ t('Start on {n} pages', { n: pending.length }) }}</button>
              <template v-if="run.state.running">
                <button v-if="!run.state.paused" type="button" class="btn" @click="run.pause()"><i class="ti ti-player-pause me-1"></i>{{ t('Pause') }}</button>
                <button v-else type="button" class="btn" @click="run.resume()"><i class="ti ti-player-play me-1"></i>{{ t('Resume') }}</button>
                <button type="button" class="btn btn-outline-danger" :disabled="run.state.stopping" @click="stop"><i class="ti ti-player-stop me-1"></i>{{ t('Stop') }}</button>
              </template>
            </div>
            <template v-if="run.state.running">
              <div class="progress wi-progress" role="progressbar" :aria-label="t('Progress')" :aria-valuenow="run.progress.value" aria-valuemin="0" aria-valuemax="100"><div class="progress-bar" :style="{ width: run.progress.value + '%' }"></div></div>
              <p class="wi-hint">{{ t('{done} of {total} done', { done: run.state.done, total: run.state.total }) }} · {{ run.state.paused ? t('Paused') : t('Now: {title}', { title: run.state.current }) }}</p>
            </template>
          </div>
        </div>

        <div v-if="review" class="card">
          <div class="card-header">
            <h3 class="card-title wi-grow"><i class="ti ti-link me-1"></i><a v-if="targetWiki" :href="pageUrl(targetWiki, review.title)" target="_blank" rel="noopener">{{ review.title }}</a></h3>
            <span class="badge bg-blue-lt">{{ t('{n} links', { n: review.links.length }) }}</span>
          </div>
          <div class="card-body wi-dab-review">
            <p v-if="review.hidden && review.hidden.length" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Also linked through templates (fix those in the template): {pages}', { pages: review.hidden.join(', ') }) }}</span></p>
            <section v-for="g in groups" :key="g.dab" class="wi-dab-group">
              <div v-if="g.dab" class="wi-dab-group-head">
                <h4 class="wi-dab-h"><a v-if="targetWiki" :href="pageUrl(targetWiki, g.dab)" target="_blank" rel="noopener">{{ g.dab }}</a></h4>
                <span v-if="optionState(g.dab) === 'loading'" class="wi-hint">{{ t('Loading the choices…') }}</span>
                <span v-else-if="typeof optionState(g.dab) === 'string'" class="wi-hint text-danger">{{ optionState(g.dab) }}</span>
                <select v-if="g.links.length > 1" class="form-select form-select-sm wi-dab-all" :disabled="busy || auto" :aria-label="t('Set all links to this page')" @change="setGroup(g.dab, ($event.target as HTMLSelectElement).value); ($event.target as HTMLSelectElement).value = ''">
                  <option value="">{{ t('Set all links to this page…') }}</option>
                  <option value="keep">{{ t('Keep as it is') }}</option>
                  <option value="unlink">{{ t('Remove the link, keep the text') }}</option>
                  <option v-for="o in optionsOf(g.dab) || []" :key="o.target" :value="`to:${o.target}`">{{ o.target }}</option>
                </select>
              </div>
              <LinkRow v-for="l in g.links" :key="l.id" v-model="choices[l.id]" :link="l" :options="g.dab ? optionsOf(g.dab) : null" :disabled="busy || auto" :first-section="review.mode === 'dup' ? firstSection(l.first) : undefined" />
            </section>
            <p v-if="reviewErr" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ reviewErr }}</span></p>
            <template v-if="preview">
              <p class="wi-hint">{{ t('{r} retargeted, {u} unlinked', { r: preview.applied.retargeted, u: preview.applied.unlinked }) }}<template v-if="preview.applied.skipped"> · {{ t('{n} could not be changed', { n: preview.applied.skipped }) }}</template></p>
              <p v-if="preview.diff === null" class="wi-hint">{{ t('Loading…') }}</p>
              <DiffTable v-else-if="preview.diff" :html="preview.diff" />
              <p v-else class="wi-hint">{{ t('No change.') }}</p>
            </template>
            <div v-if="!auto" class="wi-actions">
              <button type="button" class="btn" :disabled="busy || !changedCount" @click="makePreview"><i class="ti ti-git-compare me-1"></i>{{ t('Show changes') }}</button>
              <button type="button" class="btn btn-primary" :disabled="busy || !boot.user || !preview || !preview.diff" @click="choose('save')"><i class="ti ti-device-floppy me-1"></i>{{ t('Save') }}</button>
              <button type="button" class="btn" :disabled="busy" @click="choose('skip')"><i class="ti ti-player-skip-forward me-1"></i>{{ t('Skip') }}</button>
            </div>
          </div>
        </div>

        <div v-if="log.length" class="card">
          <div class="card-header"><h3 class="card-title wi-grow"><i class="ti ti-list-details me-1"></i>{{ t('Log') }}</h3><button type="button" class="btn btn-sm" @click="log = []">{{ t('Clear') }}</button></div>
          <ul class="list-group list-group-flush wi-dab-log">
            <li v-for="e in log" :key="e.id" class="list-group-item">
              <i :class="['ti', e.type === 'success' ? 'ti-check text-green' : e.type === 'error' ? 'ti-alert-circle text-red' : 'ti-info-circle text-secondary']"></i>
              <a v-if="targetWiki" :href="pageUrl(targetWiki, e.title)" target="_blank" rel="noopener" class="wi-dab-title">{{ e.title }}</a>
              <span class="wi-hint wi-grow">{{ e.message }}</span>
              <a v-if="targetWiki && e.revid" :href="diffUrl(targetWiki, e.revid)" target="_blank" rel="noopener" class="btn btn-sm">{{ t('diff') }}</a>
            </li>
          </ul>
        </div>
      </div>
    </div>

    <ZModal :open="confirmOpen" :title="t('Save automatically?')" :primary="t('Continue')" @primary="answer(true)" @default="answer(false)" @update:open="(v: boolean) => { if (!v) answer(false); }">
      <p class="m-0">{{ t('{n} pages will be edited without review. Continue?', { n: pending.length }) }}</p>
    </ZModal>
  </div>
</template>

<style scoped>
.wi-dab-items { max-height: 320px; overflow-y: auto; }
.wi-dab-items .list-group-item, .wi-dab-log .list-group-item { display: flex; align-items: center; gap: .5rem; min-width: 0; padding: .4rem .75rem; }
.wi-dab-items .is-current { background: var(--z-brand-soft); }
.wi-dab-title { overflow-wrap: anywhere; min-width: 0; }
.wi-dab-log { max-height: 420px; overflow-y: auto; }
.wi-dab-review { display: flex; flex-direction: column; gap: .75rem; }
.wi-dab-group { display: flex; flex-direction: column; gap: .5rem; }
.wi-dab-group-head { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.wi-dab-h { font-size: 1rem; font-weight: 650; margin: 0; flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
.wi-dab-all { width: auto; flex: 0 1 16rem; min-width: 0; }
</style>
