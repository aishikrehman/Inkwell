<script setup lang="ts">
import { computed, ref } from 'vue';
import { boot, post } from '@/lib/api';
import { errText, lang, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { usePrefill } from '@/lib/prefill';
import LoginCard from '@/components/LoginCard.vue';
import ZModal from '@/components/z/ZModal.vue';
import ActionLog from '@/components/wdmerge/ActionLog.vue';
import BatchControls from '@/components/wdmerge/BatchControls.vue';
import ItemCard from '@/components/wdmerge/ItemCard.vue';
import {
  blocking, itemUrl, normQid, parsePairs, PROBLEM_TEXT, useBatch, useStored, wdDiffUrl,
  type LogEntry, type MergeCheck, type MergeResult,
} from '@/components/wdmerge/shared';

type Mode = 'single' | 'batch';
type RowState = 'new' | 'checking' | 'ready' | 'blocked' | 'merging' | 'done' | 'error' | 'skipped';
interface Row { a: string; b: string; keep: string; on: boolean; state: RowState; check: MergeCheck | null; message: string; revid: number | null }

const mode = ref<Mode>(readStore<Mode>('wi-wdmerge-mode', 'single'));
const setMode = (m: Mode) => { mode.value = m; writeStore('wi-wdmerge-mode', m); };
const opts = useStored('wi-settings:wdmerge', { ignoreDescriptions: false, ignoreSitelinks: false, redirect: true, delay: 5, note: '' });

const langs = computed(() => [...new Set([lang.value, 'en'])]);
const log = ref<LogEntry[]>([]);
const note = (type: LogEntry['type'], text: string, href?: string) => { log.value.unshift({ at: Date.now(), type, text, href }); };

const pre = usePrefill().ids.filter((x) => x.startsWith('Q'));
const qa = ref(pre[0] || '');
const qb = ref(pre[1] || '');
const loading = ref(false);
const error = ref('');
const check = ref<MergeCheck | null>(null);
const keep = ref('');
const confirmOpen = ref(false);
const merging = ref(false);
const done = ref<MergeResult | null>(null);

const away = computed(() => (check.value ? (keep.value === check.value.a.id ? check.value.b.id : check.value.a.id) : ''));
const conflictSites = computed(() => new Set(check.value?.sitelinkConflicts.map((c) => c.site) || []));
const sharedSites = computed(() => new Set(check.value?.sharedSitelinks || []));
const blockers = computed(() => (check.value ? blocking(check.value.problems, opts) : []));
const warnings = computed(() => (check.value ? check.value.problems.filter((p) => !blockers.value.includes(p)) : []));

function swap() {
  const x = qa.value;
  qa.value = qb.value;
  qb.value = x;
}

async function compare() {
  const a = normQid(qa.value);
  const b = normQid(qb.value);
  error.value = '';
  done.value = null;
  if (!a || !b) { error.value = t('Give two Q-ids.'); return; }
  if (a === b) { error.value = t('Give two different items.'); return; }
  loading.value = true;
  try {
    check.value = await post<MergeCheck>('/api/wdmerge/check', { a, b, lang: lang.value });
    keep.value = check.value.keep;
  } catch (e) {
    error.value = errText(e);
    check.value = null;
  } finally {
    loading.value = false;
  }
}

async function mergeOne(from: string, to: string): Promise<MergeResult> {
  return post<MergeResult>('/api/wdmerge/merge', { from, to, ignoreDescriptions: opts.ignoreDescriptions, ignoreSitelinks: opts.ignoreSitelinks, redirect: opts.redirect, note: opts.note });
}

async function mergeSingle() {
  confirmOpen.value = false;
  if (!check.value || blockers.value.length) return;
  merging.value = true;
  error.value = '';
  const from = away.value;
  const to = keep.value;
  try {
    done.value = await mergeOne(from, to);
    note('success', t('{from} merged into {to}', { from, to }) + (done.value.redirected ? '' : ` · ${t('no redirect')}`), done.value.revid ? wdDiffUrl(done.value.revid) : itemUrl(to));
  } catch (e) {
    error.value = errText(e);
    note('error', `${from} → ${to}: ${errText(e)}`);
  } finally {
    merging.value = false;
  }
}

const pairsText = ref('');
const rows = ref<Row[]>([]);
const badLines = ref<string[]>([]);
const batch = useBatch();
const batchConfirm = ref(false);
const chosen = computed(() => rows.value.filter((r) => r.on && r.state === 'ready'));

function rowBlockers(r: Row): string[] {
  return r.check ? blocking(r.check.problems, opts) : [];
}

function settle(r: Row) {
  if (!r.check) return;
  const b = rowBlockers(r);
  r.state = b.length ? 'blocked' : 'ready';
  r.on = !b.length;
  r.message = r.check.problems.map((p) => t(PROBLEM_TEXT[p] || p)).join(' · ');
}

async function checkAll() {
  const { pairs, bad } = parsePairs(pairsText.value);
  badLines.value = bad;
  rows.value = pairs.map(([a, b]) => ({ a, b, keep: '', on: false, state: 'new', check: null, message: '', revid: null }));
  if (!rows.value.length) return;
  batch.begin(rows.value.length);
  for (const r of rows.value) {
    if (!(await batch.gate())) break;
    batch.state.current = `${r.a} · ${r.b}`;
    r.state = 'checking';
    try {
      r.check = await post<MergeCheck>('/api/wdmerge/check', { a: r.a, b: r.b, lang: lang.value });
      r.keep = r.check.keep;
      settle(r);
    } catch (e) {
      r.state = 'error';
      r.message = errText(e);
    }
    batch.state.done++;
  }
  batch.end();
}

function recheckStates() {
  for (const r of rows.value) if (r.state === 'ready' || r.state === 'blocked') settle(r);
}

async function mergeAll() {
  batchConfirm.value = false;
  const todo = [...chosen.value];
  if (!todo.length) return;
  batch.begin(todo.length);
  let first = true;
  for (const r of todo) {
    if (!first && !(await batch.wait(opts.delay))) break;
    if (!(await batch.gate())) break;
    first = false;
    const from = r.keep === r.a ? r.b : r.a;
    batch.state.current = `${from} → ${r.keep}`;
    r.state = 'merging';
    try {
      const fresh = await post<MergeCheck>('/api/wdmerge/check', { a: r.a, b: r.b, lang: lang.value });
      r.check = fresh;
      const b = blocking(fresh.problems, opts);
      if (b.length) {
        r.state = 'skipped';
        r.message = b.map((p) => t(PROBLEM_TEXT[p] || p)).join(' · ');
        note('info', `${from} → ${r.keep}: ${r.message}`);
      } else {
        const res = await mergeOne(from, r.keep);
        r.state = 'done';
        r.revid = res.revid;
        r.message = res.redirected ? t('Merged, redirect made') : t('Merged, no redirect');
        note('success', t('{from} merged into {to}', { from, to: r.keep }), res.revid ? wdDiffUrl(res.revid) : itemUrl(r.keep));
      }
    } catch (e) {
      r.state = 'error';
      r.message = errText(e);
      note('error', `${from} → ${r.keep}: ${errText(e)}`);
    }
    batch.state.done++;
  }
  batch.end();
}

const STATE_BADGE: Record<RowState, string> = {
  new: 'bg-secondary-lt', checking: 'bg-blue-lt', ready: 'bg-green-lt', blocked: 'bg-yellow-lt', merging: 'bg-blue-lt', done: 'bg-green', error: 'bg-red-lt', skipped: 'bg-yellow-lt',
};
const STATE_TEXT: Record<RowState, string> = {
  new: 'Waiting', checking: 'Checking', ready: 'Ready', blocked: 'Blocked', merging: 'Merging', done: 'Merged', error: 'Error', skipped: 'Skipped',
};
</script>

<template>
  <div class="wi-tool wi-wdmerge">
    <LoginCard v-if="!boot.user" :what="t('Log in to merge items.')" />
    <div class="row g-3">
      <div class="col-xl-4 wi-col">
        <div class="card">
          <div class="card-header">
            <ul class="nav nav-tabs card-header-tabs" role="tablist">
              <li class="nav-item"><button type="button" class="nav-link" :class="{ active: mode === 'single' }" role="tab" @click="setMode('single')"><i class="ti ti-arrows-join me-1"></i>{{ t('Two items') }}</button></li>
              <li class="nav-item"><button type="button" class="nav-link" :class="{ active: mode === 'batch' }" role="tab" @click="setMode('batch')"><i class="ti ti-stack-2 me-1"></i>{{ t('Batch') }}</button></li>
            </ul>
          </div>
          <div class="card-body">
            <form v-if="mode === 'single'" @submit.prevent="compare">
              <label class="form-label" for="wdm-a">{{ t('First item') }}</label>
              <input id="wdm-a" v-model="qa" class="form-control mb-2" placeholder="Q123" autocomplete="off" />
              <label class="form-label" for="wdm-b">{{ t('Second item') }}</label>
              <input id="wdm-b" v-model="qb" class="form-control" placeholder="Q456" autocomplete="off" />
              <div class="wi-actions">
                <button type="submit" class="btn btn-primary" :disabled="loading"><i class="ti ti-scale me-1"></i>{{ loading ? t('Loading…') : t('Compare') }}</button>
                <button type="button" class="btn" @click="swap"><i class="ti ti-arrows-exchange me-1"></i>{{ t('Swap') }}</button>
              </div>
            </form>
            <div v-else>
              <label class="form-label" for="wdm-pairs">{{ t('Pairs of items') }}</label>
              <textarea id="wdm-pairs" v-model="pairsText" class="form-control" rows="8" placeholder="Q123 Q456&#10;Q789, Q1011"></textarea>
              <p class="wi-hint mt-1">{{ t('One pair per line. The lower Q-id is kept unless you change it.') }}</p>
              <div class="wi-actions">
                <button type="button" class="btn btn-primary" :disabled="batch.state.running || !pairsText.trim()" @click="checkAll"><i class="ti ti-list-check me-1"></i>{{ t('Check pairs') }}</button>
              </div>
              <div v-if="badLines.length" class="alert alert-warning wi-alert"><i class="ti ti-alert-triangle"></i><span>{{ t('Lines skipped: {list}', { list: badLines.join(' · ') }) }}</span></div>
            </div>
          </div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-adjustments me-1"></i>{{ t('Options') }}</h3></div>
          <div class="card-body">
            <label class="form-check"><input v-model="opts.ignoreDescriptions" class="form-check-input" type="checkbox" @change="recheckStates" /><span class="form-check-label">{{ t('Ignore conflicts on descriptions') }}</span></label>
            <label class="form-check"><input v-model="opts.ignoreSitelinks" class="form-check-input" type="checkbox" @change="recheckStates" /><span class="form-check-label">{{ t('Ignore conflicts on sitelinks') }}</span></label>
            <label class="form-check"><input v-model="opts.redirect" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Make the merged item a redirect') }}</span></label>
            <label class="form-label mt-2" for="wdm-delay">{{ t('Delay between merges (seconds)') }}</label>
            <input id="wdm-delay" v-model.number="opts.delay" class="form-control" type="number" min="0" max="120" />
            <label class="form-label mt-2" for="wdm-note">{{ t('Extra edit summary') }}</label>
            <input id="wdm-note" v-model="opts.note" class="form-control" maxlength="200" />
          </div>
        </div>
      </div>

      <div class="col-xl-8 wi-col">
        <template v-if="mode === 'single'">
          <div v-if="error" class="alert alert-danger wi-alert"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>
          <div v-if="!check && !error" class="card"><div class="card-body"><p class="wi-hint">{{ t('Give two items and press Compare to see them side by side.') }}</p></div></div>
          <template v-if="check">
            <div v-if="blockers.length" class="alert alert-danger wi-alert">
              <i class="ti ti-ban"></i>
              <div class="wi-grow">
                <strong>{{ t('These items cannot be merged with the current options:') }}</strong>
                <ul class="mb-0"><li v-for="p in blockers" :key="p">{{ t(PROBLEM_TEXT[p] || p) }}</li></ul>
              </div>
            </div>
            <div v-if="warnings.length" class="alert alert-warning wi-alert">
              <i class="ti ti-alert-triangle"></i>
              <div class="wi-grow"><ul class="mb-0"><li v-for="p in warnings" :key="p">{{ t(PROBLEM_TEXT[p] || p) }} · {{ t('ignored') }}</li></ul></div>
            </div>
            <div v-if="check.aLinksB.length || check.bLinksA.length" class="alert alert-warning wi-alert">
              <i class="ti ti-link"></i>
              <span>
                <template v-if="check.aLinksB.length">{{ t('{a} uses {b} in {props}.', { a: check.a.id, b: check.b.id, props: check.aLinksB.join(', ') }) }} </template>
                <template v-if="check.bLinksA.length">{{ t('{a} uses {b} in {props}.', { a: check.b.id, b: check.a.id, props: check.bLinksA.join(', ') }) }}</template>
              </span>
            </div>
            <div class="row g-3">
              <div class="col-md-6"><ItemCard :item="check.a" :keep="keep === check.a.id" :conflicts="conflictSites" :shared="sharedSites" :langs="langs" @keep="keep = check.a.id" /></div>
              <div class="col-md-6"><ItemCard :item="check.b" :keep="keep === check.b.id" :conflicts="conflictSites" :shared="sharedSites" :langs="langs" @keep="keep = check.b.id" /></div>
            </div>
            <div v-if="check.sitelinkConflicts.length || check.descriptionConflicts.length" class="card">
              <div class="card-header"><h3 class="card-title"><i class="ti ti-alert-triangle me-1"></i>{{ t('Conflicts') }}</h3></div>
              <div class="table-responsive">
                <table class="table card-table table-sm">
                  <thead><tr><th>{{ t('Where') }}</th><th>{{ check.a.id }}</th><th>{{ check.b.id }}</th></tr></thead>
                  <tbody>
                    <tr v-for="c in check.sitelinkConflicts" :key="`s-${c.site}`"><td><code>{{ c.site }}</code></td><td>{{ c.a }}</td><td>{{ c.b }}</td></tr>
                    <tr v-for="c in check.descriptionConflicts" :key="`d-${c.lang}`"><td>{{ t('description') }} <code>{{ c.lang }}</code></td><td>{{ c.a }}</td><td>{{ c.b }}</td></tr>
                  </tbody>
                </table>
              </div>
            </div>
            <div class="card">
              <div class="card-body">
                <p class="mb-2">{{ t('{from} will be merged into {to}.', { from: away, to: keep }) }} <span v-if="opts.redirect">{{ t('{from} becomes a redirect.', { from: away }) }}</span></p>
                <div class="wi-actions m-0">
                  <button type="button" class="btn btn-primary" :disabled="!boot.user || merging || !!blockers.length || !!done" @click="confirmOpen = true"><i class="ti ti-arrows-join me-1"></i>{{ merging ? t('Merging…') : t('Merge') }}</button>
                  <button type="button" class="btn" :disabled="merging" @click="compare"><i class="ti ti-refresh me-1"></i>{{ t('Reload') }}</button>
                </div>
                <div v-if="done" class="wi-msg is-success">
                  <i class="ti ti-circle-check"></i>
                  <span>{{ t('{from} merged into {to}', { from: done.from, to: done.to }) }} · <a :href="itemUrl(done.to)" target="_blank" rel="noopener">{{ done.to }}</a><template v-if="done.revid"> · <a :href="wdDiffUrl(done.revid)" target="_blank" rel="noopener">{{ t('diff') }}</a></template></span>
                </div>
              </div>
            </div>
          </template>
        </template>

        <template v-else>
          <div class="card">
            <div class="card-header wi-row">
              <h3 class="card-title wi-grow"><i class="ti ti-list me-1"></i>{{ t('Pairs') }} <span v-if="rows.length" class="badge bg-secondary-lt ms-1">{{ rows.length }}</span></h3>
              <button type="button" class="btn btn-primary btn-sm" :disabled="!boot.user || batch.state.running || !chosen.length" @click="batchConfirm = true"><i class="ti ti-arrows-join me-1"></i>{{ t('Merge {n} pairs', { n: chosen.length }) }}</button>
            </div>
            <div v-if="batch.state.running" class="card-body"><BatchControls :batch="batch" /></div>
            <div v-if="!rows.length" class="card-body"><p class="wi-hint">{{ t('Paste pairs and press Check pairs. Nothing is merged before you confirm.') }}</p></div>
            <div v-else class="table-responsive">
              <table class="table card-table table-sm wi-pairs">
                <thead><tr><th></th><th>{{ t('Items') }}</th><th>{{ t('Keep') }}</th><th>{{ t('Status') }}</th></tr></thead>
                <tbody>
                  <tr v-for="(r, i) in rows" :key="`${r.a}-${r.b}`">
                    <td><input v-model="r.on" class="form-check-input" type="checkbox" :disabled="r.state !== 'ready' || batch.state.running" :aria-label="t('Select')" /></td>
                    <td>
                      <a :href="itemUrl(r.a)" target="_blank" rel="noopener">{{ r.a }}</a> <span class="wi-hint d-inline">{{ r.check?.a.labels[langs[0]] || r.check?.a.labels.en || '' }}</span><br />
                      <a :href="itemUrl(r.b)" target="_blank" rel="noopener">{{ r.b }}</a> <span class="wi-hint d-inline">{{ r.check?.b.labels[langs[0]] || r.check?.b.labels.en || '' }}</span>
                    </td>
                    <td>
                      <select v-model="r.keep" class="form-select form-select-sm" :disabled="!r.check || batch.state.running" :aria-label="t('Keep') + ' ' + (i + 1)">
                        <option :value="r.a">{{ r.a }}</option>
                        <option :value="r.b">{{ r.b }}</option>
                      </select>
                    </td>
                    <td>
                      <span class="badge" :class="STATE_BADGE[r.state]">{{ t(STATE_TEXT[r.state]) }}</span>
                      <div v-if="r.message" class="wi-hint">{{ r.message }}</div>
                      <a v-if="r.revid" :href="wdDiffUrl(r.revid)" target="_blank" rel="noopener" class="small">{{ t('diff') }}</a>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </template>
        <ActionLog :entries="log" @clear="log = []" />
      </div>
    </div>

    <ZModal v-model:open="confirmOpen" :title="t('Merge these items?')" :primary="t('Merge')" danger @primary="mergeSingle">
      <p class="m-0">{{ t('{from} will be merged into {to}.', { from: away, to: keep }) }}</p>
      <p v-if="warnings.length" class="m-0 mt-1">{{ t('Ignored:') }} {{ warnings.map((p) => t(PROBLEM_TEXT[p] || p)).join(' · ') }}</p>
    </ZModal>
    <ZModal v-model:open="batchConfirm" :title="t('Merge {n} pairs?', { n: chosen.length })" :primary="t('Merge')" danger @primary="mergeAll">
      <p class="m-0">{{ t('Each pair is checked again just before it is merged; pairs that are blocked by then are skipped.') }}</p>
    </ZModal>
  </div>
</template>

<style scoped>
.wi-pairs td { vertical-align: top; }
.wi-pairs .form-select { min-width: 6.5rem; }
</style>
