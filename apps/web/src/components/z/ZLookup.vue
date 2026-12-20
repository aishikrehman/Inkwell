<script setup lang="ts">
import { computed, ref, watch } from 'vue';

export type LookupItem = { value: string; label: string; sub?: string };
const props = defineProps<{ modelValue: string; items: LookupItem[]; placeholder?: string; disabled?: boolean; invalid?: boolean; noResults?: string; icon?: string; label?: string; limit?: number }>();
const emit = defineEmits<{ 'update:modelValue': [value: string]; select: [value: string]; blur: []; keydown: [e: KeyboardEvent] }>();

const open = ref(false);
const hi = ref(-1);
const shown = computed(() => props.items.slice(0, props.limit ?? 50));
watch(() => props.items, () => { hi.value = -1; });

function input(e: Event) {
  emit('update:modelValue', (e.target as HTMLInputElement).value);
  open.value = true;
}
function choose(it: LookupItem) {
  emit('update:modelValue', it.value);
  emit('select', it.value);
  open.value = false;
}
function key(e: KeyboardEvent) {
  const n = shown.value.length;
  if (e.key === 'ArrowDown' && n) { e.preventDefault(); open.value = true; hi.value = (hi.value + 1) % n; }
  else if (e.key === 'ArrowUp' && n) { e.preventDefault(); open.value = true; hi.value = (hi.value - 1 + n) % n; }
  else if (e.key === 'Escape') open.value = false;
  else if (e.key === 'Enter' && open.value && hi.value >= 0 && shown.value[hi.value]) { e.preventDefault(); choose(shown.value[hi.value]); }
  emit('keydown', e);
}
function blur() {
  setTimeout(() => { open.value = false; }, 150);
  emit('blur');
}
</script>

<template>
  <div class="wi-lookup">
    <div :class="icon ? 'input-icon' : ''">
      <span v-if="icon" class="input-icon-addon"><i :class="`ti ti-${icon}`"></i></span>
      <input class="form-control" :class="{ 'is-invalid': invalid }" type="text" role="combobox" autocomplete="off" spellcheck="false" autocapitalize="off"
        :aria-expanded="open && (shown.length > 0 || !!noResults)" :aria-label="label || placeholder" :value="modelValue" :placeholder="placeholder" :disabled="disabled"
        @input="input" @focus="open = true" @blur="blur" @keydown="key" />
    </div>
    <div v-if="open && !disabled && (shown.length || (noResults && modelValue.trim()))" class="z-suggest-list list-group" role="listbox">
      <button v-for="(it, i) in shown" :key="it.value" type="button" role="option" class="list-group-item list-group-item-action" :class="{ active: i === hi }" :aria-selected="i === hi" @mousedown.prevent="choose(it)">
        <span class="fw-medium">{{ it.label }}</span><span v-if="it.sub" class="text-secondary small ms-1">{{ it.sub }}</span>
      </button>
      <div v-if="!shown.length" class="list-group-item text-secondary small">{{ noResults }}</div>
    </div>
  </div>
</template>
