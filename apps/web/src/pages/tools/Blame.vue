<script setup lang="ts">
import { KeepAlive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { t } from '@/lib/i18n';
import { usePrefill } from '@/lib/prefill';
import { target } from '@/lib/wikis';
import BlameFinder from '@/components/blame/BlameFinder.vue';
import HistorySlider from '@/components/blame/HistorySlider.vue';

type Tab = 'find' | 'history';
const TABS: { value: Tab; label: string; icon: string }[] = [
  { value: 'find', label: 'Who added this text', icon: 'user-search' },
  { value: 'history', label: 'History slider', icon: 'history' },
];

const route = useRoute();
const one = (v: unknown) => (typeof v === 'string' ? v : Array.isArray(v) && typeof v[0] === 'string' ? v[0] : '');
const pre = usePrefill();
const title = ref(pre.title);
const text = one(route.query.text).slice(0, 2000);
const tab = ref<Tab>(one(route.query.tab) === 'history' || /^\d+$/.test(one(route.query.oldid)) ? 'history' : 'find');
const focus = ref(Number(one(route.query.oldid)) || 0);

function openHistory(revid: number) {
  focus.value = revid;
  tab.value = 'history';
}

watch(tab, () => window.scrollTo({ top: 0 }));
</script>

<template>
  <div class="wi-tool wi-blame">
    <div class="card wi-tabs-card">
      <div class="card-header">
        <ul class="nav nav-tabs card-header-tabs" role="tablist">
          <li v-for="x in TABS" :key="x.value" class="nav-item">
            <button type="button" class="nav-link" :class="{ active: tab === x.value }" role="tab" :aria-selected="tab === x.value" @click="tab = x.value"><i :class="`ti ti-${x.icon} me-1`"></i>{{ t(x.label) }}</button>
          </li>
        </ul>
      </div>
    </div>

    <div v-if="!target" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a wiki first.') }}</span></div>

    <BlameFinder v-show="tab === 'find'" v-model:title="title" :text="text" @history="openHistory" />
    <KeepAlive>
      <HistorySlider v-if="tab === 'history'" v-model:title="title" :focus="focus" />
    </KeepAlive>
  </div>
</template>

<style scoped>
.wi-tabs-card { margin-bottom: 1rem; }
</style>
