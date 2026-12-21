<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { boot, get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { downloadText } from '@/lib/settings';
import { lines, readStore, writeStore } from '@/lib/store';
import { pageUrl, diffUrl, target, targetWiki } from '@/lib/wikis';
import ZField from '@/components/z/ZField.vue';
import ZFold from '@/components/z/ZFold.vue';
import ZModal from '@/components/z/ZModal.vue';
import DiffTable from '@/components/DiffTable.vue';
import LoginCard from '@/components/LoginCard.vue';
import PageListPicker from '@/components/PageListPicker.vue';
import RuleList from '@/components/batchedit/RuleList.vue';
import { cleanRules, useRun, type ApplyResult, type BatchPage, type Item, type Rule, type RulePack, type Saved } from '@/components/batchedit/shared';

interface Settings { rules: Rule[]; summary: string; delay: number; confirmOver: number; minor: boolean; autoSave: boolean; rulesPage: string }
const DEFAULTS: Settings = { rules: [], summary: '', delay: 5, confirmOver: 20, minor: false, autoSave: false, rulesPage: '' };
const KEY = 'wi-batchedit:settings';
const PACKS_KEY = 'wi-batchedit:packs';
const ITEMS_KEY = 'wi-batchedit:pages';
const WIKI_HELP = 'A JSON page on the target wiki: either a list of rules or an object with "name" and "rules". Each rule has kind (plain, regex or dupcats), find, replace, flags and mainOnly.';

function loadSettings(): Settings {
  const raw = readStore<Partial<Settings>>(KEY, {});
  const out = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) {
    const v = raw[k];
    if (v !== undefined && typeof v === typeof DEFAULTS[k]) (out as Record<string, unknown>)[k] = v;
  }
  try { out.rules = cleanRules(raw.rules ?? []); } catch { out.rules = []; }
  return out;
}

const s = reactive<Settings>(loadSettings());
watch(s, (v) => writeStore(KEY, v), { deep: true });

const saved = ref<Record<string, Rule[]>>(readStore<Record<string, Rule[]>>(PACKS_KEY, {}));
watch(saved, (v) => writeStore(PACKS_KEY, v), { deep: true });
const savedNames = computed(() => Object.keys(saved.value).sort((a, b) => a.localeCompare(b)));
const builtin = ref<RulePack[]>([]);
const packName = ref('');
const pickSaved = ref('');
const packMsg = ref('');
const packErr = ref('');
const fileInput = ref<HTMLInputElement | null>(null);
const wikiLoading = ref(false);

const items = ref<Item[]>(readStore<Item[]>(ITEMS_KEY, []).filter((i) => i && typeof i.title === 'string'));
watch(items, (v) => writeStore(ITEMS_KEY, v.slice(0, 5000)), { deep: true });
const paste = ref('');
const pending = computed(() => items.value.filter((i) => i.state === 'pending'));
const counts = computed(() => {
  const c = { pending: 0, saved: 0, nochange: 0, skipped: 0, error: 0 };
  for (const i of items.value) c[i.state]++;
  return c;
});

const run = useRun();
const review = ref<(BatchPage & { item: Item; diff: string | null; editing: boolean }) | null>(null);
const reviewErr = ref('');
const busy = ref(false);
const confirmOpen = ref(false);
let confirmDone: ((ok: boolean) => void) | null = null;
const log = ref<{ id: number; title: string; type: 'success' | 'info' | 'error'; message: string; revid: number | null }[]>([]);
let logId = 1;

const testText = ref('');
const testResult = ref<ApplyResult | null>(null);
const testErr = ref('');

const activeRules = computed(() => s.rules.filter((r) => r.enabled !== false && (r.kind === 'dupcats' || !!r.find)));
const canStart = computed(() => !run.state.running && !!targetWiki.value && !!boot.user && pending.value.length > 0 && activeRules.value.length > 0);
const autoSummary = computed(() => {
  const names = (review.value?.hits || []).filter((h) => h.count > 0).map((h) => h.name);
  return t('Batch edit: {rules}', { rules: names.join(', ') || '…' });
});

onMounted(async () => {
  try { builtin.value = (await get<{ packs: RulePack[] }>('/api/batchedit/packs')).packs; } catch {}
});

