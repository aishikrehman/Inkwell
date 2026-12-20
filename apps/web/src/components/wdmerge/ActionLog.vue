<script setup lang="ts">
import { t } from '@/lib/i18n';
import type { LogEntry } from './shared';

defineProps<{ entries: LogEntry[] }>();
defineEmits<{ clear: [] }>();
const ICON = { success: 'circle-check', error: 'alert-circle', info: 'info-circle' } as const;
</script>

<template>
  <div class="card">
    <div class="card-header wi-row">
      <h3 class="card-title wi-grow"><i class="ti ti-list-details me-1"></i>{{ t('Log') }}</h3>
      <button v-if="entries.length" type="button" class="btn btn-sm btn-ghost-secondary" @click="$emit('clear')">{{ t('Clear') }}</button>
    </div>
    <div v-if="!entries.length" class="card-body"><p class="wi-hint">{{ t('Nothing done yet.') }}</p></div>
    <ul v-else class="list-group list-group-flush wi-log">
      <li v-for="(e, i) in entries" :key="i" class="list-group-item wi-msg" :class="`is-${e.type === 'info' ? 'notice' : e.type}`">
        <i :class="`ti ti-${ICON[e.type]}`"></i>
        <span class="wi-grow">{{ e.text }}</span>
        <a v-if="e.href" :href="e.href" target="_blank" rel="noopener" class="ms-1"><i class="ti ti-external-link"></i></a>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.wi-log { max-height: 22rem; overflow: auto; }
.wi-log .list-group-item { margin: 0; }
</style>
