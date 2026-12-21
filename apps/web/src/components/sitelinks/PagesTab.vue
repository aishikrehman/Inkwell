<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { boot, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { lines } from '@/lib/store';
import { usePrefill } from '@/lib/prefill';
import { diffUrl, pageUrl, target, targetWiki } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import PageListPicker from '@/components/PageListPicker.vue';
import ZModal from '@/components/z/ZModal.vue';
import ActionLog from '@/components/wdmerge/ActionLog.vue';
import { itemUrl, normQid, useStored, wdDiffUrl, type LogEntry } from '@/components/wdmerge/shared';
import type { PageLinkStatus, Pending, StripPlan } from './types';

type Filter = 'all' | 'connected' | 'unconnected' | 'candidates' | 'missing';

const opts = useStored('wi-settings:sitelinks', { search: true, loose: false, note: '' });
const paste = ref(usePrefill().title);
const queue = ref<string[]>([]);
const pages = ref<PageLinkStatus[]>([]);
const loading = ref(false);
const loaded = ref(0);
const error = ref('');
const filter = ref<Filter>('all');
const log = ref<LogEntry[]>([]);
const note = (type: LogEntry['type'], text: string, href?: string) => { log.value.unshift({ at: Date.now(), type, text, href }); };
const manual = reactive<Record<string, string>>({});
const moveTo = reactive<Record<string, string>>({});

watch(target, () => { pages.value = []; queue.value = []; });

const counts = computed(() => ({
  all: pages.value.length,
  connected: pages.value.filter((p) => p.qid).length,
  unconnected: pages.value.filter((p) => p.exists && !p.qid).length,
  candidates: pages.value.filter((p) => p.exists && !p.qid && p.candidates.length).length,
  missing: pages.value.filter((p) => !p.exists).length,
}));
const shown = computed(() => pages.value.filter((p) => {
  if (filter.value === 'connected') return !!p.qid;
  if (filter.value === 'unconnected') return p.exists && !p.qid;
  if (filter.value === 'candidates') return p.exists && !p.qid && p.candidates.length > 0;
  if (filter.value === 'missing') return !p.exists;
  return true;
}));

function addTitles(list: string[], replace = false) {
  const base = replace ? [] : queue.value;
  queue.value = [...new Set([...base, ...list])];
}
function addPasted() {
  addTitles(lines(paste.value));
  paste.value = '';
}

async function load() {
  const wiki = targetWiki.value;
  if (!wiki || !queue.value.length || loading.value) return;
  loading.value = true;
  error.value = '';
  pages.value = [];
  loaded.value = 0;
  const all = [...queue.value];
  try {
    for (let i = 0; i < all.length; i += 50) {
      const part = all.slice(i, i + 50);
      const r = await post<{ pages: PageLinkStatus[] }>('/api/sitelinks/status', { wiki: wiki.dbname, titles: part, search: opts.search });
      pages.value.push(...r.pages);
      loaded.value = Math.min(all.length, i + part.length);
    }
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.value = false;
  }
}

async function refresh(p: PageLinkStatus) {
  const wiki = targetWiki.value;
  if (!wiki) return;
  try {
    const r = await post<{ pages: PageLinkStatus[] }>('/api/sitelinks/status', { wiki: wiki.dbname, titles: [p.title], search: opts.search });
    const fresh = r.pages[0];
    const i = pages.value.indexOf(p);
    if (fresh && i >= 0) pages.value.splice(i, 1, { ...fresh, input: p.input });
  } catch {}
}

const pending = ref<Pending | null>(null);
const pendingOpen = ref(false);
const busy = ref(false);

function askConnect(p: PageLinkStatus, qid: string, label = '') {
  pending.value = { kind: 'connect', page: p, qid, label };
  pendingOpen.value = true;
}
function askManual(p: PageLinkStatus) {
  const q = normQid(manual[p.title] || '');
  if (!q) { note('error', `${p.title}: ${t('Give a valid Q-id.')}`); return; }
  askConnect(p, q);
}
function askMove(p: PageLinkStatus) {
  const q = normQid(moveTo[p.title] || '');
  if (!p.qid || !q || q === p.qid) { note('error', `${p.title}: ${t('Give a different valid Q-id.')}`); return; }
  pending.value = { kind: 'move', page: p, from: p.qid, to: q };
  pendingOpen.value = true;
}
function askCreate(p: PageLinkStatus) {
  pending.value = { kind: 'create', page: p, label: p.title.replace(/\s*\([^)]*\)$/, ''), description: '' };
  pendingOpen.value = true;
}

