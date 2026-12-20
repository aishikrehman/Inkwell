<script setup lang="ts">
import { ref, watch } from 'vue';
import { get } from '@/lib/api';
import { t } from '@/lib/i18n';
import ZLookup, { type LookupItem } from '@/components/z/ZLookup.vue';

const props = defineProps<{ wiki: string; modelValue: string; placeholder?: string; disabled?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [value: string]; enter: []; backspaceEmpty: [] }>();

const items = ref<LookupItem[]>([]);
let timer: ReturnType<typeof setTimeout> | null = null;
let seq = 0;

watch(() => props.modelValue, (v) => { if (!v) items.value = []; });

function typed(v: string) {
  emit('update:modelValue', v);
  if (timer) clearTimeout(timer);
  if (!v.trim() || !props.wiki) { items.value = []; return; }
  const mine = ++seq;
  timer = setTimeout(async () => {
    try {
      const r = await get<{ items: { name: string }[] }>(`/api/cat/suggest?wiki=${encodeURIComponent(props.wiki)}&q=${encodeURIComponent(v)}`);
      if (mine === seq) items.value = r.items.map((i) => ({ value: i.name, label: i.name }));
    } catch {
      if (mine === seq) items.value = [];
    }
  }, 200);
}

function picked(v: string) {
  seq++;
  items.value = [];
  emit('update:modelValue', v);
}

function keydown(e: KeyboardEvent) {
  if (e.key === 'Enter') setTimeout(() => emit('enter'), 0);
  else if (e.key === 'Backspace' && !props.modelValue) emit('backspaceEmpty');
}
</script>

<template>
  <ZLookup
    :model-value="modelValue"
    :items="items"
    :limit="8"
    :placeholder="placeholder || t('Category name')"
    :disabled="disabled"
    :no-results="t('No matching category')"
    icon="folder"
    @update:model-value="typed"
    @select="picked"
    @keydown="keydown"
  />
</template>
