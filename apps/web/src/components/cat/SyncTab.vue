<script setup lang="ts">
import { computed, ref } from 'vue';
import { boot, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { lines, removeLine } from '@/lib/store';
import { pageUrl, source, sourceWiki, target, targetWiki } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import ZField from '@/components/z/ZField.vue';
import LoginCard from '@/components/LoginCard.vue';
import PageListPicker from '@/components/PageListPicker.vue';
import BatchBar from './BatchBar.vue';
import ZSteps from '@/components/z/ZSteps.vue';
import ConfirmDialog from './ConfirmDialog.vue';
import SettingsPanel from './SettingsPanel.vue';
import {
  applyOps, catPrefix, logIt, saveText, sleep, useBatch, useNamespaces, useSettings, useShortcuts,
  type BaseSettings, type CategoryAnalysis, type CatOp, type Created, type MissingCategory, type Outcome, type PopulateResult,
} from './shared';

type Mode = 'sync' | 'deepsync' | 'populate' | 'sync_populate' | 'deepsync_populate';
type Engine = 'none' | 'mint' | 'google';
interface SyncSettings extends BaseSettings {
  mode: Mode; hidden: boolean; remove: boolean; follow: boolean; skip: string; add: string; drop: string;
  engine: Engine; autoSave: boolean; removeDone: boolean; namespaces: number[];
}
interface Sel { name: string; on: boolean }
interface MissRow { m: MissingCategory; local: string; on: boolean; state: 'idle' | 'working' | 'done' | 'failed'; note: string }
type Decision = 'next' | 'stop' | 'retry';
interface SyncReview { kind: 'sync'; data: CategoryAnalysis; deep: boolean; add: Sel[]; remove: Sel[]; extra: Sel[]; missing: MissRow[]; diff: string | null; diffing: boolean; saving: boolean; error: string; outcome: Outcome; created: string[] }
interface PopulateReview { kind: 'populate'; data: PopulateResult; pages: Sel[]; filter: string; saving: boolean; error: string; outcome: Outcome }
interface LinkReview { kind: 'link'; title: string; step: 'sync' | 'populate'; input: string; working: boolean; error: string }
type Review = SyncReview | PopulateReview | LinkReview;

const MODES: { value: Mode; label: string }[] = [
  { value: 'sync', label: 'Sync' },
  { value: 'deepsync', label: 'Deep sync (create missing categories)' },
  { value: 'populate', label: 'Populate categories' },
  { value: 'sync_populate', label: 'Sync and populate' },
  { value: 'deepsync_populate', label: 'Deep sync and populate' },
];
const ENGINES: { value: Engine; label: string }[] = [
  { value: 'mint', label: 'MinT' },
  { value: 'google', label: 'Google Translate' },
  { value: 'none', label: 'No translation' },
];

const settings = useSettings<SyncSettings>('sync', {
  mode: 'sync', hidden: false, remove: false, follow: true, skip: '', add: '', drop: '', engine: 'mint',
  autoSave: false, removeDone: true, namespaces: [0, 14], delay: 1, confirmOver: 20, note: '',
});
const s = settings.s;
const namespaces = useNamespaces(targetWiki);
const prefix = computed(() => catPrefix(namespaces.value));
const batch = useBatch();
const confirm = ref<InstanceType<typeof ConfirmDialog> | null>(null);

const pagesText = ref('');
const backup = ref<string | null>(null);
const review = ref<Review | null>(null);
let decide: ((d: Decision) => void) | null = null;

const titles = computed(() => lines(pagesText.value));
const modeItems = computed(() => MODES.map((m) => ({ value: m.value, label: t(m.label) })));
const engineItems = computed(() => ENGINES.map((m) => ({ value: m.value, label: t(m.label) })));
const sortItems = computed(() => [{ value: 'asc', label: t('Sort A–Z') }, { value: 'desc', label: t('Sort Z–A') }]);
const convertItems = computed(() => [
  { value: 'category', label: t('Make category titles') },
  { value: 'article', label: t('Remove namespace prefix') },
  { value: 'talk', label: t('Make talk page titles') },
  { value: 'undo', label: t('Undo conversion'), disabled: backup.value === null },
]);
const doSync = computed(() => s.mode !== 'populate');
const deep = computed(() => s.mode === 'deepsync' || s.mode === 'deepsync_populate');
const doPopulate = computed(() => s.mode.includes('populate'));
const canStart = computed(() => !batch.state.running && !!targetWiki.value && !!sourceWiki.value && titles.value.length > 0);
const listText = (v: string) => lines(v.replace(/,/g, '\n'));

function addTitles(list: string[]) {
  pagesText.value = [...new Set([...lines(pagesText.value), ...list])].join('\n');
}
function sortList(v: string | number | null) {
  const l = lines(pagesText.value);
  l.sort((a, b) => (v === 'desc' ? b.localeCompare(a) : a.localeCompare(b)));
  pagesText.value = l.join('\n');
}
function convert(v: string | number | null) {
  if (v === 'undo') {
    if (backup.value !== null) pagesText.value = backup.value;
    backup.value = null;
    return;
  }
  if (backup.value === null) backup.value = pagesText.value;
  const names = namespaces.value.filter((n) => n.id !== 0).map((n) => n.name.toLowerCase());
  const talk = namespaces.value.find((n) => n.id === 1)?.name || 'Talk';
  pagesText.value = lines(pagesText.value).map((line) => {
    let p = line.replace(/^:+/, '');
    const i = p.indexOf(':');
    const head = i > 0 ? p.slice(0, i).trim().toLowerCase() : '';
    if (head && (names.includes(head) || head === 'category')) p = p.slice(i + 1).trim();
    return v === 'category' ? `${prefix.value}:${p}` : v === 'talk' ? `${talk}:${p}` : p;
  }).join('\n');
}
function isCategory(title: string): boolean {
  const i = title.indexOf(':');
  if (i <= 0) return false;
  const p = title.slice(0, i).trim().toLowerCase();
  return p === prefix.value.toLowerCase() || p === 'category';
}
function toggleNs(id: number, on: boolean) {
  s.namespaces = on ? [...new Set([...s.namespaces, id])].sort((a, b) => a - b) : s.namespaces.filter((n) => n !== id);
}

function wait(r: Review): Promise<Decision> {
  review.value = r;
  return new Promise((res) => { decide = res; });
}
function close(d: Decision) {
  const fn = decide;
  decide = null;
  review.value = null;
  if (fn) fn(d);
}

async function saveSync(title: string, revid: number, text: string, added: string[], removed: string[], sourceTitle: string): Promise<Outcome> {
  const r = await saveText(targetWiki.value!, title, text, revid, { kind: 'catsync', source: sourceWiki.value!.dbname, sourceTitle, added: added.length, removed: removed.length, note: s.note });
  if (r.nochange) {
    logIt({ type: 'info', tab: 'sync', wiki: targetWiki.value!, title: r.title || title, message: t('No change needed') });
    return 'unchanged';
  }
  logIt({ type: 'success', tab: 'sync', wiki: targetWiki.value!, title: r.title || title, message: t('Saved'), revid: r.revid, add: added, remove: removed });
  return 'saved';
}

async function syncOne(title: string): Promise<{ outcome: Outcome; created: string[]; stop: boolean }> {
  const wiki = targetWiki.value!;
  const data = await post<CategoryAnalysis>('/api/cat/analyze', {
    wiki: wiki.dbname, source: sourceWiki.value!.dbname, title,
    options: { hidden: s.hidden, remove: s.remove, follow: s.follow, skip: s.skip, add: listText(s.add), drop: listText(s.drop), engine: deep.value ? s.engine : 'none' },
  });
  if (data.redirect) {
    logIt({ type: 'warn', tab: 'sync', wiki, title: data.title, message: s.autoSave ? t('Skipped: the page is a redirect.') : t('The page is a redirect.') });
    if (s.autoSave) return { outcome: 'skipped', created: [], stop: false };
  }
  if (!data.sourceTitle) {
    if (s.autoSave) {
      logIt({ type: 'warn', tab: 'sync', wiki, title: data.title, message: t('No page on the source wiki is linked through Wikidata.') });
      return { outcome: 'skipped', created: [], stop: false };
    }
    const d = await wait({ kind: 'link', title: data.title, step: 'sync', input: '', working: false, error: '' });
    if (d === 'retry') return syncOne(title);
    logIt({ type: 'info', tab: 'sync', wiki, title: data.title, message: t('Skipped') });
    return { outcome: 'skipped', created: [], stop: d === 'stop' };
  }
  const deepMissing = deep.value && data.missing.length > 0;
  if (!data.add.length && !data.remove.length && !deepMissing) {
    logIt({ type: 'info', tab: 'sync', wiki, title: data.title, message: data.missing.length ? t('No change needed · {n} categories have no local page', { n: data.missing.length }) : t('No change needed') });
    return { outcome: 'unchanged', created: [], stop: false };
  }
  if (s.autoSave && boot.user && !deepMissing) {
    return { outcome: await saveSync(data.title, data.revid, data.text, data.add, data.remove, data.sourceTitle), created: [], stop: false };
  }
  const r: SyncReview = {
    kind: 'sync', data, deep: deep.value, diff: null, diffing: false, saving: false, error: '', outcome: 'skipped', created: [],
    add: data.add.map((name) => ({ name, on: true })),
    remove: data.remove.map((name) => ({ name, on: true })),
    extra: data.extra.map((name) => ({ name, on: false })),
    missing: data.missing.map((m) => ({ m, local: m.suggested, on: deep.value, state: 'idle', note: '' })),
  };
  const d = await wait(r);
  if (r.outcome === 'skipped') logIt({ type: 'info', tab: 'sync', wiki, title: data.title, message: t('Skipped') });
  return { outcome: r.outcome, created: r.created, stop: d === 'stop' };
}

async function addToPages(category: string, pages: string[], sourceTitle: string): Promise<Outcome> {
  const wiki = targetWiki.value!;
  let saved = 0;
  for (const page of pages) {
    if (!(await batch.gate())) break;
    batch.step(page);
    try {
      const ap = await applyOps(wiki, page, [{ op: 'add', name: category }]);
      if (!ap.applied.length) {
        logIt({ type: 'info', tab: 'sync', wiki, title: ap.title, message: t('Already in {category}', { category }) });
        continue;
      }
      const r = await saveText(wiki, ap.title, ap.text, ap.revid, { kind: 'catpopulate', source: sourceWiki.value!.dbname, sourceTitle, category, note: s.note });
      if (r.nochange) {
        logIt({ type: 'info', tab: 'sync', wiki, title: ap.title, message: t('No change needed') });
      } else {
        saved++;
        logIt({ type: 'success', tab: 'sync', wiki, title: r.title || ap.title, message: t('Added to {category}', { category }), revid: r.revid, add: [category] });
      }
    } catch (e) {
      logIt({ type: 'error', tab: 'sync', wiki, title: page, message: errText(e) });
    }
    await sleep(s.delay * 1000);
  }
  return saved ? 'saved' : 'unchanged';
}

async function populateOne(title: string): Promise<{ outcome: Outcome; stop: boolean }> {
  const wiki = targetWiki.value!;
  const data = await post<PopulateResult>('/api/cat/populate', { wiki: wiki.dbname, source: sourceWiki.value!.dbname, title, namespaces: s.namespaces });
  if (!data.sourceTitle) {
    if (s.autoSave) {
      logIt({ type: 'warn', tab: 'sync', wiki, title: data.title, message: t('No category on the source wiki is linked through Wikidata.') });
      return { outcome: 'skipped', stop: false };
    }
    const d = await wait({ kind: 'link', title: data.title, step: 'populate', input: '', working: false, error: '' });
    if (d === 'retry') return populateOne(title);
    return { outcome: 'skipped', stop: d === 'stop' };
  }
  if (!data.add.length) {
    logIt({ type: 'warn', tab: 'sync', wiki, title: data.title, message: t('No new pages to add.') });
    return { outcome: 'unchanged', stop: false };
  }
  if (s.autoSave && boot.user) {
    if (s.confirmOver && data.add.length > s.confirmOver && !(await confirm.value!.ask(t('{n} pages will be added to {category} without review. Continue?', { n: data.add.length, category: data.title })))) {
      return { outcome: 'skipped', stop: false };
    }
    return { outcome: await addToPages(data.title, data.add, data.sourceTitle), stop: false };
  }
  const r: PopulateReview = { kind: 'populate', data, pages: data.add.map((name) => ({ name, on: true })), filter: '', saving: false, error: '', outcome: 'skipped' };
  const d = await wait(r);
  if (r.outcome === 'skipped') logIt({ type: 'info', tab: 'sync', wiki, title: data.title, message: t('Skipped') });
  return { outcome: r.outcome, stop: d === 'stop' };
}

const RANK: Record<Outcome, number> = { error: 3, saved: 2, skipped: 1, unchanged: 0 };
const worse = (a: Outcome, b: Outcome): Outcome => (RANK[b] > RANK[a] ? b : a);

async function start() {
  if (!canStart.value) return;
  const queue = [...titles.value];
  const first = queue.length;
  if (s.autoSave && boot.user && s.confirmOver && queue.length > s.confirmOver && !(await confirm.value!.ask(t('{n} pages are queued and will be saved without review. Continue?', { n: queue.length })))) return;
  batch.begin(queue.length);
  for (let i = 0; i < queue.length; i++) {
    if (!(await batch.gate())) break;
    const title = queue[i];
    const created = i >= first;
    batch.step(title);
    let outcome: Outcome = 'unchanged';
    let stop = false;
    try {
      if (doSync.value && !created) {
        const r = await syncOne(title);
        outcome = r.outcome;
        stop = r.stop;
        if (doPopulate.value && r.created.length) {
          queue.push(...r.created);
          batch.grow(r.created.length);
        }
      }
      if (!stop && doPopulate.value) {
        if (created || isCategory(title)) {
          const p = await populateOne(title);
          outcome = worse(outcome, p.outcome);
          stop = p.stop;
        } else if (!doSync.value) {
          logIt({ type: 'warn', tab: 'sync', wiki: targetWiki.value!, title, message: t('Not a category; nothing to populate.') });
          outcome = 'skipped';
        }
      }
    } catch (e) {
      outcome = 'error';
      logIt({ type: 'error', tab: 'sync', wiki: targetWiki.value!, title, message: errText(e) });
    }
    batch.count(outcome);
    batch.advance();
    if (s.removeDone && outcome !== 'error' && !created) pagesText.value = removeLine(pagesText.value, title);
    if (stop) break;
    if (outcome === 'saved' && s.autoSave) await sleep(s.delay * 1000);
  }
  if (decide) close('stop');
  batch.end();
}

function stopAll() {
  batch.stop();
  if (decide) close('stop');
}

function syncOps(r: SyncReview, created: string[]): { ops: CatOp[]; add: string[]; remove: string[] } {
  const add = [...new Set([...r.add.filter((x) => x.on).map((x) => x.name), ...created])];
  const remove = [...r.remove, ...r.extra].filter((x) => x.on).map((x) => x.name);
  return { ops: [...remove.map((name) => ({ op: 'remove' as const, name })), ...add.map((name) => ({ op: 'add' as const, name }))], add, remove };
}

async function showChanges() {
  const r = review.value;
  if (!r || r.kind !== 'sync' || r.diffing) return;
  r.diffing = true;
  r.error = '';
  try {
    const planned = r.deep ? r.missing.filter((m) => m.on && m.local.trim()).map((m) => m.local.trim()) : [];
    const { ops } = syncOps(r, planned);
    if (!ops.length) {
      r.diff = '';
      return;
    }
    const ap = await applyOps(targetWiki.value!, r.data.title, ops);
    r.diff = (await post<{ html: string }>('/api/diff', { wiki: targetWiki.value!.dbname, title: ap.title, text: ap.text })).html;
  } catch (e) {
    r.error = errText(e);
  } finally {
    r.diffing = false;
  }
}

async function createMissing(r: SyncReview): Promise<string[]> {
  const wiki = targetWiki.value!;
  const created: string[] = [];
  for (const m of r.missing) {
    if (!m.on || !m.local.trim() || m.state === 'done') continue;
    m.state = 'working';
    try {
      const c = await post<Created>('/api/cat/create-category', { wiki: wiki.dbname, source: sourceWiki.value!.dbname, title: m.local.trim(), sourceCategory: m.m.sourceCategory, qid: m.m.qid });
      created.push(c.title);
      m.state = 'done';
      m.note = c.wikidata === 'failed'
        ? t('Created, but Wikidata was not updated: {why}', { why: c.wikidataError || '' })
        : c.wikidata === 'created' ? t('Created with a new Wikidata item') : t('Created and linked on Wikidata');
      logIt({ type: c.wikidata === 'failed' ? 'warn' : 'success', tab: 'sync', wiki, title: c.title, message: m.note, revid: c.revid });
    } catch (e) {
      m.state = 'failed';
      m.note = errText(e);
      logIt({ type: 'error', tab: 'sync', wiki, title: m.local.trim(), message: m.note });
    }
    await sleep(s.delay * 1000);
  }
  return created;
}

async function saveReview() {
  const r = review.value;
  if (!r || r.kind === 'link' || r.saving) return;
  r.saving = true;
  r.error = '';
  const wiki = targetWiki.value!;
  try {
    if (r.kind === 'sync') {
      const created = r.deep ? await createMissing(r) : [];
      r.created = created;
      const { ops, add, remove } = syncOps(r, created);
      if (!ops.length) {
        logIt({ type: 'info', tab: 'sync', wiki, title: r.data.title, message: t('No change needed') });
        r.outcome = created.length ? 'saved' : 'unchanged';
      } else {
        const ap = await applyOps(wiki, r.data.title, ops);
        const did = (kind: 'add' | 'remove', n: string) => ap.applied.some((o) => o.op === kind && o.name === n);
        r.outcome = await saveSync(ap.title, ap.revid, ap.text, add.filter((n) => did('add', n)), remove.filter((n) => did('remove', n)), r.data.sourceTitle!);
      }
    } else {
      r.outcome = await addToPages(r.data.title, r.pages.filter((p) => p.on).map((p) => p.name), r.data.sourceTitle!);
    }
    close('next');
  } catch (e) {
    r.error = errText(e);
    r.saving = false;
  }
}

function skipReview() {
  if (review.value) close('next');
}

async function link() {
  const r = review.value;
  if (!r || r.kind !== 'link' || r.working || !r.input.trim()) return;
  r.working = true;
  r.error = '';
  try {
    const res = await post<{ qid: string; title: string }>('/api/cat/link', { wiki: targetWiki.value!.dbname, source: sourceWiki.value!.dbname, title: r.title, target: r.input.trim() });
    logIt({ type: 'success', tab: 'sync', wiki: targetWiki.value!, title: res.title, message: t('Linked to {qid} on Wikidata', { qid: res.qid }) });
    close('retry');
  } catch (e) {
    r.error = errText(e);
    r.working = false;
  }
}

const filteredPages = computed(() => {
  const r = review.value;
  if (!r || r.kind !== 'populate') return [];
  const q = r.filter.trim().toLowerCase();
  return q ? r.pages.filter((p) => p.name.toLowerCase().includes(q)) : r.pages;
});
function setAll(on: boolean | null) {
  for (const p of filteredPages.value) p.on = on === null ? !p.on : on;
}

useShortcuts({ s: () => void saveReview(), k: () => skipReview(), p: () => void showChanges() }, () => !!review.value);
const step = computed(() => (batch.state.running ? 3 : titles.value.length ? 2 : batch.state.total ? 4 : 1));
function act(e: Event, fn: (v: string) => void) {
  const el = e.target as HTMLSelectElement;
  const v = el.value;
  el.value = '';
  if (v) fn(v);
}
</script>

<template>
  <div class="wi-cat-sync">
    <p class="wi-lead">{{ t('Gives local pages the categories their counterpart on the source wiki has, matched through Wikidata. It can also create missing categories and fill local categories from the source category.') }}</p>

    <ZSteps :step="step" class="wi-cat-steps" />
    <h3 class="wi-cat-h">{{ t('Pages') }}</h3>
    <PageListPicker :wiki="target" @add="addTitles" />
    <ZField :label="t('Pages to work on')">
      <textarea v-model="pagesText" class="form-control" rows="7" :disabled="batch.state.running" spellcheck="false"></textarea>
      <template #help>{{ t('One page title per line') }} · {{ t('{n} pages', { n: titles.length }) }}</template>
    </ZField>
    <div class="wi-actions">
      <select class="form-select wi-cat-auto" :disabled="!titles.length" :aria-label="t('Sort')" @change="act($event, sortList)">
        <option value="">{{ t('Sort') }}</option>
        <option v-for="o in sortItems" :key="o.value" :value="o.value">{{ o.label }}</option>
      </select>
      <select class="form-select wi-cat-auto" :disabled="!titles.length && backup === null" :aria-label="t('Convert')" @change="act($event, convert)">
        <option value="">{{ t('Convert') }}</option>
        <option v-for="o in convertItems" :key="o.value" :value="o.value" :disabled="o.disabled">{{ o.label }}</option>
      </select>
      <button type="button" class="btn btn-ghost-danger" :disabled="!pagesText || batch.state.running" @click="pagesText = ''"><i class="ti ti-trash me-1"></i>{{ t('Clear') }}</button>
    </div>

    <h3 class="wi-cat-h">{{ t('What to do') }}</h3>
    <div class="wi-grid-2">
      <ZField :label="t('Mode')">
        <select v-model="s.mode" class="form-select" :disabled="batch.state.running">
          <option v-for="o in modeItems" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
      </ZField>
      <ZField v-if="deep" :label="t('Translate new category names with')">
        <select v-model="s.engine" class="form-select" :disabled="batch.state.running">
          <option v-for="o in engineItems" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
      </ZField>
    </div>
    <ZField :label="t('Options')" :disabled="batch.state.running">
      <label class="form-check"><input v-model="s.hidden" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Include hidden categories of the source page') }}</span></label>
      <label class="form-check"><input v-model="s.remove" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Remove local categories that the source page does not have') }}</span></label>
      <label class="form-check"><input v-model="s.follow" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Follow redirects') }}</span></label>
      <label class="form-check"><input v-model="s.autoSave" class="form-check-input" type="checkbox" :disabled="!boot.user" /><span class="form-check-label">{{ t("Save automatically when there's nothing to review") }}<span v-if="!boot.user" class="form-hint d-block">{{ t('needs login') }}</span></span></label>
      <label class="form-check"><input v-model="s.removeDone" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Remove finished pages from the list') }}</span></label>
    </ZField>
    <ZField v-if="doPopulate" :label="t('Namespaces to populate')" :disabled="batch.state.running">
      <div class="wi-cat-ns">
        <label v-for="n in namespaces" :key="n.id" class="form-check form-check-inline"><input class="form-check-input" type="checkbox" :checked="s.namespaces.includes(n.id)" @change="toggleNs(n.id, ($event.target as HTMLInputElement).checked)" /><span class="form-check-label">{{ n.name || t('(Main)') }}</span></label>
      </div>
    </ZField>

    <SettingsPanel :handle="settings" name="sync">
      <div class="wi-grid-2">
        <ZField :label="t('Always add these categories')" :help="t('One per line')">
          <textarea v-model="s.add" class="form-control" rows="2" spellcheck="false"></textarea>
        </ZField>
        <ZField :label="t('Always remove these categories')" :help="t('One per line')">
          <textarea v-model="s.drop" class="form-control" rows="2" spellcheck="false"></textarea>
        </ZField>
      </div>
      <ZField :label="t('Skip categories matching')" :help="t('A regular expression; matching categories are never added or removed.')">
        <input v-model="s.skip" class="form-control" spellcheck="false" />
      </ZField>
    </SettingsPanel>

    <div class="wi-actions">
      <button type="button" class="btn btn-primary" :disabled="!canStart" @click="start"><i class="ti ti-player-play me-1"></i>{{ t('Start') }}</button>
    </div>
    <p v-if="!targetWiki || !sourceWiki" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a target wiki and a source wiki to start.') }}</span></p>
    <BatchBar :batch="batch" />
    <ConfirmDialog ref="confirm" />

    <section v-if="review" class="wi-review">
      <template v-if="review.kind === 'link'">
        <h2><a :href="pageUrl(targetWiki!, review.title)" target="_blank" rel="noopener">{{ review.title }}</a></h2>
        <div class="alert alert-warning">{{ t('This page is not linked to a page on the source wiki through Wikidata.') }}</div>
        <ZField :label="t('Wikidata item or source page title')" :help="t('For example Q42, or the title of the page on {wiki}', { wiki: source })" :error="review.error">
          <div class="wi-missing-row">
            <input v-model="review.input" class="form-control" :class="{ 'is-invalid': !!review.error }" spellcheck="false" @keydown.enter="link" />
            <button v-if="boot.user" type="button" class="btn btn-primary" :disabled="review.working || !review.input.trim()" @click="link"><i class="ti ti-link me-1"></i>{{ review.working ? t('Linking…') : t('Link and retry') }}</button>
          </div>
        </ZField>
      </template>

      <template v-else-if="review.kind === 'sync'">
        <h2>
          <a :href="pageUrl(targetWiki!, review.data.title)" target="_blank" rel="noopener">{{ review.data.title }}</a>
          <span class="wi-hint"> ← <a :href="pageUrl(sourceWiki!, review.data.sourceTitle!)" target="_blank" rel="noopener">{{ source }}: {{ review.data.sourceTitle }}</a></span>
        </h2>
        <p v-if="review.data.redirect" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('The page is a redirect.') }}</span></p>
        <div class="wi-grid-2">
          <ZField>
            <template #label><i class="ti ti-plus text-success me-1"></i>{{ t('Add') }} ({{ review.add.filter((x) => x.on).length }})</template>
            <p v-if="!review.add.length" class="wi-hint">{{ t('Nothing to add.') }}</p>
            <label v-for="x in review.add" :key="x.name" class="form-check"><input v-model="x.on" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ x.name }}</span></label>
          </ZField>
          <ZField>
            <template #label><i class="ti ti-minus text-danger me-1"></i>{{ t('Remove') }} ({{ [...review.remove, ...review.extra].filter((x) => x.on).length }})</template>
            <p v-if="!review.remove.length && !review.extra.length" class="wi-hint">{{ t('Nothing to remove.') }}</p>
            <label v-for="x in review.remove" :key="x.name" class="form-check"><input v-model="x.on" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ x.name }}</span></label>
            <template v-if="review.extra.length">
              <p class="wi-hint">{{ t('Local categories with no match on the source page:') }}</p>
              <label v-for="x in review.extra" :key="x.name" class="form-check"><input v-model="x.on" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ x.name }}</span></label>
            </template>
          </ZField>
        </div>
        <template v-if="review.data.existing.length">
          <h3 class="wi-cat-h">{{ t('Already present') }}</h3>
          <div class="wi-chips"><span v-for="c in review.data.existing" :key="c" class="badge bg-secondary-lt">{{ c }}</span></div>
        </template>
        <template v-if="review.missing.length">
          <h3 class="wi-cat-h">{{ review.deep ? t('Create missing categories') : t('No local category yet') }}</h3>
          <ul v-if="review.deep" class="wi-missing">
            <li v-for="m in review.missing" :key="m.m.sourceCategory">
              <ZField :error="m.state === 'failed' ? m.note : null">
                <template #label>
                  <a :href="pageUrl(sourceWiki!, m.m.sourceCategory)" target="_blank" rel="noopener">{{ m.m.sourceCategory }}</a>
                  <span class="wi-hint"> · {{ m.m.qid || t('no Wikidata item') }}</span>
                </template>
                <div class="wi-missing-row">
                  <input v-model="m.on" class="form-check-input wi-cat-tick" type="checkbox" :disabled="m.state === 'done'" :aria-label="t('Create')" />
                  <input v-model="m.local" class="form-control" :class="{ 'is-invalid': m.state === 'failed', 'is-valid': m.state === 'done' }" :aria-label="t('Local title')" :disabled="!m.on || m.state === 'done'" spellcheck="false" />
                </div>
                <template v-if="m.state === 'done' && m.note" #help><span class="text-success">{{ m.note }}</span></template>
              </ZField>
            </li>
          </ul>
          <div v-else class="wi-chips"><span v-for="m in review.missing" :key="m.m.sourceCategory" class="badge bg-yellow-lt">{{ m.m.sourceCategory }}</span></div>
        </template>
        <template v-if="review.diff !== null">
          <h3 class="wi-cat-h">{{ t('Show changes') }}</h3>
          <DiffTable v-if="review.diff" :html="review.diff" />
          <p v-else class="wi-hint">{{ t('No change needed') }}</p>
        </template>
      </template>

      <template v-else>
        <h2>
          <a :href="pageUrl(targetWiki!, review.data.title)" target="_blank" rel="noopener">{{ review.data.title }}</a>
          <span class="wi-hint"> ← <a :href="pageUrl(sourceWiki!, review.data.sourceTitle!)" target="_blank" rel="noopener">{{ source }}: {{ review.data.sourceTitle }}</a></span>
        </h2>
        <p v-if="review.data.truncated" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('The source category is very large; only part of it was read.') }}</span></p>
        <ZField>
          <template #label>{{ t('Pages to add') }} ({{ review.pages.filter((p) => p.on).length }} / {{ review.pages.length }})</template>
          <div class="wi-actions">
            <input v-model="review.filter" type="search" class="form-control wi-cat-auto" :placeholder="t('Filter')" :aria-label="t('Filter')" />
            <button type="button" class="btn btn-sm" @click="setAll(true)">{{ t('Select all') }}</button>
            <button type="button" class="btn btn-sm" @click="setAll(false)">{{ t('Select none') }}</button>
            <button type="button" class="btn btn-sm" @click="setAll(null)">{{ t('Invert') }}</button>
          </div>
          <div class="wi-cat-pick">
            <label v-for="p in filteredPages" :key="p.name" class="form-check"><input v-model="p.on" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ p.name }}</span></label>
          </div>
        </ZField>
        <template v-if="review.data.present.length">
          <h3 class="wi-cat-h">{{ t('Already in the category') }} ({{ review.data.present.length }})</h3>
          <div class="wi-chips"><span v-for="c in review.data.present" :key="c" class="badge bg-secondary-lt">{{ c }}</span></div>
        </template>
      </template>

      <p v-if="review.error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ review.error }}</span></p>
      <div class="wi-cat-sticky wi-actions">
        <template v-if="review.kind !== 'link'">
          <button v-if="boot.user" type="button" class="btn btn-primary" :disabled="review.saving" title="Alt+Shift+S" @click="saveReview"><i class="ti ti-check me-1"></i>{{ review.saving ? t('Saving…') : t('Save and next') }}</button>
          <button v-if="review.kind === 'sync'" type="button" class="btn" :disabled="review.diffing" title="Alt+Shift+P" @click="showChanges"><i class="ti ti-eye me-1"></i>{{ review.diffing ? t('Loading…') : t('Show changes') }}</button>
        </template>
        <button type="button" class="btn btn-ghost-secondary" title="Alt+Shift+K" @click="skipReview"><i class="ti ti-x me-1"></i>{{ t('Skip') }}</button>
        <button type="button" class="btn btn-ghost-danger" @click="stopAll"><i class="ti ti-player-stop me-1"></i>{{ t('Stop') }}</button>
        <span class="wi-hint">{{ t('Shortcuts: Alt+Shift+S save, Alt+Shift+K skip, Alt+Shift+P show changes') }}</span>
      </div>
      <LoginCard v-if="!boot.user" :what="t('Log in to save changes.')" />
    </section>
  </div>
</template>

<style scoped>
.wi-cat-h { margin: 1.25rem 0 0.5rem; font-size: 1rem; font-weight: 650; }
.wi-cat-auto { flex: 1 1 10rem; width: auto; min-width: 0; }
.wi-cat-ns { display: flex; flex-wrap: wrap; gap: 0.25rem 1rem; }
.wi-cat-tick { flex: none; margin: 0.6rem 0 0; }
.wi-cat-pick { max-height: 360px; overflow-y: auto; border: 1px solid var(--z-border); border-radius: 8px; padding: 0.5rem 0.75rem; }
.wi-cat-sticky { position: sticky; bottom: 0; z-index: 2; background-color: var(--z-surface); border-top: 1px solid var(--z-border); padding: 0.5rem 0; }
</style>
