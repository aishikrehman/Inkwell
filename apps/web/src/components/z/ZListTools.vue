<script setup lang="ts">
import { computed } from 'vue';
import { t } from '@/lib/i18n';

const text = defineModel<string>({ required: true });
defineProps<{ disabled?: boolean }>();

const raw = computed(() => text.value.split('\n').map((x) => x.trim()).filter(Boolean));
const unique = computed(() => new Set(raw.value).size);
const dupes = computed(() => raw.value.length - unique.value);

function dedupe() { text.value = [...new Set(raw.value)].join('\n'); }
function sort() { text.value = [...raw.value].sort((a, b) => a.localeCompare(b)).join('\n'); }
</script>

<template>
  <div class="wi-listtools">
    <span class="badge bg-blue-lt" :title="t('Lines')"><i class="ti ti-list me-1"></i>{{ t('{n} lines', { n: raw.length }) }}</span>
    <span v-if="dupes" class="badge bg-red-lt">{{ t('Duplicates: {n}', { n: dupes }) }}</span>
    <span class="wi-grow"></span>
    <button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="disabled || !dupes" @click="dedupe"><i class="ti ti-copy-off me-1"></i>{{ t('Remove duplicates') }}</button>
    <button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="disabled || raw.length < 2" @click="sort"><i class="ti ti-sort-ascending-letters me-1"></i>{{ t('Sort') }}</button>
    <button type="button" class="btn btn-sm btn-ghost-danger" :disabled="disabled || !text" @click="text = ''"><i class="ti ti-eraser me-1"></i>{{ t('Clear') }}</button>
  </div>
</template>
