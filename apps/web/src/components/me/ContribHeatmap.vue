<script setup lang="ts">
import { computed } from 'vue';
import { locale, t } from '@/lib/i18n';
import { num } from './shared';

const props = defineProps<{ days: Record<string, number>; today: string; site?: Record<string, number>; busy?: boolean }>();

const WEEKS = 53;
const DAY = 86_400_000;
const dateOf = (k: string) => new Date(`${k}T00:00:00Z`);
const keyOf = (d: Date) => d.toISOString().slice(0, 10);

interface Cell { key: string; n: number; site: number; level: number; future: boolean; date: Date }

const max = computed(() => Math.max(0, ...Object.values(props.days)));
const level = (n: number) => (n <= 0 || !max.value ? 0 : Math.min(4, Math.max(1, Math.ceil((4 * n) / max.value))));

const weeks = computed<Cell[][]>(() => {
  if (!props.today) return [];
  const end = dateOf(props.today);
  const start = new Date(end.getTime() - (end.getUTCDay() + (WEEKS - 1) * 7) * DAY);
  const out: Cell[][] = [];
  for (let w = 0; w < WEEKS; w++) {
    const col: Cell[] = [];
    for (let d = 0; d < 7; d++) {
      const date = new Date(start.getTime() + (w * 7 + d) * DAY);
      const key = keyOf(date);
      const n = props.days[key] || 0;
      col.push({ key, n, site: props.site?.[key] || 0, level: level(n), future: date > end, date });
    }
    out.push(col);
  }
  return out;
});

const fmtMonth = computed(() => new Intl.DateTimeFormat(locale(), { month: 'short', timeZone: 'UTC' }));
const fmtDay = computed(() => new Intl.DateTimeFormat(locale(), { weekday: 'short', timeZone: 'UTC' }));
const fmtFull = computed(() => new Intl.DateTimeFormat(locale(), { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }));

const months = computed(() => weeks.value.map((col, i) => {
  const first = col[0].date;
  const prev = i ? weeks.value[i - 1][0].date : null;
  return !prev || prev.getUTCMonth() !== first.getUTCMonth() ? fmtMonth.value.format(first) : '';
}));
const dows = computed(() => weeks.value[0]?.map((c) => fmtDay.value.format(c.date)) || []);

const tip = (c: Cell) => {
  const base = t('{n} edits on {date}', { n: num(c.n), date: fmtFull.value.format(c.date) });
  return c.site ? `${base} · ${t('{n} with {site}', { n: num(c.site) })}` : base;
};
const total = computed(() => weeks.value.flat().filter((c) => !c.future).reduce((s, c) => s + c.n, 0));
</script>

<template>
  <div class="wi-hm" :class="{ 'is-busy': busy }">
    <div class="wi-hm-scroll">
      <div class="wi-hm-grid" role="img" :aria-label="t('{n} edits in the last year', { n: num(total) })">
        <span class="wi-hm-corner"></span>
        <span v-for="(m, i) in months" :key="`m${i}`" class="wi-hm-mon" :style="{ gridColumn: i + 2 }">{{ m }}</span>
        <span v-for="(d, i) in dows" :key="`d${i}`" class="wi-hm-dow" :style="{ gridRow: i + 2 }">{{ i % 2 ? d : '' }}</span>
        <template v-for="(col, w) in weeks" :key="`w${w}`">
          <span
            v-for="(c, d) in col"
            :key="c.key"
            class="wi-hm-cell"
            :class="[`l${c.level}`, { 'is-future': c.future, 'has-site': c.site > 0 }]"
            :style="{ gridColumn: w + 2, gridRow: d + 2 }"
            :title="c.future ? '' : tip(c)"
          ></span>
        </template>
      </div>
    </div>
    <div class="wi-hm-foot">
      <span v-if="site" class="wi-hm-key"><i class="wi-hm-cell l2 has-site"></i>{{ t('Day with {site} edits') }}</span>
      <span class="wi-hm-key ms-auto" aria-hidden="true">{{ t('Less') }} <i class="wi-hm-cell l0"></i><i class="wi-hm-cell l1"></i><i class="wi-hm-cell l2"></i><i class="wi-hm-cell l3"></i><i class="wi-hm-cell l4"></i> {{ t('More') }}</span>
    </div>
  </div>
</template>

<style scoped>
.wi-hm { --cell: 12px; --gap: 3px; transition: opacity .2s; }
.wi-hm.is-busy { opacity: .55; }
.wi-hm-scroll { overflow-x: auto; padding-bottom: .25rem; scrollbar-width: thin; }
.wi-hm-grid { display: grid; grid-template-columns: 2.25rem repeat(53, var(--cell)); grid-template-rows: 1rem repeat(7, var(--cell)); gap: var(--gap); width: max-content; }
.wi-hm-mon { grid-row: 1; font-size: .7rem; color: var(--z-fg-muted); white-space: nowrap; }
.wi-hm-dow { grid-column: 1; font-size: .7rem; color: var(--z-fg-muted); line-height: var(--cell); }
.wi-hm-cell { display: inline-block; width: var(--cell); height: var(--cell); border-radius: 3px; }
.wi-hm-cell.is-future { visibility: hidden; }
.l0 { background: var(--z-surface-2); box-shadow: inset 0 0 0 1px var(--z-border); }
.l1 { background: color-mix(in srgb, var(--wm-blue) 25%, var(--z-surface-2)); }
.l2 { background: color-mix(in srgb, var(--wm-blue) 48%, var(--z-surface-2)); }
.l3 { background: color-mix(in srgb, var(--wm-blue) 72%, var(--z-surface-2)); }
.l4 { background: var(--wm-blue); }
.has-site { box-shadow: inset 0 0 0 2px var(--wm-green); }
.wi-hm-foot { display: flex; flex-wrap: wrap; align-items: center; gap: .75rem; margin-top: .5rem; font-size: .8125rem; color: var(--z-fg-muted); }
.wi-hm-key { display: inline-flex; align-items: center; gap: .25rem; }
.wi-hm-key .wi-hm-cell { width: 11px; height: 11px; }
@media (max-width: 600px) { .wi-hm { --cell: 10px; --gap: 2px; } }
@media (prefers-reduced-motion: reduce) { .wi-hm { transition: none; } }
</style>
