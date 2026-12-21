<script setup lang="ts">
import { computed, ref } from 'vue';
import { t } from '@/lib/i18n';
import type { FileItem } from './types';

const props = defineProps<{ items: FileItem[]; disabled?: boolean }>();
const emit = defineEmits<{ remove: [titles: string[]] }>();

const filter = ref('');
const last = ref<number | null>(null);
const shown = computed(() => {
  const q = filter.value.trim().toLowerCase();
  return q ? props.items.filter((i) => i.title.toLowerCase().includes(q)) : props.items;
});
const chosen = computed(() => props.items.filter((i) => i.on).length);

const label = (title: string) => title.slice(title.indexOf(':') + 1);

function click(index: number, e: MouseEvent) {
  if (props.disabled) return;
  const item = shown.value[index];
  const next = !item.on;
  if (e.shiftKey && last.value !== null && last.value < shown.value.length) {
    const [a, b] = last.value < index ? [last.value, index] : [index, last.value];
    for (let i = a; i <= b; i++) shown.value[i].on = next;
  } else {
    item.on = next;
  }
  last.value = index;
}

function setAll(v: boolean | null) {
  for (const i of shown.value) i.on = v === null ? !i.on : v;
}

function removeChosen() {
  emit('remove', props.items.filter((i) => i.on).map((i) => i.title));
}
</script>

<template>
  <div class="wi-fb-grid-wrap">
    <div class="wi-actions wi-flush-top">
      <input v-model="filter" type="search" class="form-control wi-fb-filter" :placeholder="t('Filter by name')" :aria-label="t('Filter by name')" />
      <button type="button" class="btn btn-sm" :disabled="disabled" @click="setAll(true)">{{ t('Select all') }}</button>
      <button type="button" class="btn btn-sm" :disabled="disabled" @click="setAll(false)">{{ t('Select none') }}</button>
      <button type="button" class="btn btn-sm" :disabled="disabled" @click="setAll(null)">{{ t('Invert') }}</button>
      <button type="button" class="btn btn-sm btn-ghost-danger" :disabled="disabled || !chosen" @click="removeChosen"><i class="ti ti-trash me-1"></i>{{ t('Drop selected') }}</button>
    </div>
    <p class="wi-hint" :title="t('Shift-click selects a range.')">{{ t('{n} of {total} files selected', { n: chosen, total: items.length }) }}</p>
    <div class="wi-fb-grid" role="listbox" :aria-label="t('Files')" aria-multiselectable="true">
      <button
        v-for="(f, i) in shown"
        :key="f.title"
        type="button"
        class="wi-fb-tile"
        :class="{ 'is-on': f.on, 'is-missing': f.missing }"
        role="option"
        :aria-selected="f.on"
        :title="f.title"
        @click="click(i, $event)"
      >
        <span class="wi-fb-thumb">
          <img v-if="f.thumb" :src="f.thumb" :alt="label(f.title)" loading="lazy" />
          <i v-else class="ti ti-file-off" aria-hidden="true"></i>
          <i v-if="f.on" class="ti ti-circle-check-filled wi-fb-check" aria-hidden="true"></i>
        </span>
        <span class="wi-fb-name">{{ label(f.title) }}</span>
        <span v-if="f.shared" class="badge wi-fb-badge">{{ t('Shared') }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.wi-fb-filter { flex: 1 1 10rem; min-width: 0; width: auto; }
.wi-fb-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: .5rem; max-height: 620px; overflow-y: auto; padding: .25rem; margin-top: .5rem; }
.wi-fb-tile { position: relative; display: flex; flex-direction: column; gap: .25rem; padding: .35rem; border: 2px solid var(--z-border); border-radius: 8px; background: var(--z-bg, #fff); text-align: start; cursor: pointer; min-width: 0; font: inherit; color: inherit; }
.wi-fb-tile.is-on { border-color: var(--z-brand); background: color-mix(in srgb, var(--z-brand) 8%, transparent); }
.wi-fb-tile.is-missing { opacity: .6; }
.wi-fb-thumb { position: relative; display: flex; align-items: center; justify-content: center; aspect-ratio: 1; background: var(--z-bg-muted, #f4f4f4); border-radius: 6px; overflow: hidden; }
.wi-fb-thumb img { max-width: 100%; max-height: 100%; object-fit: contain; }
.wi-fb-thumb .ti-file-off { font-size: 2rem; color: var(--z-fg-muted); }
.wi-fb-check { position: absolute; top: .25rem; inset-inline-end: .25rem; color: var(--z-brand); font-size: 1.25rem; background: #fff; border-radius: 50%; }
.wi-fb-name { font-size: .75rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wi-fb-badge { position: absolute; top: .5rem; inset-inline-start: .5rem; font-size: .65rem; }
@media (max-width: 480px) { .wi-fb-grid { grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); } }
</style>
