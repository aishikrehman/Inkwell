<script setup lang="ts">
import { computed } from 'vue';
import { t } from '@/lib/i18n';
import { colorOf, TOOLS } from '@/lib/tools';

const props = defineProps<{ wiki: string; title: string; exists: boolean }>();

const q = computed(() => ({ wiki: props.wiki, title: props.title }));
const ACTIONS = computed(() => [
  { id: 'drafts', to: { path: '/tool/drafts', query: q.value }, need: true },
  { id: 'batchmove', to: { path: '/tool/batchmove', query: q.value }, need: true },
  { id: 'redirects', to: { path: '/tool/redirects', query: q.value }, need: true },
  { id: 'linkfixer', to: { path: '/tool/linkfixer', query: { wiki: props.wiki, pages: props.title } }, need: true },
  { id: 'welcome', to: { path: '/tool/welcome', query: q.value }, need: false },
].flatMap((a) => {
  const tool = TOOLS.find((x) => x.id === a.id);
  return tool && (!a.need || props.exists) ? [{ ...a, label: tool.name, icon: tool.icon, wm: colorOf(tool.category) }] : [];
}));
</script>

<template>
  <div class="we-panel">
    <p class="wi-hint">{{ t('These open the full tool in a new tab with this page filled in.') }}</p>
    <div class="we-actions-grid">
      <router-link v-for="a in ACTIONS" :key="a.id" :to="a.to" class="btn btn-sm" target="_blank"><i :class="`ti ti-${a.icon} me-1 wm-text`" :data-wm="a.wm"></i>{{ t(a.label) }}</router-link>
    </div>
  </div>
</template>
