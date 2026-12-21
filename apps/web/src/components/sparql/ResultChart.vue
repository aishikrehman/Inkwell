<script setup lang="ts">
import { computed } from 'vue';
import { locale, t } from '@/lib/i18n';

const props = defineProps<{ bars: { label: string; value: number }[] }>();
const shown = computed(() => props.bars.slice(0, 60));
const max = computed(() => Math.max(1, ...shown.value.map((b) => Math.abs(b.value))));
const fmt = computed(() => new Intl.NumberFormat(locale()));
</script>

<template>
  <div class="wi-sq-chart">
    <div v-for="(b, i) in shown" :key="i" class="wi-sq-bar">
      <span class="wi-sq-bar-label" :title="b.label">{{ b.label }}</span>
      <span class="wi-sq-bar-track"><span class="wi-sq-bar-fill wm-tint" data-wm="blue" :style="{ width: `${Math.max(1, (Math.abs(b.value) / max) * 100)}%` }"></span></span>
      <span class="wi-sq-bar-value">{{ fmt.format(b.value) }}</span>
    </div>
    <p v-if="bars.length > shown.length" class="form-hint">{{ t('Showing the first {n} rows.', { n: shown.length }) }}</p>
  </div>
</template>

<style scoped>
.wi-sq-chart { display: grid; gap: .375rem; }
.wi-sq-bar { display: grid; grid-template-columns: minmax(6rem, 14rem) 1fr auto; gap: .75rem; align-items: center; font-size: 14px; }
.wi-sq-bar-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wi-sq-bar-track { height: 1.25rem; background: var(--z-bg-surface-secondary, #f1f3f5); border-radius: 4px; overflow: hidden; }
.wi-sq-bar-fill { display: block; height: 100%; border-radius: 4px; background: var(--wm-blue, #3366cc); opacity: .75; }
.wi-sq-bar-value { font-variant-numeric: tabular-nums; }
@media (max-width: 575px) { .wi-sq-bar { grid-template-columns: 1fr auto; } .wi-sq-bar-track { grid-column: 1 / -1; order: 3; } }
</style>
