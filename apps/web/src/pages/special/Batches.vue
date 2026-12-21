<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { boot, get, post } from '@/lib/api';
import { errText, formatDate, t } from '@/lib/i18n';
import { toolById } from '@/lib/tools';
import { diffUrl, pageUrl, wikiByName } from '@/lib/wikis';
import LoginCard from '@/components/LoginCard.vue';
import ZEmpty from '@/components/z/ZEmpty.vue';
import ZModal from '@/components/z/ZModal.vue';

type Op = 'edit' | 'move' | 'delete' | 'protect';
type Back = 'done' | 'skipped' | 'conflict' | 'failed' | null;
interface Counts { done: number; skipped: number; conflict: number; failed: number; ops: Record<string, number> }
interface Run { id: number; tool: string; wiki: string; label: string; status: string; total: number; delayMs: number; createdAt: string; updatedAt: string; counts: Counts }
interface Item {
  id: number; pos: number; op: Op; title: string; target: string | null; baseRevid: number | null; revid: number | null;
  existed: boolean; created: boolean; deleted: boolean; protection: { type: string; level: string; expiry: string }[];
  summary: string; rollback: Back; rollbackNote: string | null; rollbackRevid: number | null; at: string; rolledAt: string | null;
}
interface Detail extends Run { items: Item[] }

const route = useRoute();
const router = useRouter();
const runs = ref<Run[]>([]);
const next = ref<number | null>(null);
const loading = ref(false);
const error = ref('');
const detail = ref<Detail | null>(null);
const detailError = ref('');
const busy = ref(false);
const delay = ref(2000);
const filter = ref<'all' | 'open' | 'conflict'>('all');

const RUN: Record<string, { label: string; icon: string; color: string }> = {
  recorded: { label: 'Recorded', icon: 'history', color: 'blue' },
  rolling: { label: 'Rolling back', icon: 'loader-2', color: 'blue' },
  paused: { label: 'Paused', icon: 'player-pause', color: 'yellow' },
  rolled: { label: 'Rolled back', icon: 'check', color: 'green' },
  partial: { label: 'Partly rolled back', icon: 'alert-triangle', color: 'orange' },
  stopped: { label: 'Stopped', icon: 'player-stop', color: 'yellow' },
};
const ITEM: Record<string, { label: string; icon: string; color: string }> = {
  none: { label: 'Not rolled back', icon: 'circle-dashed', color: 'secondary' },
  done: { label: 'Rolled back', icon: 'check', color: 'green' },
  skipped: { label: 'Skipped', icon: 'minus', color: 'blue' },
  conflict: { label: 'Conflict', icon: 'git-merge', color: 'orange' },
  failed: { label: 'Failed', icon: 'alert-circle', color: 'red' },
};
const OPS: Record<Op, { label: string; icon: string; undo: string }> = {
  edit: { label: 'Edit', icon: 'pencil', undo: 'Restore the earlier revision' },
  move: { label: 'Move', icon: 'arrows-right-left', undo: 'Move back' },
  delete: { label: 'Delete', icon: 'trash', undo: 'Undelete and restore protection' },
  protect: { label: 'Protect', icon: 'lock', undo: 'Restore the old protection' },
};
const NOTES: Record<string, string> = {
  edited: 'Edited by someone after the batch; left as is.',
  gone: 'The page is gone.',
  created: 'The batch created this page; deleting it needs the delete right.',
  deleted: 'The page the batch created was deleted.',
  taken: 'The old title is taken now.',
  recreated: 'The page was created again after the deletion.',
  nochange: 'Nothing changed.',
  noprotection: 'No protection to restore.',
};

const runInfo = (s: string) => RUN[s] || RUN.recorded;
const itemInfo = (s: Back) => ITEM[s || 'none'];
const toolName = (id: string) => t(toolById(id)?.name || id);
const toolIcon = (id: string) => toolById(id)?.icon || 'stack-2';
const noteText = (n: string | null) => (n ? (NOTES[n] ? t(NOTES[n]) : n) : '');
const isActive = (s: string) => s === 'rolling' || s === 'paused';
const wikiOf = (name: string) => wikiByName(name);

