<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import { get } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { pageUrl, target, targetWiki } from '@/lib/wikis';
import ZField from '@/components/z/ZField.vue';
import RevMeta from './RevMeta.vue';
import RevDiff from './RevDiff.vue';
import RevTimeline from './RevTimeline.vue';
import { signed, type History, type Rev } from './types';

const props = defineProps<{ title: string; focus: number }>();
const emit = defineEmits<{ 'update:title': [string] }>();

const page = computed({ get: () => props.title, set: (v: string) => emit('update:title', v) });
const limit = ref(readStore<number>('wi-blame-limit', 500));
watch(limit, (v) => writeStore('wi-blame-limit', v));

const hist = ref<History | null>(null);
const revs = computed<Rev[]>(() => hist.value?.revs || []);
const loading = ref(false);
const error = ref('');
const notice = ref('');
const mode = ref<'one' | 'range'>('one');
const active = ref<'from' | 'to'>('to');
const toIdx = ref(0);
const fromIdx = ref(0);

const last = computed(() => Math.max(0, revs.value.length - 1));
const toRev = computed(() => revs.value[toIdx.value] || null);
const fromRev = computed(() => revs.value[fromIdx.value] || null);
const diffFrom = computed(() => (mode.value === 'one' ? toRev.value?.parentid || 0 : fromRev.value?.revid || 0));
const timelineFrom = computed(() => (mode.value === 'one' ? toIdx.value - 1 : fromIdx.value));
const rangeStats = computed(() => {
  if (mode.value !== 'range' || !fromRev.value || !toRev.value) return null;
  const span = revs.value.slice(fromIdx.value + 1, toIdx.value + 1);
  return { edits: span.length, users: new Set(span.map((r) => r.user)).size, delta: toRev.value.size - fromRev.value.size };
});
const histLink = computed(() => (targetWiki.value && hist.value ? `${pageUrl(targetWiki.value, hist.value.title)}?action=history` : ''));

watch(target, () => { hist.value = null; });

async function load(focusRev = 0) {
  error.value = '';
  notice.value = '';
  if (!target.value) { error.value = t('Choose a wiki first.'); return; }
  if (!page.value.trim()) { error.value = t('Give a title.'); return; }
  loading.value = true;
  loadedFor = wanted();
  try {
    const h = await get<History>(`/api/blame/history?wiki=${encodeURIComponent(target.value)}&title=${encodeURIComponent(page.value.trim())}&limit=${limit.value}`);
    hist.value = h;
    const n = h.revs.length;
    const at = focusRev ? h.revs.findIndex((r) => r.revid === focusRev) : -1;
    if (focusRev && at < 0) notice.value = t('Revision {id} is older than the loaded revisions. Load more to reach it.', { id: focusRev });
    toIdx.value = at >= 0 ? at : n - 1;
    fromIdx.value = Math.max(0, toIdx.value - 1);
  } catch (e) {
    loadedFor = '';
    error.value = errText(e);
  } finally {
    loading.value = false;
  }
}

function setTo(i: number) {
  toIdx.value = Math.max(mode.value === 'range' ? 1 : 0, Math.min(last.value, i));
  if (fromIdx.value >= toIdx.value) fromIdx.value = Math.max(0, toIdx.value - 1);
}
function setFrom(i: number) {
  fromIdx.value = Math.max(0, Math.min(last.value - 1, i));
  if (toIdx.value <= fromIdx.value) toIdx.value = Math.min(last.value, fromIdx.value + 1);
}
function pick(i: number) {
  if (mode.value === 'range' && active.value === 'from') setFrom(i);
  else setTo(i);
}
function step(d: number, which: 'from' | 'to' = mode.value === 'range' ? active.value : 'to') {
  if (!revs.value.length) return;
  if (which === 'from') setFrom(fromIdx.value + d);
  else setTo(toIdx.value + d);
}

watch(mode, (m) => { if (m === 'range') { active.value = 'from'; setTo(Math.max(1, toIdx.value)); } });