function flash(msg: string) {
  packMsg.value = msg;
  packErr.value = '';
  setTimeout(() => { if (packMsg.value === msg) packMsg.value = ''; }, 3000);
}
function addRules(list: Rule[]) {
  s.rules = [...s.rules, ...JSON.parse(JSON.stringify(list))];
}
function addPack(p: RulePack) {
  addRules(p.rules.map((r) => ({ ...r, name: r.name ? t(r.name) : r.name, enabled: true })));
  flash(t('Added the "{name}" rules.', { name: t(p.name) }));
}
function savePack() {
  const n = packName.value.trim();
  if (!n || !s.rules.length) return;
  saved.value = { ...saved.value, [n]: JSON.parse(JSON.stringify(s.rules)) };
  pickSaved.value = n;
  packName.value = '';
  flash(t('Rule pack "{name}" saved.', { name: n }));
}
function loadPack(replace: boolean) {
  const p = saved.value[pickSaved.value];
  if (!p) return;
  if (replace) s.rules = JSON.parse(JSON.stringify(p));
  else addRules(p);
  flash(t('Rule pack "{name}" loaded.', { name: pickSaved.value }));
}
function deletePack() {
  const next = { ...saved.value };
  delete next[pickSaved.value];
  saved.value = next;
  pickSaved.value = '';
}
function exportRules() {
  downloadText('batchedit-rules.json', JSON.stringify({ tool: 'batchedit', name: pickSaved.value || 'rules', rules: s.rules, packs: saved.value }, null, 2), 'application/json');
}
async function importRules(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text()) as Record<string, unknown>;
    if (data && typeof data === 'object' && data.packs && typeof data.packs === 'object') {
      const next = { ...saved.value };
      for (const [n, p] of Object.entries(data.packs as Record<string, unknown>)) next[n] = cleanRules(p);
      saved.value = next;
    }
    s.rules = cleanRules(data);
    flash(t('Rules imported.'));
  } catch (err) {
    packErr.value = errText(err);
  }
}
async function loadFromWiki() {
  if (!targetWiki.value || !s.rulesPage.trim()) return;
  wikiLoading.value = true;
  packErr.value = '';
  try {
    const r = await get<{ title: string; name: string | null; rules: Rule[] }>(`/api/batchedit/rules?wiki=${encodeURIComponent(targetWiki.value.dbname)}&title=${encodeURIComponent(s.rulesPage.trim())}`);
    s.rules = cleanRules(r.rules);
    flash(t('Loaded {n} rules from {title}.', { n: r.rules.length, title: r.title }));
  } catch (err) {
    packErr.value = errText(err);
  } finally {
    wikiLoading.value = false;
  }
}