const selectedId = computed(() => Number(route.query.id) || null);
const items = computed(() => {
  const list = detail.value?.items || [];
  if (filter.value === 'open') return list.filter((i) => i.rollback !== 'done' && i.rollback !== 'skipped');
  if (filter.value === 'conflict') return list.filter((i) => i.rollback === 'conflict' || i.rollback === 'failed');
  return list;
});
const pending = computed(() => (detail.value?.items || []).filter((i) => i.rollback !== 'done' && i.rollback !== 'skipped'));
const progress = computed(() => {
  const d = detail.value;
  if (!d || !d.total) return 0;
  return Math.round((100 * (d.counts.done + d.counts.skipped + d.counts.conflict + d.counts.failed)) / d.total);
});

async function load(more = false) {
  if (!boot.user) return;
  loading.value = true;
  error.value = '';
  try {
    const q = new URLSearchParams({ limit: '30' });
    if (more && next.value) q.set('before', String(next.value));
    const r = await get<{ runs: Run[]; next: number | null }>(`/api/batches?${q}`);
    runs.value = more ? [...runs.value, ...r.runs] : r.runs;
    next.value = r.next;
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.value = false;
  }
}

let timer: ReturnType<typeof setTimeout> | null = null;
function stopPolling() {
  if (timer) clearTimeout(timer);
  timer = null;
}

async function open(id: number | null, quiet = false) {
  stopPolling();
  if (!id || !boot.user) { detail.value = null; return; }
  if (!quiet) detailError.value = '';
  try {
    const d = await get<Detail>(`/api/batches/${id}`);
    if (selectedId.value !== id) return;
    detail.value = d;
    if (!quiet) delay.value = d.delayMs;
    const row = runs.value.findIndex((r) => r.id === d.id);
    if (row >= 0) {
      const { items: _items, ...run } = d;
      runs.value[row] = run;
    }
    if (isActive(d.status)) timer = setTimeout(() => open(id, true), 1500);
  } catch (e) {
    detailError.value = errText(e);
  }
}

function pick(id: number) {
  router.replace({ query: { ...route.query, id: String(id) } });
}

const confirmOpen = ref(false);
const confirmItems = ref<Item[]>([]);
const confirmOps = computed(() => {
  const c: Partial<Record<Op, number>> = {};
  for (const i of confirmItems.value) c[i.op] = (c[i.op] || 0) + 1;
  return Object.entries(c) as [Op, number][];
});

function ask(list: Item[]) {
  confirmItems.value = list;
  confirmOpen.value = true;
}

async function control(path: string, payload: Record<string, unknown> = {}) {
  const d = detail.value;
  if (!d || busy.value) return;
  busy.value = true;
  detailError.value = '';
  try {
    await post(`/api/batches/${d.id}/${path}`, payload);
    await open(d.id, true);
  } catch (e) {
    detailError.value = errText(e);
  } finally {
    busy.value = false;
  }
}

async function rollback() {
  const d = detail.value;
  if (!d) return;
  confirmOpen.value = false;
  const all = confirmItems.value.length === pending.value.length;
  await control('rollback', { delayMs: delay.value, ...(all ? {} : { items: confirmItems.value.map((i) => i.id) }) });
}

watch(delay, (v) => {
  const d = detail.value;
  if (d && isActive(d.status) && v !== d.delayMs) void control('delay', { delayMs: v });
});

onMounted(() => { void load(); void open(selectedId.value); });
onBeforeUnmount(stopPolling);
watch(selectedId, (id) => { filter.value = 'all'; void open(id); });
watch(() => boot.user, () => { void load(); void open(selectedId.value); });
</script>

