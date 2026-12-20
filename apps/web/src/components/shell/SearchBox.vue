<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { t } from '@/lib/i18n';
import { ALL_PAGES, type NavPage } from './nav';

const router = useRouter();
const q = ref('');
const open = ref(false);
const at = ref(-1);

const items = computed<NavPage[]>(() => {
  const s = q.value.trim().toLowerCase();
  if (!s) return [];
  return ALL_PAGES.filter((p) => [p.label, t(p.label), p.description, t(p.description), p.path].some((x) => x.toLowerCase().includes(s))).slice(0, 8);
});

function go(p: NavPage | undefined) {
  if (!p) return;
  void router.push(p.path);
  q.value = '';
  open.value = false;
  at.value = -1;
  (document.activeElement as HTMLElement | null)?.blur();
}

function key(e: KeyboardEvent) {
  const n = items.value.length;
  if (e.key === 'ArrowDown' && n) { e.preventDefault(); open.value = true; at.value = (at.value + 1) % n; }
  else if (e.key === 'ArrowUp' && n) { e.preventDefault(); at.value = (at.value - 1 + n) % n; }
  else if (e.key === 'Escape') open.value = false;
}

function submit() {
  const s = q.value.trim().toLowerCase();
  const exact = ALL_PAGES.find((p) => [p.label, t(p.label)].some((x) => x.toLowerCase() === s));
  go(items.value[at.value] || exact || items.value[0]);
}
</script>

<template>
  <form role="search" class="z-search" @submit.prevent="submit">
    <i class="ti ti-search"></i>
    <input
      v-model="q"
      type="search"
      autocomplete="off"
      role="combobox"
      :aria-expanded="open && items.length > 0"
      aria-controls="wi-suggest"
      :aria-activedescendant="at >= 0 ? `wi-sg-${at}` : undefined"
      :placeholder="t('Search Wikimedia ToolKIT')"
      :aria-label="t('Search')"
      @focus="open = true"
      @input="open = true; at = -1"
      @blur="open = false"
      @keydown="key"
    >
    <ul v-show="open && items.length" id="wi-suggest" class="z-suggest" role="listbox">
      <li v-for="(p, n) in items" :id="`wi-sg-${n}`" :key="p.path + p.name" role="option" :aria-selected="n === at" :class="{ 'is-on': n === at }" @mousedown.prevent="go(p)" @mouseenter="at = n">
        <i :class="`ti ti-${p.icon}`"></i><span class="z-suggest-l">{{ t(p.label) }}</span><span class="z-suggest-s">{{ t(p.description) }}</span>
      </li>
    </ul>
  </form>
</template>
