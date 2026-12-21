<script setup lang="ts">
import { ref } from 'vue';
import { t } from '@/lib/i18n';
import { usePrefill } from '@/lib/prefill';
import EditTab from '@/components/studio/EditTab.vue';
import MigrateTab from '@/components/studio/MigrateTab.vue';

type Tab = 'edit' | 'migrate';
const pre = usePrefill();
const tab = ref<Tab>('edit');
const TABS: { value: Tab; label: string; icon: string }[] = [
  { value: 'edit', label: 'Edit and test', icon: 'code' },
  { value: 'migrate', label: 'Parameter migrator', icon: 'arrows-exchange' },
];
</script>

<template>
  <div class="wi-tool wi-studio" data-wm="blue">
    <div class="card wi-st-tabs">
      <div class="card-header">
        <ul class="nav nav-tabs card-header-tabs" role="tablist">
          <li v-for="x in TABS" :key="x.value" class="nav-item">
            <button type="button" class="nav-link" :class="{ active: tab === x.value }" role="tab" :aria-selected="tab === x.value" @click="tab = x.value"><i :class="`ti ti-${x.icon} me-1`"></i>{{ t(x.label) }}</button>
          </li>
        </ul>
      </div>
    </div>
    <KeepAlive>
      <EditTab v-if="tab === 'edit'" :initial="pre.title" />
      <MigrateTab v-else />
    </KeepAlive>
  </div>
</template>

<style scoped>
.wi-st-tabs { margin-bottom: 1rem; }
</style>