<template>
  <LoginCard v-if="!boot.user" :what="t('Log in to see the batches you ran and roll them back.')" />
  <div v-else class="row g-3">
    <div class="col-12 col-lg-4">
      <div class="card">
        <div class="card-header"><h3 class="card-title m-0"><i class="ti ti-stack-2 me-1"></i>{{ t('Your batches') }}</h3></div>
        <div v-if="error" class="card-body"><div class="alert alert-danger wi-alert-row m-0" role="alert"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div></div>
        <div v-else-if="!loading && !runs.length" class="card-body">
          <ZEmpty icon="stack-2" :title="t('No batches yet.')" :text="t('Saves from batch tools show up here, ready to roll back.')" />
        </div>
        <div v-else class="list-group list-group-flush wi-batch-list">
          <button v-for="r in runs" :key="r.id" type="button" class="list-group-item list-group-item-action wi-batch-row" :class="{ active: r.id === selectedId }" @click="pick(r.id)">
            <span class="wi-batch-ico wm-tint" data-wm="blue" aria-hidden="true"><i :class="`ti ti-${toolIcon(r.tool)}`"></i></span>
            <span class="wi-batch-main">
              <span class="d-flex align-items-center gap-2 flex-wrap">
                <strong>{{ toolName(r.tool) }}</strong>
                <span class="badge bg-secondary-lt">{{ r.wiki }}</span>
                <span class="text-secondary small">#{{ r.id }}</span>
              </span>
              <span class="text-secondary small d-block">{{ formatDate(r.createdAt) }} · {{ t('{n} pages', { n: r.total }) }}</span>
            </span>
            <span class="badge" :class="`bg-${runInfo(r.status).color}-lt`">
              <i :class="`ti ti-${runInfo(r.status).icon} me-1`" :data-spin="r.status === 'rolling' || null"></i>{{ t(runInfo(r.status).label) }}
            </span>
          </button>
        </div>
        <div v-if="next" class="card-footer">
          <button type="button" class="btn" :disabled="loading" @click="load(true)">{{ t('Older batches') }}</button>
        </div>
      </div>
    </div>

    <div class="col-12 col-lg-8">
      <div v-if="!selectedId" class="card"><div class="card-body">
        <ZEmpty icon="pointer" :title="t('Choose a batch')" :text="t('See each page it changed and roll back all of it or single pages.')" />
      </div></div>
      <div v-else class="card">
        <div v-if="detailError" class="card-body pb-0"><div class="alert alert-danger wi-alert-row m-0" role="alert"><i class="ti ti-alert-circle"></i><span>{{ detailError }}</span></div></div>
        <template v-if="detail">
          <div class="card-header d-flex flex-wrap align-items-center gap-2">
            <h3 class="card-title m-0"><i :class="`ti ti-${toolIcon(detail.tool)} me-1`"></i>{{ toolName(detail.tool) }} <span class="text-secondary">#{{ detail.id }}</span></h3>
            <span class="badge bg-secondary-lt">{{ detail.wiki }}</span>
            <span class="badge ms-auto" :class="`bg-${runInfo(detail.status).color}-lt`"><i :class="`ti ti-${runInfo(detail.status).icon} me-1`"></i>{{ t(runInfo(detail.status).label) }}</span>
          </div>
          <div class="card-body">
            <p v-if="detail.label" class="text-secondary small mb-3 wi-batch-label">{{ detail.label }}</p>
            <div class="wi-batch-stats mb-3">
              <div class="wi-batch-stat" data-wm="blue"><span>{{ detail.total }}</span>{{ t('Pages') }}</div>
              <div class="wi-batch-stat" data-wm="green"><span>{{ detail.counts.done + detail.counts.skipped }}</span>{{ t('Rolled back') }}</div>
              <div class="wi-batch-stat" data-wm="orange"><span>{{ detail.counts.conflict }}</span>{{ t('Conflict') }}</div>
              <div class="wi-batch-stat" data-wm="red"><span>{{ detail.counts.failed }}</span>{{ t('Failed') }}</div>
            </div>
            <div v-if="isActive(detail.status)" class="progress progress-sm mb-3" role="progressbar" :aria-valuenow="progress" aria-valuemin="0" aria-valuemax="100">
              <div class="progress-bar" :style="{ width: `${progress}%` }"></div>
            </div>
            <div class="d-flex flex-wrap align-items-center gap-2">
              <label class="d-flex align-items-center gap-2 m-0">
                <i class="ti ti-clock text-secondary" aria-hidden="true"></i>
                <span class="small text-secondary">{{ t('Wait between pages') }}</span>
                <select v-model.number="delay" class="form-select form-select-sm w-auto">
                  <option v-for="s in [1, 2, 5, 10, 30]" :key="s" :value="s * 1000">{{ t('{n} s', { n: s }) }}</option>
                </select>
              </label>
              <div class="ms-auto btn-list">
                <template v-if="detail.status === 'rolling'">
                  <button type="button" class="btn" :disabled="busy" @click="control('pause')"><i class="ti ti-player-pause me-1"></i>{{ t('Pause') }}</button>
                  <button type="button" class="btn btn-outline-danger" :disabled="busy" @click="control('stop')"><i class="ti ti-player-stop me-1"></i>{{ t('Stop') }}</button>
                </template>
                <template v-else-if="detail.status === 'paused'">
                  <button type="button" class="btn btn-primary" :disabled="busy" @click="control('resume')"><i class="ti ti-player-play me-1"></i>{{ t('Resume') }}</button>
                  <button type="button" class="btn btn-outline-danger" :disabled="busy" @click="control('stop')"><i class="ti ti-player-stop me-1"></i>{{ t('Stop') }}</button>
                </template>
                <button v-else type="button" class="btn btn-danger" :disabled="busy || !pending.length" @click="ask(pending)">
                  <i class="ti ti-arrow-back-up me-1"></i>{{ t('Roll back all') }}<span v-if="pending.length" class="ms-1">({{ pending.length }})</span>
                </button>
              </div>
            </div>
          </div>
          <div class="card-body border-top py-2">
            <div class="btn-group btn-group-sm" role="group">
              <button v-for="f in (['all', 'open', 'conflict'] as const)" :key="f" type="button" class="btn" :class="{ 'btn-primary': filter === f }" @click="filter = f">
                {{ t(f === 'all' ? 'All' : f === 'open' ? 'Not rolled back' : 'Problems') }}
              </button>
            </div>
          </div>
          <div class="table-responsive">
            <table class="table table-vcenter card-table">
              <tbody>
                <tr v-for="i in items" :key="i.id">
                  <td class="text-nowrap"><span class="badge bg-secondary-lt"><i :class="`ti ti-${OPS[i.op]?.icon || 'point'} me-1`"></i>{{ t(OPS[i.op]?.label || i.op) }}</span></td>
                  <td class="wi-batch-title">
                    <a v-if="wikiOf(detail.wiki)" :href="pageUrl(wikiOf(detail.wiki)!, i.title)" target="_blank" rel="noopener">{{ i.title }}</a>
                    <span v-else>{{ i.title }}</span>
                    <template v-if="i.op === 'move' && i.target">
                      <i class="ti ti-arrow-right mx-1 text-secondary" aria-hidden="true"></i>
                      <a v-if="wikiOf(detail.wiki)" :href="pageUrl(wikiOf(detail.wiki)!, i.target)" target="_blank" rel="noopener">{{ i.target }}</a>
                      <span v-else>{{ i.target }}</span>
                    </template>
                    <span v-if="i.created" class="badge bg-blue-lt ms-1">{{ t('New page') }}</span>
                    <div v-if="i.protection.length && (i.op === 'delete' || i.op === 'protect')" class="text-secondary small">
                      <i class="ti ti-lock me-1" aria-hidden="true"></i>{{ i.protection.map((p) => `${p.type}=${p.level}`).join(', ') }}
                    </div>
                    <div v-if="i.rollbackNote" class="small" :class="i.rollback === 'failed' ? 'text-danger' : 'text-secondary'">{{ noteText(i.rollbackNote) }}</div>
                    <div v-else-if="!i.rollback" class="text-secondary small">{{ t(OPS[i.op]?.undo || '') }}</div>
                  </td>
                  <td class="text-nowrap">
                    <span class="badge" :class="`bg-${itemInfo(i.rollback).color}-lt`"><i :class="`ti ti-${itemInfo(i.rollback).icon} me-1`"></i>{{ t(itemInfo(i.rollback).label) }}</span>
                  </td>
                  <td class="text-end text-nowrap">
                    <a v-if="i.revid && wikiOf(detail.wiki)" :href="diffUrl(wikiOf(detail.wiki)!, i.revid)" target="_blank" rel="noopener" class="btn btn-sm" :title="t('diff')"><i class="ti ti-arrows-diff"></i><span class="d-none d-md-inline ms-1">{{ t('diff') }}</span></a>
                    <a v-if="i.rollbackRevid && wikiOf(detail.wiki)" :href="diffUrl(wikiOf(detail.wiki)!, i.rollbackRevid)" target="_blank" rel="noopener" class="btn btn-sm ms-1" :title="t('Rollback diff')"><i class="ti ti-arrow-back-up"></i></a>
                    <button v-if="i.rollback !== 'done' && i.rollback !== 'skipped' && !isActive(detail.status)" type="button" class="btn btn-sm ms-1" :disabled="busy" @click="ask([i])">
                      <i class="ti ti-arrow-back-up"></i><span class="d-none d-md-inline ms-1">{{ t('Roll back') }}</span>
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
      </div>
    </div>

    <ZModal v-model:open="confirmOpen" :title="t('Roll back {n} pages?', { n: confirmItems.length })" :primary="t('Roll back')" icon="arrow-back-up" danger @primary="rollback">
      <ul class="list-unstyled mb-2">
        <li v-for="[op, n] in confirmOps" :key="op" class="d-flex align-items-center gap-2 mb-1">
          <i :class="`ti ti-${OPS[op].icon} text-secondary`" aria-hidden="true"></i>
          <span>{{ t(OPS[op].undo) }}</span>
          <span class="badge bg-secondary-lt ms-auto">{{ n }}</span>
        </li>
      </ul>
      <p class="text-secondary small mb-0">{{ t('Goes from the last page to the first. Pages edited by someone else since are left as they are.') }}</p>
    </ZModal>
  </div>
