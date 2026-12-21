<script setup lang="ts">
import { computed, ref } from 'vue';
import { locale, t } from '@/lib/i18n';
import { snoozeUntil, type SnoozePreset } from './shared';

const props = defineProps<{ until: string | null; disabled?: boolean }>();
const emit = defineEmits<{ snooze: [until: string]; wake: [] }>();
const open = ref(false);
const root = ref<HTMLElement | null>(null);

const fmt = (d: Date) => d.toLocaleString(locale(), { weekday: 'short', hour: 'numeric', minute: '2-digit' });
const options = computed(() => {
  void open.value;
  const list: { id: SnoozePreset; label: string }[] = [
    { id: 'hour', label: '1 hour' },
    { id: 'evening', label: 'This evening' },
    { id: 'tomorrow', label: 'Tomorrow' },
    { id: 'nextweek', label: 'Next week' },
  ];
  return list.map((o) => ({ ...o, at: snoozeUntil(o.id) }));
});

function pick(d: Date) { emit('snooze', d.toISOString()); open.value = false; }
function wake() { emit('wake'); open.value = false; }
function away(e: FocusEvent) { if (!root.value?.contains(e.relatedTarget as Node | null)) open.value = false; }
</script>

<template>
  <div ref="root" class="wi-snz" @focusout="away" @keydown.esc="open = false">
    <button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="disabled" :aria-expanded="open" aria-haspopup="menu" :title="until ? t('Snoozed until {time}', { time: fmt(new Date(until)) }) : t('Snooze')" @click="open = !open">
      <i class="ti ti-clock"></i><span class="wi-visually-hidden">{{ t('Snooze') }}</span>
    </button>
    <div v-if="open" class="wi-snz-menu" role="menu">
      <button v-if="until" type="button" role="menuitem" class="wi-snz-item" @click="wake"><i class="ti ti-alarm-off"></i><span>{{ t('Back to inbox') }}</span></button>
      <button v-for="o in options" :key="o.id" type="button" role="menuitem" class="wi-snz-item" @click="pick(o.at)">
        <i class="ti ti-clock-pause"></i><span>{{ t(o.label) }}</span><small>{{ fmt(o.at) }}</small>
      </button>
    </div>
  </div>
</template>

<style scoped>
.wi-snz { position: relative; }
.wi-snz-menu { position: absolute; inset-inline-end: 0; top: calc(100% + .25rem); z-index: 30; min-width: 14rem; padding: .35rem; border: 1px solid var(--z-border); border-radius: .75rem; background: var(--z-surface); box-shadow: 0 8px 24px rgba(0, 0, 0, .12); }
.wi-snz-item { display: flex; align-items: center; gap: .5rem; width: 100%; min-height: 40px; padding: .35rem .6rem; border: 0; border-radius: .5rem; background: none; color: var(--z-fg); text-align: start; font: inherit; font-size: .875rem; cursor: pointer; }
.wi-snz-item:hover, .wi-snz-item:focus-visible { background: var(--z-hover); outline: none; }
.wi-snz-item small { margin-inline-start: auto; color: var(--z-fg-muted); }
</style>
