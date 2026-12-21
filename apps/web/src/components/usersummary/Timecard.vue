<script setup lang="ts">
import { computed } from 'vue';
import { locale, t } from '@/lib/i18n';
import { num } from '@/components/me/shared';

const props = defineProps<{ grid: number[][] }>();
const max = computed(() => Math.max(1, ...props.grid.flat()));
const fmtDay = computed(() => new Intl.DateTimeFormat(locale(), { weekday: 'short', timeZone: 'UTC' }));
const days = computed(() => Array.from({ length: 7 }, (_, d) => fmtDay.value.format(new Date(Date.UTC(2023, 0, 1 + d)))));
const size = (n: number) => (n ? Math.max(18, Math.round(100 * Math.sqrt(n / max.value))) : 0);
const busiest = computed(() => {
  let best = { d: 0, h: 0, n: 0 };
  props.grid.forEach((row, d) => row.forEach((n, h) => { if (n > best.n) best = { d, h, n }; }));
  return best;
});
</script>

<template>
  <div class="wi-tc">
    <div class="wi-tc-scroll">
      <div class="wi-tc-grid" role="img" :aria-label="t('Busiest: {day} {hour}:00 UTC', { day: days[busiest.d], hour: busiest.h })">
        <span></span>
        <span v-for="h in 24" :key="`h${h}`" class="wi-tc-h">{{ (h - 1) % 3 === 0 ? h - 1 : '' }}</span>
        <template v-for="(row, d) in grid" :key="`r${d}`">
          <span class="wi-tc-d">{{ days[d] }}</span>
          <span v-for="(n, h) in row" :key="`c${d}-${h}`" class="wi-tc-cell" :title="t('{n} edits', { n: num(n) }) + ` · ${days[d]} ${h}:00 UTC`">
            <i v-if="n" :style="{ width: `${size(n)}%`, height: `${size(n)}%` }"></i>
          </span>
        </template>
      </div>
    </div>
    <p class="wi-hint small mt-2"><i class="ti ti-clock me-1"></i>{{ t('Hours in UTC') }} · {{ t('Busiest: {day} {hour}:00 UTC', { day: days[busiest.d], hour: busiest.h }) }}</p>
  </div>
</template>

<style scoped>
.wi-tc-scroll { overflow-x: auto; scrollbar-width: thin; }
.wi-tc-grid { display: grid; grid-template-columns: 2.5rem repeat(24, minmax(1.1rem, 1fr)); gap: 2px; min-width: 32rem; align-items: center; }
.wi-tc-h { font-size: .7rem; color: var(--z-fg-muted); text-align: center; }
.wi-tc-d { font-size: .75rem; color: var(--z-fg-muted); }
.wi-tc-cell { aspect-ratio: 1; display: grid; place-items: center; background: var(--z-surface-2); border-radius: 3px; }
.wi-tc-cell i { display: block; border-radius: 50%; background: var(--wm-blue); opacity: .85; }
</style>