async function runPending() {
  const job = pending.value;
  const wiki = targetWiki.value;
  if (!job || !wiki) return;
  busy.value = true;
  try {
    if (job.kind === 'connect') {
      const r = await post<{ qid: string; revid: number | null }>('/api/sitelinks/connect', { wiki: wiki.dbname, title: job.page.title, qid: job.qid, note: opts.note });
      note('success', t('{page} connected to {qid}', { page: job.page.title, qid: r.qid }), r.revid ? wdDiffUrl(r.revid) : itemUrl(r.qid));
    } else if (job.kind === 'move') {
      const r = await post<{ revid: number | null }>('/api/sitelinks/move', { wiki: wiki.dbname, title: job.page.title, from: job.from, to: job.to, note: opts.note });
      note('success', t('{page} moved from {from} to {to}', { page: job.page.title, from: job.from, to: job.to }), r.revid ? wdDiffUrl(r.revid) : itemUrl(job.to));
    } else {
      const r = await post<{ qid: string; revid: number | null }>('/api/sitelinks/create', { wiki: wiki.dbname, title: job.page.title, label: job.label, description: job.description, note: opts.note });
      note('success', t('{qid} created for {page}', { page: job.page.title, qid: r.qid }), itemUrl(r.qid));
    }
    pendingOpen.value = false;
    await refresh(job.page);
  } catch (e) {
    note('error', `${job.page.title}: ${errText(e)}`);
    pendingOpen.value = false;
  } finally {
    busy.value = false;
    pending.value = null;
  }
}

const strip = ref<StripPlan | null>(null);
const stripPage = ref<PageLinkStatus | null>(null);
const stripLoading = ref('');
const stripSaving = ref(false);

async function planStrip(p: PageLinkStatus) {
  const wiki = targetWiki.value;
  if (!wiki) return;
  stripLoading.value = p.title;
  try {
    strip.value = await post<StripPlan>('/api/sitelinks/strip', { wiki: wiki.dbname, title: p.title, loose: opts.loose });
    stripPage.value = p;
    if (!strip.value.removed.length) note('info', `${p.title}: ${t('No interlanguage links to remove.')}`);
  } catch (e) {
    note('error', `${p.title}: ${errText(e)}`);
  } finally {
    stripLoading.value = '';
  }
}

async function saveStrip() {
  const plan = strip.value;
  const wiki = targetWiki.value;
  if (!plan || !wiki || !plan.qid || !plan.removed.length) return;
  stripSaving.value = true;
  try {
    const r = await post<{ revid: number | null; nochange: boolean; title: string }>('/api/sitelinks/strip/save', { wiki: wiki.dbname, title: plan.title, text: plan.text, baseRevid: plan.revid, removed: plan.removed.length, qid: plan.qid, note: opts.note });
    note(r.nochange ? 'info' : 'success', r.nochange ? `${plan.title}: ${t('No change needed')}` : t('{n} interlanguage links removed from {page}', { n: plan.removed.length, page: plan.title }), r.revid ? diffUrl(wiki, r.revid) : undefined);
    const p = stripPage.value;
    strip.value = null;
    stripPage.value = null;
    if (p) await refresh(p);
  } catch (e) {
    note('error', `${plan.title}: ${errText(e)}`);
  } finally {
    stripSaving.value = false;
  }
}

const viaText = (v: string) => (v === 'langlinks' ? t('interlanguage links') : t('title search'));
</script>