function onKey(e: KeyboardEvent) {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  if (e.altKey || e.ctrlKey || e.metaKey || !revs.value.length) return;
  const el = e.target as HTMLElement | null;
  if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
  e.preventDefault();
  const d = e.key === 'ArrowLeft' ? -1 : 1;
  step(d, mode.value === 'range' && e.shiftKey ? 'from' : undefined);
}
let loadedFor = '';
const wanted = () => `${target.value}|${props.title.trim()}`;
function autoload() {
  if (props.title.trim() && target.value && loadedFor !== wanted()) void load(props.focus);
}
onMounted(() => { window.addEventListener('keydown', onKey); autoload(); });
onActivated(() => { window.addEventListener('keydown', onKey); autoload(); });
onDeactivated(() => window.removeEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
watch(() => props.focus, (id) => { if (id && props.title) void load(id); });
</script>

<template>
  <div class="wi-bl-hist">
    <div class="card">
      <div class="card-header"><h3 class="card-title"><i class="ti ti-history me-1"></i>{{ t('Page history') }}</h3></div>
      <div class="card-body">
        <div class="wi-bl-load">
          <ZField :label="t('Page')" class="wi-bl-grow">
            <input v-model="page" class="form-control" @keydown.enter="load()" />
          </ZField>
          <ZField :label="t('Revisions')">
            <select v-model.number="limit" class="form-select">
              <option v-for="n in [100, 500, 1000, 2000, 5000]" :key="n" :value="n">{{ n.toLocaleString() }}</option>
            </select>
          </ZField>
          <div class="wi-bl-load-btn">
            <button type="button" class="btn btn-primary" :disabled="loading || !target" @click="load()"><i class="ti ti-download me-1"></i>{{ loading ? t('Loading…') : t('Load history') }}</button>
          </div>
        </div>
      </div>
    </div>

    <div v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>
    <div v-if="notice" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ notice }}</span></div>

    <template v-if="hist && revs.length">
      <div class="card">
        <div class="card-header wi-bl-head">
          <h3 class="card-title"><i class="ti ti-timeline me-1"></i>{{ hist.title }}</h3>
          <div class="card-actions wi-bl-head-actions">
            <div class="btn-group" role="group" :aria-label="t('What to compare')">
              <button type="button" class="btn btn-sm" :class="{ active: mode === 'one' }" :aria-pressed="mode === 'one'" @click="mode = 'one'"><i class="ti ti-point me-1"></i>{{ t('One edit') }}</button>
              <button type="button" class="btn btn-sm" :class="{ active: mode === 'range' }" :aria-pressed="mode === 'range'" :disabled="revs.length < 2" @click="mode = 'range'"><i class="ti ti-arrows-horizontal me-1"></i>{{ t('Two revisions') }}</button>
            </div>
            <a v-if="histLink" :href="histLink" target="_blank" rel="noopener" class="btn btn-sm btn-ghost-secondary"><i class="ti ti-external-link me-1"></i>{{ t('On the wiki') }}</a>
          </div>
        </div>
        <div class="card-body">
          <RevTimeline :revs="revs" :from="timelineFrom" :to="toIdx" @pick="pick" />
          <div v-if="mode === 'one'" class="wi-bl-slider">
            <button type="button" class="btn btn-icon" :disabled="toIdx <= 0" :aria-label="t('Older edit')" @click="step(-1)"><i class="ti ti-chevron-left"></i></button>
            <input class="form-range" type="range" min="0" :max="last" :value="toIdx" :aria-label="t('Revision')" :aria-valuetext="toRev ? `${toRev.user} ${toRev.timestamp}` : ''" @input="setTo(Number(($event.target as HTMLInputElement).value))" />
            <button type="button" class="btn btn-icon" :disabled="toIdx >= last" :aria-label="t('Newer edit')" @click="step(1)"><i class="ti ti-chevron-right"></i></button>
          </div>
          <template v-else>
            <div class="wi-bl-slider" :class="{ 'is-active': active === 'from' }" @focusin="active = 'from'" @pointerdown="active = 'from'">
              <span class="badge bg-secondary-lt wi-bl-handle">{{ t('Older') }}</span>
              <input class="form-range" type="range" min="0" :max="last" :value="fromIdx" :aria-label="t('Older revision')" @input="setFrom(Number(($event.target as HTMLInputElement).value))" />
            </div>
            <div class="wi-bl-slider" :class="{ 'is-active': active === 'to' }" @focusin="active = 'to'" @pointerdown="active = 'to'">
              <span class="badge bg-blue-lt wi-bl-handle">{{ t('Newer') }}</span>
              <input class="form-range" type="range" min="0" :max="last" :value="toIdx" :aria-label="t('Newer revision')" @input="setTo(Number(($event.target as HTMLInputElement).value))" />
            </div>
          </template>
          <div class="wi-bl-count text-secondary">
            <span>{{ t('{n} of {total}', { n: toIdx + 1, total: revs.length }) }}<template v-if="hist.more"> · {{ t('older revisions not loaded') }}</template></span>
            <span class="wi-bl-keys"><i class="ti ti-keyboard me-1" aria-hidden="true"></i>{{ mode === 'range' ? t('← → move the chosen handle, Shift moves the older one') : t('← → step through edits') }}</span>
          </div>
        </div>
      </div>

      <div class="row g-3">
        <div class="col-12 col-xl-4 wi-col">
          <div class="card">
            <div class="card-header"><h3 class="card-title"><i class="ti ti-info-square-rounded me-1"></i>{{ mode === 'range' ? t('Revisions') : t('Edit') }}</h3></div>
            <div class="card-body wi-bl-metas">
              <RevMeta v-if="mode === 'range' && fromRev" :rev="fromRev" :label="t('Older')" tone="secondary" />
              <RevMeta v-if="toRev" :rev="toRev" :label="mode === 'range' ? t('Newer') : undefined" />
              <div v-if="rangeStats" class="wi-bl-stats">
                <span class="badge bg-blue-lt">{{ t('{n} edits', { n: rangeStats.edits }) }}</span>
                <span class="badge bg-blue-lt">{{ t('{n} users', { n: rangeStats.users }) }}</span>
                <span class="badge" :class="rangeStats.delta > 0 ? 'bg-green-lt' : rangeStats.delta < 0 ? 'bg-red-lt' : 'bg-secondary-lt'">{{ signed(rangeStats.delta) }}</span>
              </div>
            </div>
          </div>
        </div>
        <div class="col-12 col-xl-8 wi-col">
          <div class="card">
            <div class="card-header"><h3 class="card-title"><i class="ti ti-file-diff me-1"></i>{{ t('Changes') }}</h3></div>
            <div class="card-body">
              <RevDiff v-if="toRev" :from="diffFrom" :to="toRev.revid" />
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.wi-bl-hist { display: grid; gap: 1rem; min-width: 0; }
.wi-bl-load { display: flex; flex-wrap: wrap; gap: .75rem; align-items: flex-end; }
.wi-bl-grow { flex: 1 1 16rem; min-width: 0; }
.wi-bl-load-btn { padding-bottom: 1rem; }
.wi-bl-head { flex-wrap: wrap; gap: .5rem; }
.wi-bl-head .card-title { overflow-wrap: anywhere; }
.wi-bl-head-actions { display: flex; flex-wrap: wrap; gap: .5rem; margin-inline-start: auto; }
.wi-bl-slider { display: flex; align-items: center; gap: .5rem; margin-top: .5rem; padding: .25rem .5rem; border-radius: .5rem; }
.wi-bl-slider.is-active { background: var(--z-hover, rgba(0, 0, 0, .04)); }
.wi-bl-slider .form-range { flex: 1; min-width: 0; min-height: 40px; }
.wi-bl-slider .btn-icon { min-width: 40px; min-height: 40px; }
.wi-bl-handle { min-width: 4.5rem; justify-content: center; }
.wi-bl-count { display: flex; flex-wrap: wrap; justify-content: space-between; gap: .5rem; font-size: .8125rem; margin-top: .5rem; }
.wi-bl-metas { display: grid; gap: 1rem; }
.wi-bl-stats { display: flex; flex-wrap: wrap; gap: .5rem; }
@media (hover: none) { .wi-bl-keys { display: none; } }
</style>
