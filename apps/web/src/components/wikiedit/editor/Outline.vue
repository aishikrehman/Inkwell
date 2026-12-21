<script setup lang="ts">
import { computed } from 'vue';
import { t } from '@/lib/i18n';
import type { Section } from './sections';

const props = defineProps<{ sections: Section[]; current: number; length: number }>();
const emit = defineEmits<{ go: [index: number] }>();

const lead = computed(() => (props.sections[0]?.from ?? props.length));
const rows = computed(() => {
  const total = Math.max(1, props.length);
  const list = [{ index: 0, level: 1, title: t('Lead'), size: lead.value }];
  props.sections.forEach((s, i) => {
    const next = props.sections[i + 1];
    list.push({ index: s.index, level: s.level, title: s.title, size: (next ? next.from : props.length) - s.from });
  });
  return list.map((r) => ({ ...r, pct: Math.max(2, Math.round((r.size / total) * 100)) }));
});
</script>

<template>
  <nav class="we-outline" :aria-label="t('Outline')">
    <div class="we-ol-head"><i class="ti ti-list-tree" aria-hidden="true"></i>{{ t('Outline') }}</div>
    <ol class="we-ol-list">
      <li v-for="r in rows" :key="r.index" :style="{ '--lvl': Math.max(0, r.level - 2) }">
        <button type="button" :class="{ on: r.index === current }" :aria-current="r.index === current ? 'location' : undefined" :title="r.title" @click="emit('go', r.index)">
          <span class="we-ol-title">{{ r.title }}</span>
          <span class="we-ol-bar" aria-hidden="true"><span :style="{ width: r.pct + '%' }"></span></span>
        </button>
      </li>
    </ol>
  </nav>
</template>

<style>
.we-outline { display: flex; flex-direction: column; min-height: 0; height: 100%; }
.we-ol-head { display: flex; align-items: center; gap: .4rem; padding: .6rem .75rem .4rem; font-weight: 600; font-size: .9rem; }
.we-ol-list { list-style: none; margin: 0; padding: 0 .35rem .75rem; overflow-y: auto; flex: 1 1 auto; }
.we-ol-list li { padding-inline-start: calc(var(--lvl) * .8rem); }
.we-ol-list button { display: flex; flex-direction: column; gap: .2rem; width: 100%; min-height: 36px; padding: .3rem .5rem; border: 0; border-radius: 8px; background: transparent; color: var(--z-fg); font: inherit; font-size: .875rem; text-align: start; cursor: pointer; }
.we-ol-list button:hover { background: var(--z-hover); }
.we-ol-list button.on { background: var(--z-brand-soft); color: var(--z-brand); font-weight: 600; }
.we-ol-list button:focus-visible { outline: 2px solid var(--z-brand); outline-offset: -2px; }
.we-ol-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.we-ol-bar { display: block; height: 3px; border-radius: 2px; background: var(--z-border); overflow: hidden; }
.we-ol-bar span { display: block; height: 100%; background: color-mix(in srgb, var(--z-brand) 55%, transparent); }
</style>
