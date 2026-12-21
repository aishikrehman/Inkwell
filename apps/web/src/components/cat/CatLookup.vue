<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { get } from '@/lib/api';
import { t } from '@/lib/i18n';
import type { CatStatus } from './shared';

const props = defineProps<{ wiki: string; modelValue: string; placeholder?: string; disabled?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [value: string]; enter: []; backspaceEmpty: [] }>();

const items = ref<CatStatus[]>([]);
const open = ref(false);
const hi = ref(-1);
const heading = ref('');
const loading = ref(false);
const uid = `wi-catlk-${Math.random().toString(36).slice(2, 8)}`;
let timer: ReturnType<typeof setTimeout> | null = null;
let seq = 0;

watch(() => props.modelValue, (v) => { if (!v) { items.value = []; heading.value = ''; } });
const shown = computed(() => items.value.slice(0, 30));

function suggest(v: string) {
  if (timer) clearTimeout(timer);
  heading.value = '';
  if (!v.trim() || !props.wiki) { items.value = []; return; }
  const mine = ++seq;
  timer = setTimeout(async () => {
    loading.value = true;
    try {
      const r = await get<{ items: CatStatus[] }>(`/api/cat/suggest?wiki=${encodeURIComponent(props.wiki)}&q=${encodeURIComponent(v)}`);
      if (mine === seq) { items.value = r.items; hi.value = -1; open.value = true; }
    } catch {
      if (mine === seq) items.value = [];
    } finally {
      if (mine === seq) loading.value = false;
    }
  }, 200);
}

async function walk(dir: 'sub' | 'parent') {
  const from = shown.value[hi.value]?.name || props.modelValue.trim();
  if (!from || !props.wiki) return;
  const mine = ++seq;
  loading.value = true;
  try {
    const r = await get<{ items: CatStatus[] }>(`/api/cat/tree?wiki=${encodeURIComponent(props.wiki)}&category=${encodeURIComponent(from)}&dir=${dir}`);
    if (mine !== seq) return;
    heading.value = dir === 'sub' ? t('Subcategories of {name}', { name: from }) : t('Parent categories of {name}', { name: from });
    items.value = r.items;
    hi.value = r.items.length ? 0 : -1;
    open.value = true;
  } catch {
    if (mine === seq) items.value = [];
  } finally {
    if (mine === seq) loading.value = false;
  }
}

function typed(e: Event) {
  const v = (e.target as HTMLInputElement).value;
  emit('update:modelValue', v);
  suggest(v);
}

function choose(it: CatStatus) {
  seq++;
  emit('update:modelValue', it.name);
  open.value = false;
  items.value = [];
  heading.value = '';
}

function keydown(e: KeyboardEvent) {
  const n = shown.value.length;
  if (e.key === 'ArrowDown' && n) { e.preventDefault(); open.value = true; hi.value = (hi.value + 1) % n; }
  else if (e.key === 'ArrowUp' && n) { e.preventDefault(); open.value = true; hi.value = (hi.value - 1 + n) % n; }
  else if (e.key === 'PageDown') { e.preventDefault(); void walk('sub'); }
  else if (e.key === 'PageUp') { e.preventDefault(); void walk('parent'); }
  else if (e.key === 'Escape') { if (open.value) { e.preventDefault(); e.stopPropagation(); } cancel(); }
  else if (e.key === 'Enter') {
    if (open.value && hi.value >= 0 && shown.value[hi.value]) { e.preventDefault(); choose(shown.value[hi.value]); }
    cancel();
    setTimeout(() => emit('enter'), 0);
  } else if (e.key === 'Backspace' && !props.modelValue) emit('backspaceEmpty');
}

function cancel() {
  if (timer) clearTimeout(timer);
  seq++;
  loading.value = false;
  open.value = false;
}

function blur() {
  setTimeout(() => { open.value = false; }, 150);
}
</script>

<template>
  <div class="wi-lookup wi-catlk">
    <div class="input-icon">
      <span class="input-icon-addon"><i class="ti" :class="loading ? 'ti-loader-2' : 'ti-folder'"></i></span>
      <input class="form-control" type="text" role="combobox" autocomplete="off" spellcheck="false" autocapitalize="off"
        :aria-expanded="open && shown.length > 0" :aria-controls="uid" :aria-activedescendant="hi >= 0 ? `${uid}-${hi}` : undefined"
        :aria-label="placeholder || t('Category name')" :title="t('↑↓ choose, Enter picks, Esc closes, PageDown subcategories, PageUp parent categories')"
        :value="modelValue" :placeholder="placeholder || t('Category name')" :disabled="disabled"
        @input="typed" @focus="open = items.length > 0" @blur="blur" @keydown="keydown" />
    </div>
    <div v-if="open && !disabled && (shown.length || heading)" :id="uid" class="z-suggest-list list-group" role="listbox">
      <div v-if="heading" class="list-group-item text-secondary small wi-catlk-head"><i class="ti ti-sitemap me-1"></i>{{ heading }}</div>
      <button v-for="(it, i) in shown" :id="`${uid}-${i}`" :key="it.name" type="button" role="option" class="list-group-item list-group-item-action" :class="{ active: i === hi }" :aria-selected="i === hi" @mousedown.prevent="choose(it)">
        <span class="fw-medium" :class="{ 'wi-catlk-red': !it.exists }">{{ it.name }}</span>
        <span v-if="!it.exists" class="badge bg-red-lt ms-1">{{ t('does not exist') }}</span>
        <span v-else-if="it.redirect" class="badge bg-yellow-lt ms-1">→ {{ it.redirect.to }}</span>
      </button>
      <div v-if="!shown.length" class="list-group-item text-secondary small">{{ t('No matching category') }}</div>
    </div>
  </div>
</template>

<style scoped>
.wi-catlk-red { color: var(--z-red); }
.wi-catlk-head { position: sticky; top: 0; background: var(--z-surface-2); }
</style>
