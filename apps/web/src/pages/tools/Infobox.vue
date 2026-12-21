<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { boot, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { usePrefill } from '@/lib/prefill';
import { diffUrl, pageUrl, target, targetWiki } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import LoginCard from '@/components/LoginCard.vue';
import PageListPicker from '@/components/PageListPicker.vue';
import ZField from '@/components/z/ZField.vue';
import ZFold from '@/components/z/ZFold.vue';
import RunBar from '@/components/batchmove/RunBar.vue';
import { useRunner } from '@/components/batchmove/runner';
import MappingEditor from '@/components/infobox/MappingEditor.vue';
import { countFields, readMapping, writeMapping, type Mapping } from '@/components/infobox/mapping';

type Tab = 'fill' | 'mapping';
type Status = 'ok' | 'nothing' | 'noinfobox' | 'noitem';
interface Change { param: string; from: string; to: string; property: string; template?: string; note?: string }
interface Skip { param: string; property: string; reason: 'filled' | 'novalue' | 'nolabel' | 'unsupported'; note?: string }
interface Proposal { title: string; revid: number; status: Status; qid: string | null; template: string; mapped: string; changes: Change[]; skipped: Skip[] }
interface Pick extends Change { pick: boolean; value: string }
interface Row { asked: string; p: Proposal | null; picks: Pick[]; error: string; state: 'idle' | 'saving' | 'saved' | 'failed'; diff: string | null; diffing: boolean; open: boolean }
interface LogLine { ok: boolean; title: string; text: string; revid: number | null }
interface Settings { delay: number; note: string }

const KEY = 'wi-settings:infobox';
const s = reactive<Settings>({ delay: 5, note: '', ...readStore<Partial<Settings>>(KEY, {}) });
watch(s, (v) => writeStore(KEY, v), { deep: true });

const tab = ref<Tab>('fill');
const mapping = ref<Mapping>(readMapping(target.value));
watch(target, (w) => { mapping.value = readMapping(w); rows.value = []; });
watch(mapping, (m) => writeMapping(target.value, m), { deep: true });
const mapped = computed(() => Object.keys(mapping.value).length);
const fields = computed(() => countFields(mapping.value));
if (!mapped.value) tab.value = 'mapping';

const pre = usePrefill();
const listText = ref(pre.title || '');
const rows = ref<Row[]>([]);
const error = ref('');
const loading = reactive({ on: false, done: 0, total: 0, stop: false });
const log = ref<LogLine[]>([]);
const { run, progress, pause, resume, stop, each } = useRunner();

const STATUS: Record<Status | 'error', [string, string, string]> = {
  ok: ['bg-green-lt', 'circle-check', 'Values found'],
  nothing: ['bg-secondary-lt', 'circle-minus', 'Nothing to fill'],
  noinfobox: ['bg-yellow-lt', 'template-off', 'No mapped infobox'],
  noitem: ['bg-yellow-lt', 'unlink', 'No Wikidata item'],
  error: ['bg-red-lt', 'alert-circle', 'Error'],
};
const SKIP: Record<Skip['reason'], string> = { filled: 'Already filled', novalue: 'No value on Wikidata', nolabel: 'No label in this language', unsupported: 'Format does not fit' };

const listTitles = computed(() => [...new Set(listText.value.split('\n').map((x) => x.replace(/_/g, ' ').trim()).filter(Boolean))]);
const chosen = (r: Row) => r.picks.filter((x) => x.pick && x.value.trim());
const ready = computed(() => rows.value.filter((r) => r.p?.status === 'ok' && r.state !== 'saved' && chosen(r).length));
const counts = computed(() => ({
  ok: rows.value.filter((r) => r.p?.status === 'ok').length,
  values: rows.value.reduce((n, r) => n + chosen(r).length, 0),
}));
const wikiUrl = (title: string) => (targetWiki.value ? pageUrl(targetWiki.value, title) : '#');
const diffLink = (revid: number) => (targetWiki.value ? diffUrl(targetWiki.value, revid) : '#');
const statusOf = (r: Row) => STATUS[r.error && !r.p ? 'error' : r.p?.status || 'error'];

function addTitles(list: string[], replace: boolean) {
  listText.value = [...new Set([...(replace ? [] : listTitles.value), ...list])].join('\n');
}

async function check() {
  error.value = '';
  if (!target.value) { error.value = t('Choose a wiki first.'); return; }
  if (!mapped.value) { error.value = t('Set up the mapping first.'); tab.value = 'mapping'; return; }
  const list = listTitles.value.slice(0, 1000);
  if (!list.length) { error.value = t('Give at least one title.'); return; }
  rows.value = [];
  Object.assign(loading, { on: true, done: 0, total: list.length, stop: false });
  try {
    for (const title of list) {
      if (loading.stop) break;
      const row: Row = { asked: title, p: null, picks: [], error: '', state: 'idle', diff: null, diffing: false, open: list.length === 1 };
      try {
        const p = await post<Proposal>('/api/infobox/propose', { wiki: target.value, title, mapping: mapping.value });
        row.p = p;
        row.picks = p.changes.map((c) => ({ ...c, pick: true, value: c.to }));
        if (p.status === 'ok' && rows.value.filter((r) => r.p?.status === 'ok').length < 3) row.open = true;
      } catch (e) {
        row.error = errText(e);
      }
      rows.value.push(row);
      loading.done++;
    }
  } finally {
    loading.on = false;
  }
}

function payload(r: Row) {
  return chosen(r).map((x) => ({ param: x.param, to: x.value.trim(), template: x.template }));
}

async function showDiff(r: Row) {
  if (!r.p) return;
  if (r.diff !== null) { r.diff = null; return; }
  r.diffing = true;
  try {
    const d = await post<{ html: string }>('/api/infobox/diff', { wiki: target.value, title: r.p.title, changes: payload(r) });
    r.diff = d.html;
  } catch (e) {
    r.error = errText(e);
  } finally {
    r.diffing = false;
  }
}

async function saveRow(r: Row): Promise<boolean> {
  if (!r.p?.qid) return false;
  r.state = 'saving';
  r.error = '';
  try {
    const x = await post<{ title: string; revid: number | null; nochange: boolean; changes: number }>('/api/infobox/save', {
      wiki: target.value, title: r.p.title, baseRevid: r.p.revid, qid: r.p.qid, note: s.note, changes: payload(r),
    });
    r.state = 'saved';
    log.value.unshift({ ok: true, title: x.title, text: x.nochange ? t('No change') : t('{n} values added', { n: x.changes }), revid: x.nochange ? null : x.revid });
    return !x.nochange;
  } catch (e) {
    r.state = 'failed';
    r.error = errText(e);
    log.value.unshift({ ok: false, title: r.p.title, text: r.error, revid: null });
    return false;
  }
}

async function saveAll() {
  const queue = [...ready.value];
  if (!queue.length) return;
  if (!window.confirm(t('Save {n} pages on {wiki}?', { n: queue.length, wiki: target.value }))) return;
  await each(queue, () => s.delay, (r) => r.p!.title, saveRow);
}

async function saveOne(r: Row) {
  if (!window.confirm(t('Save {n} pages on {wiki}?', { n: 1, wiki: target.value }))) return;
  await each([r], () => 0, (x) => x.p!.title, saveRow);
}

function setAll(v: boolean) { for (const r of rows.value) if (r.state !== 'saved') for (const x of r.picks) x.pick = v; }
</script>

<template>
  <div class="wi-tool wi-infobox">
    <div class="card wi-ib-tabs">
      <div class="card-header">
        <ul class="nav nav-tabs card-header-tabs" role="tablist">
          <li class="nav-item">
            <button type="button" class="nav-link" :class="{ active: tab === 'fill' }" role="tab" :aria-selected="tab === 'fill'" @click="tab = 'fill'"><i class="ti ti-table-plus me-1"></i>{{ t('Fill') }}</button>
          </li>
          <li class="nav-item">
            <button type="button" class="nav-link" :class="{ active: tab === 'mapping' }" role="tab" :aria-selected="tab === 'mapping'" @click="tab = 'mapping'">
              <i class="ti ti-arrows-exchange me-1"></i>{{ t('Mapping') }}
              <span class="badge ms-1" :class="mapped ? 'bg-blue-lt' : 'bg-yellow-lt'">{{ mapped ? t('{n} templates', { n: mapped }) : t('empty') }}</span>
            </button>
          </li>
        </ul>
      </div>
    </div>

    <div v-if="!target" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a wiki first.') }}</span></div>

    <div v-if="tab === 'mapping'" class="card">
      <div class="card-header"><h3 class="card-title"><i class="ti ti-arrows-exchange me-1"></i>{{ t('Parameter → Wikidata property') }}</h3></div>
      <div class="card-body">
        <MappingEditor v-if="target" v-model="mapping" :wiki="target" />
      </div>
    </div>

    <div v-else class="row g-3">
      <div class="col-12 col-xl-4 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-list-search me-1"></i>{{ t('Pages') }}</h3></div>
          <div class="card-body">
            <p class="wi-ib-sum">
              <span class="badge" :class="mapped ? 'bg-blue-lt' : 'bg-yellow-lt'"><i class="ti ti-arrows-exchange me-1"></i>{{ t('{n} templates', { n: mapped }) }} · {{ t('{n} parameters', { n: fields }) }}</span>
              <button type="button" class="btn btn-sm btn-ghost-primary" @click="tab = 'mapping'">{{ t('Edit') }}</button>
            </p>
            <ZFold :title="t('Page list')" icon="list">
              <PageListPicker v-if="target" :wiki="target" @add="addTitles($event, false)" @replace="addTitles($event, true)" />
            </ZFold>
            <ZField :label="t('Titles')" :help="t('One title per line. Only empty or missing parameters are filled; filled ones are never changed.')">
              <textarea v-model="listText" class="form-control" rows="7"></textarea>
            </ZField>
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="loading.on || run.running || !listTitles.length || !target" @click="check"><i class="ti ti-search me-1"></i>{{ t('Check {n} pages', { n: listTitles.length }) }}</button>
              <button v-if="loading.on" type="button" class="btn btn-outline-danger" @click="loading.stop = true"><i class="ti ti-player-stop me-1"></i>{{ t('Stop') }}</button>
            </div>
            <div v-if="loading.on && loading.total" class="progress wi-progress" role="progressbar" :aria-label="t('Progress')"><div class="progress-bar" :style="{ width: Math.round(loading.done / loading.total * 100) + '%' }"></div></div>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-settings me-1"></i>{{ t('Saving') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Edit summary note')" :help="t('Added after the automatic summary.')">
              <input v-model="s.note" class="form-control" maxlength="200" />
            </ZField>
            <ZField :label="t('Delay between edits (seconds)')">
              <input v-model.number="s.delay" class="form-control" type="number" min="0" max="120" />
            </ZField>
          </div>
        </div>
      </div>

      <div class="col-12 col-xl-8 wi-col">
        <div v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-checklist me-1"></i>{{ t('Review') }}</h3></div>
          <div v-if="!rows.length" class="card-body text-secondary">{{ loading.on ? t('Loading…') : t('Give pages and check them.') }}</div>
          <template v-else>
            <div class="card-body wi-ib-bar">
              <span class="badge bg-blue-lt">{{ t('{n} pages', { n: rows.length }) }}</span>
              <span class="badge bg-green-lt"><i class="ti ti-circle-check me-1"></i>{{ t('{n} with values', { n: counts.ok }) }}</span>
              <span class="badge bg-yellow-lt">{{ t('{n} selected', { n: counts.values }) }}</span>
              <button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="run.running" @click="setAll(true)">{{ t('Select all') }}</button>
              <button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="run.running" @click="setAll(false)">{{ t('Select none') }}</button>
            </div>
            <div class="wi-ib-pages">
              <section v-for="r in rows" :key="r.asked" class="wi-ib-page" :class="`is-${r.state}`">
                <button type="button" class="wi-ib-head" :aria-expanded="r.open" @click="r.open = !r.open">
                  <span class="wi-ib-title">{{ r.p?.title || r.asked }}</span>
                  <span class="badge" :class="statusOf(r)[0]"><i :class="`ti ti-${statusOf(r)[1]} me-1`"></i>{{ t(statusOf(r)[2]) }}</span>
                  <span v-if="r.picks.length" class="badge bg-blue-lt">{{ t('{n} of {total}', { n: chosen(r).length, total: r.picks.length }) }}</span>
                  <span v-if="r.state === 'saving'" class="badge bg-blue-lt"><i class="ti ti-loader me-1"></i>{{ t('Saving…') }}</span>
                  <span v-else-if="r.state === 'saved'" class="badge bg-green-lt"><i class="ti ti-check me-1"></i>{{ t('Saved') }}</span>
                  <span v-else-if="r.state === 'failed'" class="badge bg-red-lt"><i class="ti ti-x me-1"></i>{{ t('Failed') }}</span>
                  <i :class="r.open ? 'ti ti-chevron-up' : 'ti ti-chevron-down'" class="ms-auto" aria-hidden="true"></i>
                </button>
                <div v-if="r.open" class="wi-ib-body">
                  <div v-if="r.error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ r.error }}</span></div>
                  <p v-if="r.p" class="wi-ib-meta">
                    <a :href="wikiUrl(r.p.title)" target="_blank" rel="noopener"><i class="ti ti-external-link me-1"></i>{{ t('Page') }}</a>
                    <a v-if="r.p.qid" :href="`https://www.wikidata.org/wiki/${r.p.qid}`" target="_blank" rel="noopener"><i class="ti ti-database me-1"></i>{{ r.p.qid }}</a>
                    <span v-if="r.p.template"><i class="ti ti-template me-1"></i>{{ r.p.template }}<template v-if="r.p.mapped && r.p.mapped !== r.p.template"> → {{ r.p.mapped }}</template></span>
                  </p>
                  <div v-if="r.picks.length" class="table-responsive">
                    <table class="table card-table table-vcenter wi-ib-table">
                      <thead>
                        <tr><th class="w-1"></th><th>{{ t('Parameter') }}</th><th>{{ t('Now') }}</th><th>{{ t('New value') }}</th><th>{{ t('Property') }}</th></tr>
                      </thead>
                      <tbody>
                        <tr v-for="x in r.picks" :key="x.param">
                          <td><input v-model="x.pick" class="form-check-input" type="checkbox" :disabled="run.running || r.state === 'saved'" :aria-label="x.param" @change="r.diff = null" /></td>
                          <td><code>{{ x.param }}</code></td>
                          <td class="wi-ib-now"><del v-if="x.from">{{ x.from }}</del><span v-else class="text-secondary">{{ t('empty') }}</span></td>
                          <td class="wi-ib-new">
                            <input v-model="x.value" class="form-control form-control-sm" :disabled="r.state === 'saved'" :aria-label="t('New value for {name}', { name: x.param })" @change="r.diff = null" />
                            <div v-if="x.note" class="small text-secondary"><i class="ti ti-info-circle me-1"></i>{{ x.note }}</div>
                          </td>
                          <td><a :href="`https://www.wikidata.org/wiki/Property:${x.property}`" target="_blank" rel="noopener" class="wi-mono">{{ x.property }}</a></td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <ul v-if="r.p?.skipped.length" class="wi-ib-skips">
                    <li v-for="k in r.p.skipped" :key="k.param"><code>{{ k.param }}</code> <span class="text-secondary">· {{ k.property }} · {{ t(SKIP[k.reason]) }}<template v-if="k.note"> ({{ k.note }})</template></span></li>
                  </ul>
                  <div v-if="r.p?.status === 'ok'" class="wi-actions">
                    <button type="button" class="btn btn-sm" :disabled="r.diffing || !chosen(r).length" @click="showDiff(r)"><i class="ti ti-file-diff me-1"></i>{{ r.diff !== null ? t('Hide diff') : t('Diff') }}</button>
                    <button type="button" class="btn btn-sm" :disabled="!boot.user || run.running || r.state === 'saved' || !chosen(r).length" @click="saveOne(r)"><i class="ti ti-device-floppy me-1"></i>{{ t('Save this page') }}</button>
                  </div>
                  <DiffTable v-if="r.diff" :html="r.diff" />
                  <p v-else-if="r.diff === ''" class="text-secondary">{{ t('No change') }}</p>
                </div>
              </section>
            </div>
            <div class="card-body">
              <LoginCard v-if="!boot.user" :what="t('Log in to save the changes.')" />
              <div class="wi-actions">
                <button type="button" class="btn btn-primary" :disabled="!boot.user || run.running || !ready.length" @click="saveAll"><i class="ti ti-device-floppy me-1"></i>{{ t('Save {n} pages', { n: ready.length }) }}</button>
              </div>
              <RunBar :run="run" :progress="progress" @pause="pause" @resume="resume" @stop="stop" />
            </div>
          </template>
        </div>

        <div v-if="log.length" class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-history me-1"></i>{{ t('Log') }}</h3></div>
          <div class="card-body">
            <ul class="wi-log">
              <li v-for="(x, i) in log.slice(0, 300)" :key="i" :class="x.ok ? 'is-saved' : 'is-error'">
                <a :href="wikiUrl(x.title)" target="_blank" rel="noopener">{{ x.title }}</a> — {{ x.text }}
                <a v-if="x.revid" :href="diffLink(x.revid)" target="_blank" rel="noopener" class="ms-1">{{ t('diff') }}</a>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-ib-tabs { margin-bottom: 1rem; }
.wi-ib-sum { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.wi-ib-bar { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; padding-top: .75rem; padding-bottom: .75rem; }
.wi-ib-pages { max-height: 70vh; overflow: auto; border-top: 1px solid var(--z-border, #dde1e6); }
.wi-ib-page { border-bottom: 1px solid var(--z-border, #dde1e6); }
.wi-ib-page.is-saved { background: var(--wm-tint, transparent); }
.wi-ib-head { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; width: 100%; min-height: 44px; padding: .625rem 1rem; border: 0; background: none; color: inherit; text-align: start; font: inherit; cursor: pointer; }
.wi-ib-head:focus-visible { outline: 2px solid var(--wm-blue, #36c); outline-offset: -2px; }
.wi-ib-title { font-weight: 600; overflow-wrap: anywhere; }
.wi-ib-body { padding: 0 1rem 1rem; }
.wi-ib-meta { display: flex; flex-wrap: wrap; gap: 1rem; font-size: .875rem; }
.wi-ib-table td { vertical-align: top; }
.wi-ib-now, .wi-ib-new { overflow-wrap: anywhere; min-width: 7rem; }
.wi-ib-new { min-width: 12rem; }
.wi-ib-skips { margin: .5rem 0; padding-left: 1.25rem; font-size: .875rem; }
.wi-infobox del { background: #feeec8; color: #202122; text-decoration: none; }
</style>
