<script setup lang="ts">
import { ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import MissingFinder from '@/components/missing/MissingFinder.vue';
import UnconnectedFinder from '@/components/missing/UnconnectedFinder.vue';

type Tab = 'missing' | 'unconnected';
const TABS: { value: Tab; label: string; icon: string }[] = [
  { value: 'missing', label: 'Missing', icon: 'file-plus' },
  { value: 'unconnected', label: 'Unconnected', icon: 'unlink' },
];

const q = useRoute().query.tab;
const tab = ref<Tab>(q === 'unconnected' || q === 'missing' ? q : readStore<Tab>('wi-missing-tab', 'missing'));
watch(tab, (v) => writeStore('wi-missing-tab', v));
</script>

<template>
  <div class="wi-tool wi-missing">
    <div class="card wi-tabs-card">
      <div class="card-header">
        <ul class="nav nav-tabs card-header-tabs" role="tablist">
          <li v-for="x in TABS" :key="x.value" class="nav-item">
            <button type="button" class="nav-link" :class="{ active: tab === x.value }" role="tab" :aria-selected="tab === x.value" @click="tab = x.value"><i :class="`ti ti-${x.icon} me-1`"></i>{{ t(x.label) }}</button>
          </li>
        </ul>
      </div>
    </div>
    <KeepAlive>
      <MissingFinder v-if="tab === 'missing'" />
      <UnconnectedFinder v-else />
    </KeepAlive>
  </div>
</template>

<style scoped>
.wi-tabs-card { margin-bottom: 1rem; }
</style>
