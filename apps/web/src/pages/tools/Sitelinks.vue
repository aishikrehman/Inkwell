<script setup lang="ts">
import { ref, watch } from 'vue';
import { boot } from '@/lib/api';
import { t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { usePrefill } from '@/lib/prefill';
import LoginCard from '@/components/LoginCard.vue';
import CheckTab from '@/components/sitelinks/CheckTab.vue';
import PagesTab from '@/components/sitelinks/PagesTab.vue';

const pre = usePrefill();
const active = ref(pre.qid ? 'check' : pre.title ? 'pages' : readStore<string>('wi-sitelinks-tab', 'pages'));
watch(active, (v) => writeStore('wi-sitelinks-tab', v));
const TABS = [
  { name: 'pages', label: 'Pages', icon: 'link' },
  { name: 'check', label: 'Check item', icon: 'list-check' },
];
</script>

<template>
  <div class="wi-tool wi-sitelinks">
    <LoginCard v-if="!boot.user" :what="t('Log in to change sitelinks.')" />
    <ul class="nav nav-tabs mb-3" role="tablist">
      <li v-for="tab in TABS" :key="tab.name" class="nav-item">
        <button type="button" class="nav-link" :class="{ active: active === tab.name }" role="tab" :aria-selected="active === tab.name" @click="active = tab.name"><i :class="`ti ti-${tab.icon} me-1`"></i>{{ t(tab.label) }}</button>
      </li>
    </ul>
    <div v-show="active === 'pages'" role="tabpanel"><PagesTab /></div>
    <div v-show="active === 'check'" role="tabpanel"><CheckTab /></div>
  </div>
</template>
