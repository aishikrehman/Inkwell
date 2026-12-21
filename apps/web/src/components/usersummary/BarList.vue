<script setup lang="ts">
import { computed } from 'vue';
import { num } from '@/components/me/shared';

const props = defineProps<{ rows: { key: string; label: string; n: number; href?: string }[]; wm?: 'blue' | 'green' | 'red'; percent?: boolean }>();
const max = computed(() => Math.max(1, ...props.rows.map((r) => r.n)));
const total = computed(() => props.rows.reduce((s, r) => s + r.n, 0) || 1);
</script>

<template>
  <ul class="wi-bars" :data-wm="wm || 'blue'">
    <li v-for="r in rows" :key="r.key">
      <a v-if="r.href" :href="r.href" target="_blank" rel="noopener" class="wi-bars-label" :title="r.label">{{ r.label }}</a>
      <span v-else class="wi-bars-label" :title="r.label">{{ r.label }}</span>
      <span class="wi-bars-track" aria-hidden="true"><span :style="{ width: `${Math.max(2, Math.round((100 * r.n) / max))}%` }"></span></span>
      <span class="wi-bars-n">{{ num(r.n) }}<small v-if="percent"> · {{ Math.round((100 * r.n) / total) }}%</small></span>
    </li>
  </ul>
</template>

<style scoped>
.wi-bars { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: .45rem; }
.wi-bars li { display: grid; grid-template-columns: minmax(0, 11rem) 1fr auto; align-items: center; gap: .6rem; font-size: .875rem; }
.wi-bars-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wi-bars-track { height: .6rem; border-radius: 1rem; background: var(--z-surface-2); overflow: hidden; }
.wi-bars-track span { display: block; height: 100%; border-radius: 1rem; background: color-mix(in srgb, var(--wm) 60%, transparent); }
.wi-bars-n { font-weight: 600; white-space: nowrap; }
.wi-bars-n small { font-weight: 400; color: var(--z-fg-muted); }
@media (max-width: 480px) { .wi-bars li { grid-template-columns: minmax(0, 7rem) 1fr auto; } }
</style>
