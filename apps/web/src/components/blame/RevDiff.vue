<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import { get } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { target } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import type { Compare } from './types';

const props = defineProps<{ from: number; to: number }>();

const cache = new Map<string, Compare>();
const data = ref<Compare | null>(null);
const loading = ref(false);
const error = ref('');
let seq = 0;
let timer = 0;

async function load() {
  const my = ++seq;
  const key = `${target.value}|${props.from}|${props.to}`;
  error.value = '';
  const hit = cache.get(key);
  if (hit) { data.value = hit; loading.value = false; return; }
  loading.value = true;
  try {
    const r = await get<Compare>(`/api/blame/compare?wiki=${encodeURIComponent(target.value)}&from=${props.from}&to=${props.to}`);
    if (cache.size > 60) cache.delete(cache.keys().next().value as string);
    cache.set(key, r);
    if (my === seq) data.value = r;
  } catch (e) {
    if (my === seq) error.value = errText(e);
  } finally {
    if (my === seq) loading.value = false;
  }
}

watch(() => [props.from, props.to, target.value], () => {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void load(), 150);
}, { immediate: true });
onBeforeUnmount(() => window.clearTimeout(timer));
</script>

<template>
  <div class="wi-bl-diff" :aria-busy="loading">
    <div v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>
    <div v-else-if="loading && !data" class="text-secondary">{{ t('Loading…') }}</div>
    <template v-else-if="data">
      <div v-if="data.firstText !== null">
        <p class="text-secondary small"><i class="ti ti-file-plus me-1"></i>{{ t('This is the first revision of the page. All of its text was added here.') }}</p>
        <pre class="wi-bl-first">{{ data.firstText }}</pre>
      </div>
      <div v-else-if="!data.html" class="text-secondary"><i class="ti ti-equal me-1"></i>{{ t('No difference in the text.') }}</div>
      <DiffTable v-else :html="data.html" :class="{ 'wi-bl-stale': loading }" />
    </template>
  </div>
</template>

<style scoped>
.wi-bl-diff { min-width: 0; }
.wi-bl-first { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 60vh; overflow: auto; background: color-mix(in srgb, var(--z-green, #14866d) 10%, transparent); border-radius: .5rem; padding: .75rem; font-size: .875rem; line-height: 1.5; }
.wi-bl-stale { opacity: .6; }
</style>
