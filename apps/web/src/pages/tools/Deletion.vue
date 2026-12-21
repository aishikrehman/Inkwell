<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { get } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { usePrefill } from '@/lib/prefill';
import { pageUrl, target, targetWiki } from '@/lib/wikis';
import Nominate from '@/components/deletion/Nominate.vue';
import Closer from '@/components/deletion/Closer.vue';
import { EXAMPLE, type ConfigInfo } from '@/components/deletion/types';

type Tab = 'nominate' | 'close' | 'setup';
const TABS: { value: Tab; label: string; icon: string }[] = [
  { value: 'nominate', label: 'Nominate', icon: 'flag' },
  { value: 'close', label: 'Close (admins)', icon: 'gavel' },
  { value: 'setup', label: 'Setup', icon: 'settings' },
];
const pre = usePrefill();
const tab = ref<Tab>('nominate');
const info = ref<ConfigInfo | null>(null);
const loading = ref(false);
const error = ref('');
const ready = computed(() => !!info.value && (!!info.value.config.speedy || !!info.value.config.prod || info.value.config.venues.length > 0));

async function load(fresh = false) {
  info.value = null;
  error.value = '';
  if (!target.value) return;
  loading.value = true;
  try {
    info.value = await get<ConfigInfo>(`/api/deletion/config?wiki=${encodeURIComponent(target.value)}${fresh ? '&fresh=1' : ''}`);
    if (!ready.value) tab.value = 'setup';
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.value = false;
  }
}
watch(target, () => load(), { immediate: true });
const configUrl = computed(() => (info.value && targetWiki.value ? pageUrl(targetWiki.value, info.value.page) : '#'));
function copy() { navigator.clipboard?.writeText(EXAMPLE).catch(() => {}); }
</script>

<template>
  <div class="wi-tool wi-deletion">
    <div class="card wi-tabs-card">
      <div class="card-header">
        <ul class="nav nav-tabs card-header-tabs" role="tablist">
          <li v-for="x in TABS" :key="x.value" class="nav-item">
            <button type="button" class="nav-link" :class="{ active: tab === x.value }" role="tab" :aria-selected="tab === x.value" :disabled="x.value !== 'setup' && !ready" @click="tab = x.value"><i :class="`ti ti-${x.icon} me-1`"></i>{{ t(x.label) }}</button>
          </li>
        </ul>
      </div>
    </div>

    <div v-if="!target" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a wiki first.') }}</span></div>
    <div v-else-if="loading" class="text-secondary">{{ t('Loading…') }}</div>
    <div v-else-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>
    <template v-else-if="info">
      <Nominate v-if="tab === 'nominate' && ready" :wiki="target" :config="info.config" :title="pre.title" />
      <Closer v-else-if="tab === 'close' && ready" :wiki="target" :config="info.config" />
      <div v-else class="row g-3">
        <div class="col-12 col-xl-5 wi-col">
          <div class="card">
            <div class="card-header"><h3 class="card-title"><i class="ti ti-settings me-1"></i>{{ t('Setup for this wiki') }}</h3></div>
            <div class="card-body">
              <p class="mb-2">
                <span v-if="ready" class="badge bg-green-lt"><i class="ti ti-circle-check me-1"></i>{{ t('Ready') }}</span>
                <span v-else class="badge bg-yellow-lt"><i class="ti ti-alert-triangle me-1"></i>{{ t('Not set up') }}</span>
              </p>
              <ul class="wi-del-sum">
                <li><i class="ti ti-bolt me-1"></i>{{ t('Speedy deletion') }}: <strong>{{ info.config.speedy ? t('{n} criteria', { n: info.config.speedy.criteria.length }) : '—' }}</strong></li>
                <li><i class="ti ti-clock-hour-4 me-1"></i>{{ t('Proposed deletion') }}: <strong>{{ info.config.prod ? t('Yes') : '—' }}</strong></li>
                <li><i class="ti ti-messages me-1"></i>{{ t('Discussion venues') }}: <strong>{{ info.config.venues.map((v) => v.label).join(', ') || '—' }}</strong></li>
              </ul>
              <div v-for="w in info.warnings" :key="w" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ w }}</span></div>
              <div class="wi-actions">
                <a class="btn" :href="configUrl" target="_blank" rel="noopener"><i class="ti ti-external-link me-1"></i>{{ info.page }}</a>
                <button type="button" class="btn btn-ghost-secondary" @click="load(true)"><i class="ti ti-refresh me-1"></i>{{ t('Reload') }}</button>
              </div>
            </div>
          </div>
        </div>
        <div class="col-12 col-xl-7 wi-col">
          <div class="card">
            <div class="card-header">
              <h3 class="card-title"><i class="ti ti-code me-1"></i>{{ t('Example') }}</h3>
              <div class="card-actions"><button type="button" class="btn btn-sm" @click="copy"><i class="ti ti-copy me-1"></i>{{ t('Copy') }}</button></div>
            </div>
            <div class="card-body">
              <p class="small text-secondary">{{ t('Interface admins add a "deletion" key to {page}, written with the wiki’s own templates. Placeholders: {list}.', { page: info.page, list: '{page} {reason} {criteria} {discussion} {subpage} {creator} {user} {date} {logdate} {n} {result} {rationale}' }) }}</p>
              <pre class="wi-del-example">{{ EXAMPLE }}</pre>
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.wi-tabs-card { margin-bottom: 1rem; }
.wi-del-sum { list-style: none; padding: 0; margin: 0 0 .75rem; display: flex; flex-direction: column; gap: .375rem; overflow-wrap: anywhere; }
.wi-del-example { white-space: pre; overflow: auto; max-height: 28rem; margin: 0; padding: .75rem; border-radius: .5rem; background: var(--z-tint); font-size: .8125rem; line-height: 1.5; }
</style>