function addTitles(list: string[], replace = false) {
  if (replace) items.value = [];
  const have = new Set(items.value.map((i) => i.title));
  for (const title of list) if (!have.has(title)) { items.value.push({ title, state: 'pending', message: '', revid: null }); have.add(title); }
}
function addPasted() {
  addTitles(lines(paste.value));
  paste.value = '';
}
function resetStates() {
  for (const i of items.value) if (i.state !== 'saved') Object.assign(i, { state: 'pending', message: '' });
}
function clearDone() {
  items.value = items.value.filter((i) => i.state === 'pending');
}
function note(item: Item, state: Item['state'], message: string, revid: number | null = null) {
  Object.assign(item, { state, message, revid });
  log.value.unshift({ id: logId++, title: item.title, type: state === 'saved' ? 'success' : state === 'error' ? 'error' : 'info', message, revid });
  if (log.value.length > 500) log.value.length = 500;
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

let decide: ((v: 'save' | 'skip') => void) | null = null;

async function start() {
  const wiki = targetWiki.value;
  if (!canStart.value || !wiki) return;
  if (s.autoSave && pending.value.length > s.confirmOver && !(await ask())) return;
  const rules = JSON.parse(JSON.stringify(s.rules)) as Rule[];
  const todo = [...pending.value];
  run.begin(todo.length);
  for (const item of todo) {
    if (!(await run.gate())) break;
    run.state.current = item.title;
    reviewErr.value = '';
    let savedOne = false;
    try {
      const page = await post<BatchPage>('/api/batchedit/page', { wiki: wiki.dbname, title: item.title, rules });
      const errs = page.hits.filter((h) => h.error || h.blocked);
      if (!page.changed) {
        note(item, 'nochange', errs.length ? t('No change; {n} rules could not run', { n: errs.length }) : t('No change needed'));
      } else {
        review.value = { ...page, item, diff: null, editing: false };
        await showDiff();
        let choice: 'save' | 'skip' = 'save';
        if (!s.autoSave) choice = await new Promise<'save' | 'skip'>((r) => { decide = r; });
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
  decide = null;
  run.end();
}

async function showDiff() {
  const r = review.value;
  const wiki = targetWiki.value;
  if (!r || !wiki) return;
  r.diff = null;
  try {
    r.diff = (await post<{ html: string }>('/api/diff', { wiki: wiki.dbname, title: r.title, text: r.text })).html;
  } catch (e) {
    reviewErr.value = errText(e);
    r.diff = '';
  }
}

async function save(item: Item): Promise<boolean> {
  const r = review.value;
  const wiki = targetWiki.value;
  if (!r || !wiki) return false;
  busy.value = true;
  try {
    const names = r.hits.filter((h) => h.count > 0).map((h) => h.name);
    const res = await post<Saved>('/api/batchedit/save', {
      wiki: wiki.dbname, title: r.title, text: r.text, baseRevid: r.revid, summary: s.summary.trim(), rules: names, minor: s.minor,
      changes: r.hits.reduce((n, h) => n + h.count, 0),
    });
    note(item, res.nochange ? 'nochange' : 'saved', res.nochange ? t('No change needed') : names.join(', '), res.revid);
    return !res.nochange;
  } catch (e) {
    note(item, 'error', errText(e));
    if (s.autoSave) run.pause();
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

async function test() {
  testErr.value = '';
  testResult.value = null;
  try {
    testResult.value = await post<ApplyResult>('/api/batchedit/test', { wiki: target.value, text: testText.value, rules: s.rules });
  } catch (e) {
    testErr.value = errText(e);
  }
}

const STATE_ICON: Record<string, string> = { pending: 'clock', saved: 'circle-check', nochange: 'equal', skipped: 'player-skip-forward', error: 'alert-circle' };
const STATE_BADGE: Record<Item['state'], string> = { pending: 'bg-secondary-lt', saved: 'bg-green-lt', nochange: 'bg-blue-lt', skipped: 'bg-orange-lt', error: 'bg-red-lt' };
const STATE_LABEL: Record<Item['state'], string> = { pending: 'Waiting', saved: 'Saved', nochange: 'No change', skipped: 'Skipped', error: 'Error' };
const delay = computed({ get: () => String(s.delay), set: (v: string) => { s.delay = Math.max(0, Math.min(120, Number(v) || 0)); } });
const confirmOver = computed({ get: () => String(s.confirmOver), set: (v: string) => { s.confirmOver = Math.max(1, Math.min(5000, Number(v) || 20)); } });
</script>

<template>
  <div class="wi-tool wi-batchedit">
    <div class="row g-3">
      <div class="col-12 col-xl-5 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-files me-1"></i>{{ t('Pages') }}</h3></div>
          <div class="card-body">
            <PageListPicker :wiki="target" @add="addTitles($event)" @replace="addTitles($event, true)" />
            <ZField :label="t('Or paste titles')">
              <textarea v-model="paste" class="form-control" rows="3" spellcheck="false"></textarea>
            </ZField>
            <div class="wi-actions">
              <button type="button" class="btn" :disabled="!paste.trim()" @click="addPasted"><i class="ti ti-plus me-1"></i>{{ t('Add') }}</button>
              <button type="button" class="btn" :disabled="run.state.running || !items.length" @click="resetStates"><i class="ti ti-refresh me-1"></i>{{ t('Retry skipped') }}</button>
              <button type="button" class="btn" :disabled="run.state.running || !items.length" @click="clearDone">{{ t('Remove finished') }}</button>
              <button type="button" class="btn btn-ghost-danger" :disabled="run.state.running || !items.length" @click="items = []"><i class="ti ti-trash me-1"></i>{{ t('Clear') }}</button>
            </div>
            <p v-if="items.length" class="wi-hint">{{ t('{total} pages: {pending} waiting, {saved} saved, {nochange} unchanged, {skipped} skipped, {error} errors', { total: items.length, ...counts }) }}</p>
            <ul v-if="items.length" class="list-group wi-be-items">
              <li v-for="i in items" :key="i.title" class="list-group-item" :class="{ 'is-current': run.state.current === i.title }">
                <span class="wi-grow wi-be-title">{{ i.title }}</span>
                <span class="badge" :class="STATE_BADGE[i.state]" :title="i.message"><i :class="`ti ti-${STATE_ICON[i.state]} me-1`"></i>{{ t(STATE_LABEL[i.state]) }}</span>
                <button v-if="!run.state.running" type="button" class="btn btn-sm btn-icon btn-ghost-danger" :aria-label="t('Remove')" @click="items = items.filter((x) => x !== i)"><i class="ti ti-x"></i></button>
              </li>
            </ul>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-replace me-1"></i>{{ t('Rules') }}</h3></div>
          <div class="card-body">
            <ZField v-if="builtin.length" :label="t('Built-in rule packs')" :help="t('These work on any wiki. Check each rule before running; you can switch rules off one by one.')">
              <div class="wi-row">
                <button v-for="p in builtin" :key="p.id" type="button" class="btn btn-sm" :disabled="run.state.running" @click="addPack(p)"><i class="ti ti-plus me-1"></i>{{ t(p.name) }}</button>
              </div>
            </ZField>
            <RuleList v-model="s.rules" :disabled="run.state.running" />

            <ZFold :title="t('Rule packs')" icon="package">
              <ZField :label="t('Saved rule packs')">
                <div class="wi-row">
                  <select v-model="pickSaved" class="form-select" :aria-label="t('Saved rule packs')">
                    <option value="">{{ t('Choose…') }}</option>
                    <option v-for="n in savedNames" :key="n" :value="n">{{ n }}</option>
                  </select>
                  <button type="button" class="btn" :disabled="!pickSaved" @click="loadPack(true)">{{ t('Load') }}</button>
                  <button type="button" class="btn" :disabled="!pickSaved" @click="loadPack(false)">{{ t('Add') }}</button>
                  <button type="button" class="btn btn-ghost-danger" :disabled="!pickSaved" @click="deletePack">{{ t('Delete') }}</button>
                </div>
              </ZField>
              <ZField :label="t('Save the current rules as')">
                <div class="wi-row">
                  <input v-model="packName" class="form-control" :placeholder="t('Pack name')" @keydown.enter.prevent="savePack" />
                  <button type="button" class="btn" :disabled="!packName.trim() || !s.rules.length" @click="savePack"><i class="ti ti-device-floppy me-1"></i>{{ t('Save') }}</button>
                </div>
              </ZField>
              <div class="wi-actions">
                <button type="button" class="btn" @click="exportRules"><i class="ti ti-download me-1"></i>{{ t('Export JSON') }}</button>
                <button type="button" class="btn" @click="fileInput?.click()"><i class="ti ti-upload me-1"></i>{{ t('Import JSON') }}</button>
                <input ref="fileInput" type="file" accept="application/json,.json" hidden @change="importRules" />
              </div>
              <ZField :label="t('Load rules from a page on the wiki')" :help="t(WIKI_HELP)">
                <div class="wi-row">
                  <input v-model.trim="s.rulesPage" class="form-control" :placeholder="t('Page title')" @keydown.enter.prevent="loadFromWiki" />
                  <button type="button" class="btn" :disabled="!targetWiki || !s.rulesPage || wikiLoading" @click="loadFromWiki"><i class="ti ti-world-download me-1"></i>{{ t('Load') }}</button>
                </div>
              </ZField>
            </ZFold>
            <p v-if="packMsg" class="wi-msg is-success"><i class="ti ti-check"></i><span>{{ packMsg }}</span></p>
            <p v-if="packErr" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ packErr }}</span></p>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-adjustments me-1"></i>{{ t('Options') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Edit summary')" :help="t('Leave empty to list the rules that changed each page.')">
              <input v-model="s.summary" class="form-control" maxlength="400" :placeholder="autoSummary" />
            </ZField>
            <div class="wi-two">
              <ZField :label="t('Seconds between edits')"><input v-model="delay" type="number" min="0" max="120" class="form-control" /></ZField>
              <ZField :label="t('Ask before auto-saving more than')"><input v-model="confirmOver" type="number" min="1" max="5000" class="form-control" /></ZField>
            </div>
            <label class="form-check"><input v-model="s.autoSave" class="form-check-input" type="checkbox" :disabled="run.state.running" /><span class="form-check-label">{{ t('Save automatically without review') }}</span></label>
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
            <p v-if="!activeRules.length" class="wi-hint">{{ t('Add at least one rule.') }}</p>
          </div>
        </div>

        <div v-if="review" class="card">
          <div class="card-header">
            <h3 class="card-title wi-grow"><i class="ti ti-git-compare me-1"></i><a v-if="targetWiki" :href="pageUrl(targetWiki, review.title)" target="_blank" rel="noopener">{{ review.title }}</a></h3>
          </div>
          <div class="card-body">
            <div class="wi-row wi-be-hits">
              <span v-for="h in review.hits" :key="h.index" class="badge" :class="h.error || h.blocked ? 'bg-red-lt' : 'bg-blue-lt'" :title="h.error || (h.blocked ? t('Skipped: the rule would change a protected part of the page.') : '')">{{ h.name }}{{ h.count ? ` ×${h.count}` : '' }}</span>
            </div>
            <p v-if="reviewErr" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ reviewErr }}</span></p>
            <p v-if="review.diff === null" class="wi-hint">{{ t('Loading…') }}</p>
            <DiffTable v-else-if="review.diff" :html="review.diff" />
            <p v-else class="wi-hint">{{ t('No visible difference.') }}</p>
            <ZField v-if="review.editing" :label="t('New text')">
              <textarea v-model="review.text" class="form-control wi-wikitext" rows="14" spellcheck="false"></textarea>
            </ZField>
            <div v-if="!s.autoSave" class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="busy || !boot.user" @click="choose('save')"><i class="ti ti-device-floppy me-1"></i>{{ t('Save') }}</button>
              <button type="button" class="btn" :disabled="busy" @click="choose('skip')"><i class="ti ti-player-skip-forward me-1"></i>{{ t('Skip') }}</button>
              <button type="button" class="btn" :disabled="busy" @click="review.editing = !review.editing"><i class="ti ti-pencil me-1"></i>{{ review.editing ? t('Hide text') : t('Edit text') }}</button>
              <button v-if="review.editing" type="button" class="btn" :disabled="busy" @click="showDiff"><i class="ti ti-refresh me-1"></i>{{ t('Update diff') }}</button>
            </div>
          </div>
        </div>

        <ZFold :title="t('Try the rules')" icon="flask">
          <ZField :label="t('Wikitext')">
            <textarea v-model="testText" class="form-control wi-wikitext" rows="6" spellcheck="false"></textarea>
          </ZField>
          <div class="wi-actions"><button type="button" class="btn" :disabled="!testText || !activeRules.length" @click="test"><i class="ti ti-flask me-1"></i>{{ t('Try') }}</button></div>
          <p v-if="testErr" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ testErr }}</span></p>
          <template v-if="testResult">
            <div class="wi-row wi-be-hits">
              <span v-for="h in testResult.hits" :key="h.index" class="badge" :class="h.error || h.blocked ? 'bg-red-lt' : 'bg-blue-lt'" :title="h.error || ''">{{ h.name }}{{ h.count ? ` ×${h.count}` : '' }}</span>
              <span v-if="!testResult.changed" class="wi-hint">{{ t('No change.') }}</span>
            </div>
            <textarea class="form-control wi-wikitext" rows="6" readonly :value="testResult.text" :aria-label="t('Result')"></textarea>
          </template>
        </ZFold>

        <div v-if="log.length" class="card">
          <div class="card-header"><h3 class="card-title wi-grow"><i class="ti ti-list-details me-1"></i>{{ t('Log') }}</h3><button type="button" class="btn btn-sm" @click="log = []">{{ t('Clear') }}</button></div>
          <ul class="list-group list-group-flush wi-be-log">
            <li v-for="e in log" :key="e.id" class="list-group-item">
              <i :class="['ti', e.type === 'success' ? 'ti-check text-green' : e.type === 'error' ? 'ti-alert-circle text-red' : 'ti-info-circle text-secondary']"></i>
              <a v-if="targetWiki" :href="pageUrl(targetWiki, e.title)" target="_blank" rel="noopener" class="wi-be-title">{{ e.title }}</a>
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
.wi-be-items { max-height: 320px; overflow-y: auto; }
.wi-be-items .list-group-item, .wi-be-log .list-group-item { display: flex; align-items: center; gap: .5rem; min-width: 0; padding: .4rem .75rem; }
.wi-be-items .is-current { background: var(--z-brand-soft); }
.wi-be-title { overflow-wrap: anywhere; min-width: 0; }
.wi-be-log { max-height: 420px; overflow-y: auto; }
.wi-be-hits { gap: .35rem; margin-bottom: .5rem; }
</style>
