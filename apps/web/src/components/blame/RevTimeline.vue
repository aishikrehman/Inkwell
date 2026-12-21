<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { formatDate, t } from '@/lib/i18n';
import { signed, type Rev } from './types';

const props = defineProps<{ revs: Rev[]; from: number; to: number }>();
const emit = defineEmits<{ pick: [number] }>();

const track = ref<HTMLElement | null>(null);
const STEP = 18;

const mag = (d: number | null) => Math.min(1, Math.log10(1 + Math.abs(d || 0)) / 4);
const pos = (i: number) => `calc(${props.revs.length > 1 ? i / (props.revs.length - 1) : 0.5} * (100% - 24px) + 12px)`;
const dots = computed(() => props.revs.map((r, i) => {
  const m = mag(r.delta);
  return {
    r, i,
    size: Math.round(8 + m * 14),
    shade: Math.round(35 + m * 65),
    removed: (r.delta ?? 0) < 0,
    label: `${formatDate(r.timestamp)} · ${r.user || t('(hidden)')} · ${signed(r.delta)}`,
  };
}));
const years = computed(() => {
  const out: { i: number; y: number }[] = [];
  props.revs.forEach((r, i) => {
    const y = new Date(r.timestamp).getFullYear();
    if (!out.length || out[out.length - 1].y !== y) out.push({ i, y });
  });
  return out.filter((y, k) => k === 0 || (y.i - out[k - 1].i) * STEP > 34 || props.revs.length * STEP < 600);
});
const band = computed(() => {
  const a = Math.max(0, props.from);
  return { insetInlineStart: pos(a), width: `calc(${props.revs.length > 1 ? (props.to - a) / (props.revs.length - 1) : 0} * (100% - 24px))` };
});

watch(() => props.to, async (i) => {
  await nextTick();
  track.value?.querySelector<HTMLElement>(`[data-i="${i}"]`)?.scrollIntoView({ block: 'nearest', inline: 'center' });
}, { immediate: true });
</script>

<template>
  <div class="wi-bl-tl" dir="ltr">
    <div ref="track" class="wi-bl-tl-scroll">
      <div class="wi-bl-tl-track" :style="{ width: `max(100%, ${revs.length * STEP + 24}px)` }">
        <div class="wi-bl-tl-line"></div>
        <div class="wi-bl-tl-band" :style="band"></div>
        <span v-for="y in years" :key="y.y" class="wi-bl-tl-year" :style="{ insetInlineStart: pos(y.i) }">{{ y.y }}</span>
        <button
          v-for="d in dots"
          :key="d.r.revid"
          type="button"
          class="wi-bl-tl-dot"
          :data-i="d.i"
          :class="{ 'is-to': d.i === to, 'is-from': d.i === from, 'is-removed': d.removed }"
          :style="{ insetInlineStart: pos(d.i), width: `${d.size}px`, height: `${d.size}px`, '--shade': `${d.shade}%` }"
          :title="d.label"
          :aria-label="d.label"
          :aria-current="d.i === to ? 'true' : undefined"
          tabindex="-1"
          @click="emit('pick', d.i)"
        ></button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-bl-tl { user-select: none; }
.wi-bl-tl-scroll { overflow-x: auto; scrollbar-width: thin; padding: .25rem 0; }
.wi-bl-tl-track { position: relative; height: 64px; min-width: 100%; }
.wi-bl-tl-line { position: absolute; inset-inline: 12px; top: 40px; height: 2px; background: var(--z-border); border-radius: 2px; }
.wi-bl-tl-band { position: absolute; top: 34px; height: 14px; background: var(--z-brand-soft, rgba(51, 102, 204, .15)); border-radius: 7px; }
.wi-bl-tl-year { position: absolute; top: 2px; font-size: 12px; color: var(--z-fg-muted); white-space: nowrap; border-inline-start: 1px solid var(--z-border); padding-inline-start: 4px; }
.wi-bl-tl-dot {
  position: absolute; top: 41px; transform: translate(-50%, -50%); border-radius: 999px; padding: 0; cursor: pointer;
  border: 2px solid color-mix(in srgb, var(--z-brand) var(--shade), var(--z-surface-2, #f8f9fa));
  background: color-mix(in srgb, var(--z-brand) var(--shade), var(--z-surface-2, #f8f9fa));
}
.wi-bl-tl-dot.is-removed { background: var(--z-surface, #fff); }
.wi-bl-tl-dot:hover { transform: translate(-50%, -50%) scale(1.25); }
.wi-bl-tl-dot.is-from { outline: 2px dashed var(--z-fg-muted); outline-offset: 2px; z-index: 1; }
.wi-bl-tl-dot.is-to { outline: 3px solid var(--z-brand); outline-offset: 2px; z-index: 2; }
@media (prefers-reduced-motion: no-preference) { .wi-bl-tl-dot { transition: transform .12s; } }
</style>