</template>

<style scoped>
.wi-batch-list { max-height: 70vh; overflow-y: auto; }
.wi-batch-row { display: flex; align-items: center; gap: .75rem; text-align: start; }
.wi-batch-main { flex: 1; min-width: 0; }
.wi-batch-ico { display: inline-grid; place-items: center; width: 2.25rem; height: 2.25rem; border-radius: .6rem; flex: none; font-size: 1.15rem; }
.wi-batch-title { min-width: 14rem; overflow-wrap: anywhere; }
.wi-batch-label { overflow-wrap: anywhere; }
.wi-batch-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(7rem, 1fr)); gap: .5rem; }
.wi-batch-stat { display: flex; flex-direction: column; padding: .6rem .8rem; border-radius: .6rem; font-size: .85rem; color: var(--tblr-secondary, #5f6368);
  background: color-mix(in srgb, var(--wm-blue) 8%, transparent); }
.wi-batch-stat span { font-size: 1.35rem; font-weight: 600; color: var(--tblr-body-color, inherit); }
.wi-batch-stat[data-wm='green'] { background: color-mix(in srgb, var(--wm-green) 10%, transparent); }
.wi-batch-stat[data-wm='orange'] { background: color-mix(in srgb, #f59f00 12%, transparent); }
.wi-batch-stat[data-wm='red'] { background: color-mix(in srgb, var(--wm-red) 10%, transparent); }
[data-spin] { display: inline-block; animation: wi-batch-spin 1s linear infinite; }
@keyframes wi-batch-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { [data-spin] { animation: none; } }
</style>
