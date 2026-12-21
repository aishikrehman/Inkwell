<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { boot } from '@/lib/api';
import { t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { usePrefill } from '@/lib/prefill';
import LoginCard from '@/components/LoginCard.vue';
import ImportTab from '@/components/media/ImportTab.vue';
import TransferTab from '@/components/media/TransferTab.vue';
import RenameTab from '@/components/media/RenameTab.vue';
import SvgTab from '@/components/media/SvgTab.vue';
import AdminTab from '@/components/media/AdminTab.vue';
import FindTab from '@/components/media/FindTab.vue';

type Tab = 'import' | 'transfer' | 'rename' | 'svg' | 'admin' | 'find';
const TABS: { name: Tab; label: string; icon: string }[] = [
  { name: 'import', label: 'Upload', icon: 'cloud-upload' },
  { name: 'transfer', label: 'Transfer', icon: 'arrows-exchange' },
  { name: 'rename', label: 'Rename & replace', icon: 'file-pencil' },
  { name: 'svg', label: 'SVG', icon: 'vector' },
  { name: 'admin', label: 'Admin', icon: 'shield-check' },
  { name: 'find', label: 'Find images', icon: 'photo-search' },
];

usePrefill();
const route = useRoute();
const router = useRouter();
const one = (v: unknown) => (typeof v === 'string' ? v : Array.isArray(v) && typeof v[0] === 'string' ? v[0] : '');
const asTab = (v: string): Tab | null => TABS.find((x) => x.name === v)?.name || null;

const active = ref<Tab>(asTab(one(route.query.tab)) || readStore<Tab>('wi-media-tab', 'import'));
const seen = reactive(new Set<Tab>([active.value]));
const rename = ref({ from: '', to: '' });
const view = computed(() => one(route.query.view));

watch(() => route.query.tab, (v) => { const x = asTab(one(v)); if (x) active.value = x; });
watch(active, (v) => {
  seen.add(v);
  writeStore('wi-media-tab', v);
  if (one(route.query.tab) !== v) router.replace({ query: { ...route.query, tab: v, view: v === 'admin' ? route.query.view : undefined } });
}, { immediate: true });

function toRename(from: string, to: string) {
  rename.value = { from, to };
  active.value = 'rename';
}
</script>

<template>
  <div class="wi-tool wi-media" data-wm="red">
    <LoginCard v-if="!boot.user" :what="t('Log in to upload, move or change files.')" />
    <div class="md-tabs-wrap">
      <ul class="nav nav-tabs md-tabs" role="tablist">
        <li v-for="tab in TABS" :key="tab.name" class="nav-item" role="presentation">
          <button :id="`md-tab-${tab.name}`" type="button" class="nav-link" :class="{ active: active === tab.name }" role="tab" :aria-selected="active === tab.name" :aria-controls="`md-panel-${tab.name}`" @click="active = tab.name">
            <i :class="`ti ti-${tab.icon} me-1`" aria-hidden="true"></i>{{ t(tab.label) }}
          </button>
        </li>
      </ul>
    </div>
    <div v-if="seen.has('import')" v-show="active === 'import'" id="md-panel-import" role="tabpanel" aria-labelledby="md-tab-import"><ImportTab /></div>
    <div v-if="seen.has('transfer')" v-show="active === 'transfer'" id="md-panel-transfer" role="tabpanel" aria-labelledby="md-tab-transfer"><TransferTab /></div>
    <div v-if="seen.has('rename')" v-show="active === 'rename'" id="md-panel-rename" role="tabpanel" aria-labelledby="md-tab-rename"><RenameTab :from="rename.from" :to="rename.to" /></div>
    <div v-if="seen.has('svg')" v-show="active === 'svg'" id="md-panel-svg" role="tabpanel" aria-labelledby="md-tab-svg"><SvgTab /></div>
    <div v-if="seen.has('admin')" v-show="active === 'admin'" id="md-panel-admin" role="tabpanel" aria-labelledby="md-tab-admin"><AdminTab :view="view" @replace="toRename" /></div>
    <div v-if="seen.has('find')" v-show="active === 'find'" id="md-panel-find" role="tabpanel" aria-labelledby="md-tab-find"><FindTab /></div>
  </div>
</template>

<style scoped>
.md-tabs-wrap { overflow-x: auto; overflow-y: hidden; scrollbar-width: thin; }
.md-tabs { flex-wrap: nowrap; min-width: max-content; }
.md-tabs .nav-link { min-height: 44px; white-space: nowrap; }
</style>