<template>
  <div class="row g-3">
    <div class="col-xl-4 wi-col">
      <div class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-file-text me-1"></i>{{ t('Pages') }}</h3></div>
        <div class="card-body">
          <div v-if="!targetWiki" class="alert alert-info wi-alert m-0 mb-2"><i class="ti ti-info-circle"></i><span>{{ t('Choose a wiki first.') }}</span></div>
          <PageListPicker :wiki="target" @add="(l: string[]) => addTitles(l)" @replace="(l: string[]) => addTitles(l, true)" />
          <label class="form-label mt-2" for="sl-paste">{{ t('Or paste titles') }}</label>
          <textarea id="sl-paste" v-model="paste" class="form-control" rows="4"></textarea>
          <div class="wi-actions">
            <button type="button" class="btn" :disabled="!paste.trim()" @click="addPasted"><i class="ti ti-plus me-1"></i>{{ t('Add') }}</button>
            <button type="button" class="btn btn-ghost-secondary" :disabled="!queue.length" @click="queue = []">{{ t('Clear') }}</button>
            <span class="wi-hint">{{ t('{n} pages', { n: queue.length }) }}</span>
          </div>
          <label class="form-check"><input v-model="opts.search" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Also search Wikidata by title') }}</span></label>
          <label class="form-check"><input v-model="opts.loose" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Remove interlanguage links even when the item links a different title on that wiki') }}</span></label>
          <label class="form-label mt-2" for="sl-note">{{ t('Extra edit summary') }}</label>
          <input id="sl-note" v-model="opts.note" class="form-control" maxlength="200" />
          <div class="wi-actions">
            <button type="button" class="btn btn-primary" :disabled="!targetWiki || !queue.length || loading" @click="load"><i class="ti ti-search me-1"></i>{{ loading ? t('Loading… {done}/{total}', { done: loaded, total: queue.length }) : t('Look up') }}</button>
          </div>
        </div>
      </div>
      <ActionLog :entries="log" @clear="log = []" />
    </div>

    <div class="col-xl-8 wi-col">
      <div v-if="error" class="alert alert-danger wi-alert"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>

      <div v-if="strip && strip.removed.length" class="card">
        <div class="card-header wi-row">
          <h3 class="card-title wi-grow"><i class="ti ti-unlink me-1"></i>{{ t('Remove interlanguage links from {page}', { page: strip.title }) }}</h3>
          <button type="button" class="btn btn-sm btn-ghost-secondary" @click="strip = null">{{ t('Cancel') }}</button>
        </div>
        <div class="card-body">
          <p class="mb-1">{{ t('Removed, because {qid} already links these pages:', { qid: strip.qid || '' }) }}</p>
          <div class="wi-chips"><span v-for="r in strip.removed" :key="r.prefix" class="badge bg-green-lt">{{ r.prefix }}:{{ r.title }}<template v-if="r.differs"> ≠ {{ r.itemTitle }}</template></span></div>
          <template v-if="strip.kept.length">
            <p class="mb-1">{{ t('Kept:') }}</p>
            <div class="wi-chips"><span v-for="r in strip.kept" :key="r.prefix" class="badge bg-yellow-lt" :title="r.covered ? t('The item links a different title') : t('The item has no page on this wiki')">{{ r.prefix }}:{{ r.title }}<template v-if="r.differs"> ≠ {{ r.itemTitle }}</template></span></div>
          </template>
          <DiffTable :html="strip.html" />
          <div class="wi-actions">
            <button type="button" class="btn btn-primary" :disabled="!boot.user || stripSaving" @click="saveStrip"><i class="ti ti-device-floppy me-1"></i>{{ stripSaving ? t('Saving…') : t('Save') }}</button>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <ul class="nav nav-tabs card-header-tabs">
            <li v-for="f in (['all', 'unconnected', 'candidates', 'connected', 'missing'] as Filter[])" :key="f" class="nav-item">
              <button type="button" class="nav-link" :class="{ active: filter === f }" @click="filter = f">{{ t({ all: 'All', unconnected: 'Not connected', candidates: 'With candidates', connected: 'Connected', missing: 'Missing' }[f]) }} <span class="badge bg-secondary-lt ms-1">{{ counts[f] }}</span></button>
            </li>
          </ul>
        </div>
        <div v-if="!pages.length" class="card-body"><p class="wi-hint">{{ loading ? t('Loading…') : t('Add pages and press Look up.') }}</p></div>
        <ul v-else class="list-group list-group-flush">
          <li v-for="p in shown" :key="p.title" class="list-group-item wi-page">
            <div class="wi-row">
              <a v-if="targetWiki" :href="pageUrl(targetWiki, p.title)" target="_blank" rel="noopener" class="wi-grow fw-medium">{{ p.title }}</a>
              <span v-if="!p.exists" class="badge bg-red-lt">{{ t('missing') }}</span>
              <span v-if="p.redirect" class="badge bg-yellow-lt">{{ t('redirect') }}</span>
              <span v-if="p.disambig" class="badge bg-blue-lt">{{ t('disambiguation') }}</span>
              <span v-if="p.exists" class="badge" :class="p.qid ? 'bg-green-lt' : 'bg-secondary-lt'">{{ p.qid ? t('connected') : t('not connected') }}</span>
            </div>

            <template v-if="p.qid">
              <p class="wi-hint mt-1"><a :href="itemUrl(p.qid)" target="_blank" rel="noopener">{{ p.qid }}</a> {{ p.label }}<template v-if="p.description"> — {{ p.description }}</template></p>
              <div class="wi-row mt-1">
                <button type="button" class="btn btn-sm" :disabled="stripLoading === p.title" @click="planStrip(p)"><i class="ti ti-unlink me-1"></i>{{ stripLoading === p.title ? t('Loading…') : t('Clean interlanguage links') }}</button>
                <input v-model="moveTo[p.title]" class="form-control form-control-sm wi-q" :placeholder="t('Move to Q…')" :aria-label="t('Move to item')" />
                <button type="button" class="btn btn-sm" :disabled="!boot.user || !moveTo[p.title]" @click="askMove(p)"><i class="ti ti-arrow-right me-1"></i>{{ t('Move sitelink') }}</button>
              </div>
            </template>

            <template v-else-if="p.exists">
              <ul v-if="p.candidates.length" class="list-unstyled wi-cands">
                <li v-for="c in p.candidates" :key="c.qid" class="wi-row">
                  <span class="wi-grow">
                    <a :href="itemUrl(c.qid)" target="_blank" rel="noopener">{{ c.qid }}</a> <strong>{{ c.label }}</strong>
                    <span v-if="c.description" class="wi-hint d-inline"> — {{ c.description }}</span>
                    <span v-for="v in c.via" :key="v" class="badge bg-secondary-lt ms-1">{{ viaText(v) }}<template v-if="v === 'langlinks'"> · {{ c.langlinks }}</template></span>
                    <span v-if="c.linkedTitle" class="badge bg-yellow-lt ms-1">{{ t('already linked to {page}', { page: c.linkedTitle }) }}</span>
                  </span>
                  <button type="button" class="btn btn-sm btn-primary" :disabled="!boot.user || !!c.linkedTitle" @click="askConnect(p, c.qid, c.label)"><i class="ti ti-link me-1"></i>{{ t('Connect') }}</button>
                </li>
              </ul>
              <p v-else class="wi-hint mt-1">{{ t('No candidate items found.') }}</p>
              <div v-if="p.langlinks.length" class="wi-hint">{{ t('Interlanguage links in the page:') }} {{ p.langlinks.map((l) => `${l.lang}:${l.title}`).join(' · ') }}</div>
              <div class="wi-row mt-1">
                <input v-model="manual[p.title]" class="form-control form-control-sm wi-q" placeholder="Q…" :aria-label="t('Item to connect')" />
                <button type="button" class="btn btn-sm" :disabled="!boot.user || !manual[p.title]" @click="askManual(p)"><i class="ti ti-link me-1"></i>{{ t('Connect') }}</button>
                <button type="button" class="btn btn-sm" :disabled="!boot.user" @click="askCreate(p)"><i class="ti ti-plus me-1"></i>{{ t('Create new item') }}</button>
              </div>
            </template>
          </li>
        </ul>
      </div>
    </div>

    <ZModal v-model:open="pendingOpen" :title="pending?.kind === 'move' ? t('Move this sitelink?') : pending?.kind === 'create' ? t('Create a new item?') : t('Connect this page?')" :primary="busy ? t('Saving…') : t('Save')" :danger="pending?.kind === 'move'" @primary="runPending" @default="pending = null">
      <template v-if="pending">
        <table class="table table-sm m-0">
          <tbody>
            <tr><th>{{ t('Page') }}</th><td>{{ targetWiki?.dbname }}: {{ pending.page.title }}</td></tr>
            <template v-if="pending.kind === 'connect'">
              <tr><th>{{ t('Before') }}</th><td>{{ t('not connected') }}</td></tr>
              <tr><th>{{ t('After') }}</th><td>{{ pending.qid }} {{ pending.label }}</td></tr>
            </template>
            <template v-else-if="pending.kind === 'move'">
              <tr><th>{{ t('Before') }}</th><td>{{ pending.from }}</td></tr>
              <tr><th>{{ t('After') }}</th><td>{{ pending.to }}</td></tr>
            </template>
            <template v-else>
              <tr><th><label for="sl-label">{{ t('Label') }}</label></th><td><input id="sl-label" v-model="pending.label" class="form-control form-control-sm" /></td></tr>
              <tr><th><label for="sl-desc">{{ t('Description') }}</label></th><td><input id="sl-desc" v-model="pending.description" class="form-control form-control-sm" /></td></tr>
            </template>
          </tbody>
        </table>
        <p v-if="pending.kind === 'move'" class="wi-hint mt-2">{{ t('The sitelink is removed from the first item and added to the second. If adding fails, it is put back.') }}</p>
      </template>
    </ZModal>
  </div>
</template>

<style scoped>
.wi-page .wi-row { flex-wrap: wrap; }
.wi-q { max-width: 9rem; flex: 0 1 9rem !important; }
.wi-cands { margin: .4rem 0 0; display: flex; flex-direction: column; gap: .3rem; }
.wi-cands li { overflow-wrap: anywhere; }
</style>
