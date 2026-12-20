<script setup lang="ts">
import { ref, watch } from 'vue';
import { t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import BrowseTab from '@/components/cat/BrowseTab.vue';
import BulkTab from '@/components/cat/BulkTab.vue';
import CatLog from '@/components/cat/CatLog.vue';
import EditTab from '@/components/cat/EditTab.vue';
import SyncTab from '@/components/cat/SyncTab.vue';
import ZToast from '@/components/z/ZToast.vue';
import ZToolHead from '@/components/z/ZToolHead.vue';

const active = ref(readStore<string>('wi-kitcat-tab', 'sync'));
watch(active, (v) => writeStore('wi-kitcat-tab', v));
const TABS = [
  { name: 'sync', label: 'Sync', icon: 'refresh' },
  { name: 'edit', label: 'Edit page', icon: 'pencil' },
  { name: 'bulk', label: 'Bulk', icon: 'stack-2' },
  { name: 'browse', label: 'Browse category', icon: 'list-search' },
];
</script>

<template>
  <div class="wi-tool wi-kitcat">
    <ZToolHead icon="category" wm="red" :description="t('Adds, removes, moves and syncs categories on many pages at once.')" />
    <div class="wi-split is-wide-first">
    <div class="card wi-tabs-card wi-main">
      <div class="card-header">
        <ul class="nav nav-tabs card-header-tabs" role="tablist">
          <li v-for="tab in TABS" :key="tab.name" class="nav-item">
            <button type="button" class="nav-link" :class="{ active: active === tab.name }" role="tab" :aria-selected="active === tab.name" @click="active = tab.name"><i :class="`ti ti-${tab.icon} me-1`"></i>{{ t(tab.label) }}</button>
          </li>
        </ul>
      </div>
      <div class="card-body">
        <div v-show="active === 'sync'" role="tabpanel"><SyncTab /></div>
        <div v-show="active === 'edit'" role="tabpanel"><EditTab /></div>
        <div v-show="active === 'bulk'" role="tabpanel"><BulkTab /></div>
        <div v-show="active === 'browse'" role="tabpanel"><BrowseTab /></div>
      </div>
    </div>
    <div class="wi-side"><CatLog /></div>
    </div>
    <ZToast />
  </div>
</template>
