<script setup lang="ts">
import { computed } from 'vue';
import { locale, t } from '@/lib/i18n';
import { num } from '@/components/me/shared';

const props = defineProps<{ months: Record<string, number> }>();
const fmt = computed(() => new Intl.DateTimeFormat(locale(), { month: 'short', year: '2-digit', timeZone: 'UTC' }));
const bars = computed(() => {
  const keys = Object.keys(props.months).sort();
  if (!keys.length) return [];
  const out: { key: string; n: number; label: string }[] = [];
  const last = keys[keys.length - 1];
  const idx = (k: string) => { const [y, m] = k.split('-').map(Number); return y * 12 + m - 1; };
  const end = idx(last);
  for (let i = Math.max(idx(keys[0]), end - 35); i <= end; i++) {
    const y = Math.floor(i / 12);
    const m = (i % 12) + 1;
    const key = `${y}-${String(m).padStart(2, '0')}`;
    out.push({ key, n: props.months[key] || 0, label: fmt.value.format(new Date(Date.UTC(y, m - 1, 1))) });
  }
  return out;
});
const max = computed(() => Math.max(1, ...bars.value.map((b) => b.n)));
</script>

<template>
  <div class="wi-mb-scroll">
    <div class="wi-mb" role="img" :aria-label="t('Edits per month')">
      <div v-for="(b, i) in bars" :key="b.key" class="wi-mb-col" :title="`${b.label}: ${num(b.n)}`">
        <span class="wi-mb-bar" :style="{ height: `${Math.round((100 * b.n) / max)}%` }"></span>
        <span class="wi-mb-lbl">{{ i % 3 === 0 ? b.label : '' }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-mb-scroll { overflow-x: auto; scrollbar-width: thin; }
.wi-mb { display: flex; align-items: flex-end; gap: 3px; height: 9rem; min-width: max-content; padding-bottom: 1.2rem; }
.wi-mb-col { position: relative; display: flex; flex-direction: column; justify-content: flex-end; width: 1.1rem; height: 100%; }
.wi-mb-bar { display: block; width: 100%; min-height: 1px; border-radius: 3px 3px 0 0; background: color-mix(in srgb, var(--wm-green) 65%, transparent); }
.wi-mb-lbl { position: absolute; top: 100%; inset-inline-start: 0; font-size: .68rem; color: var(--z-fg-muted); white-space: nowrap; margin-top: .2rem; }
</style>
