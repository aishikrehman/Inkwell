<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { t } from '@/lib/i18n';

const props = defineProps<{ done: number; total: number; saved: number; unchanged?: number | null; skipped: number; errors: number; running: boolean; paused?: boolean; current?: string; startedAt?: number | null }>();

const now = ref(Date.now());
let timer: ReturnType<typeof setInterval> | null = null;
watch(() => props.running, (on) => {
  if (timer) clearInterval(timer);
  timer = on ? setInterval(() => { now.value = Date.now(); }, 1000) : null;
  now.value = Date.now();
}, { immediate: true });
onBeforeUnmount(() => { if (timer) clearInterval(timer); });

const pct = computed(() => Math.min(100, Math.round((100 * props.done) / Math.max(1, props.total))));
const minutes = computed(() => (props.startedAt ? Math.max(0, now.value - props.startedAt) / 60000 : 0));
const ppm = computed(() => (minutes.value > 0.05 && props.done ? props.done / minutes.value : 0));
const left = computed(() => {
  const rest = Math.max(0, props.total - props.done);
  if (!props.running || !ppm.value || !rest) return '';
  const sec = Math.round((rest / ppm.value) * 60);
  if (sec < 60) return t('{n} s', { n: sec });
  if (sec < 3600) return t('{n} min', { n: Math.round(sec / 60) });
  return t('{h} h {m} min', { h: Math.floor(sec / 3600), m: Math.round((sec % 3600) / 60) });
});
const cells = computed(() => [
  { key: 'saved', label: 'Saved', n: props.saved, wm: 'green' },
  ...(props.unchanged === null || props.unchanged === undefined ? [] : [{ key: 'unchanged', label: 'No change', n: props.unchanged, wm: 'blue' }]),
  { key: 'skipped', label: 'Skipped', n: props.skipped, wm: 'blue' },
  { key: 'error', label: 'Errors', n: props.errors, wm: 'red' },
]);
</script>

<template>
  <div class="card wi-stats">
    <div class="card-body">
      <div class="wi-stats-top">
        <strong>{{ t('{done} of {total} done', { done, total }) }}</strong>
        <span class="wi-hint">{{ pct }}%</span>
        <span v-if="running && paused" class="badge bg-yellow-lt ms-auto">{{ t('Paused') }}</span>
        <span v-else-if="running" class="badge bg-blue-lt ms-auto"><i class="ti ti-loader-2 wi-spin me-1"></i>{{ t('Running') }}</span>
        <span v-else-if="done < total" class="badge bg-red-lt ms-auto"><i class="ti ti-player-stop me-1"></i>{{ t('Stopped') }}</span>
        <span v-else class="badge bg-green-lt ms-auto"><i class="ti ti-check me-1"></i>{{ t('Finished') }}</span>
      </div>
      <div class="progress wi-progress" role="progressbar" :aria-label="t('Progress')" :aria-valuenow="pct" aria-valuemin="0" aria-valuemax="100"><div class="progress-bar" :style="{ width: pct + '%' }"></div></div>
      <div class="wi-stats-grid">
        <div v-for="c in cells" :key="c.key" class="wi-stat" :data-wm="c.wm">
          <span class="wi-stat-n wm-text">{{ c.n }}</span>
          <span class="wi-stat-l">{{ t(c.label) }}</span>
        </div>
      </div>
      <p class="wi-stats-foot wi-hint">
        <span v-if="ppm"><i class="ti ti-gauge me-1"></i>{{ t('{n} pages per minute', { n: ppm < 10 ? ppm.toFixed(1) : Math.round(ppm) }) }}</span>
        <span v-if="left"><i class="ti ti-clock me-1"></i>{{ t('About {time} left', { time: left }) }}</span>
        <span v-if="running && current" class="wi-stats-now">{{ paused ? t('Paused') : t('Now: {title}', { title: current }) }}</span>
      </p>
    </div>
  </div>
</template>
