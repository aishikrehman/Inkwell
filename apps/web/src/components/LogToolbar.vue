<script setup lang="ts">
import { computed } from 'vue';
import { t } from '@/lib/i18n';

const props = defineProps<{ statuses: { value: string; label: string; count: number }[]; failed: number }>();
const filter = defineModel<string>('filter', { required: true });
const search = defineModel<string>('search', { required: true });
const emit = defineEmits<{ download: [format: 'txt' | 'csv']; copyFailed: [] }>();

const buttons = computed(() => [
  { value: 'all', label: `${t('All')} (${props.statuses.reduce((n, s) => n + s.count, 0)})`, disabled: false },
  ...props.statuses.map((s) => ({ value: s.value, label: `${t(s.label)} (${s.count})`, disabled: !s.count })),
]);
</script>

<template>
  <div class="wi-logbar">
    <div class="z-seg wi-logbar-filters" role="group">
      <button v-for="b in buttons" :key="b.value" type="button" class="btn btn-sm" :class="{ active: filter === b.value }" :aria-pressed="filter === b.value" :disabled="b.disabled" @click="filter = b.value">{{ b.label }}</button>
    </div>
    <div class="wi-row wi-logbar-tools">
      <div class="input-icon wi-grow">
        <span class="input-icon-addon"><i class="ti ti-search"></i></span>
        <input v-model="search" type="search" class="form-control form-control-sm" :placeholder="t('Search the log')" :aria-label="t('Search the log')" />
      </div>
      <button type="button" class="btn btn-sm btn-ghost-secondary" @click="emit('download', 'txt')"><i class="ti ti-download me-1"></i>TXT</button>
      <button type="button" class="btn btn-sm btn-ghost-secondary" @click="emit('download', 'csv')"><i class="ti ti-file-spreadsheet me-1"></i>CSV</button>
      <button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="!failed" @click="emit('copyFailed')"><i class="ti ti-copy me-1"></i>{{ t('Copy failed titles') }}</button>
    </div>
  </div>
</template>
