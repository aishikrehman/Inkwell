<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { post } from '@/lib/api';
import { errText, lang, t } from '@/lib/i18n';
import { usePrefill } from '@/lib/prefill';
import { itemUrl, normQid } from '@/components/wdmerge/shared';
import type { CheckState, ItemCheck } from './types';

const preQid = usePrefill().qid;
const input = ref(preQid);
const loading = ref(false);
const error = ref('');
const result = ref<ItemCheck | null>(null);
const problemsOnly = ref(false);

const BADGE: Record<CheckState, string> = { ok: 'bg-green-lt', missing: 'bg-red-lt', redirect: 'bg-yellow-lt', disambig: 'bg-yellow-lt', notdisambig: 'bg-yellow-lt', otheritem: 'bg-red-lt', unknownwiki: 'bg-secondary-lt', error: 'bg-red-lt' };
const TEXT: Record<CheckState, string> = {
  ok: 'OK',
  missing: 'Page does not exist',
  redirect: 'Page is a redirect',
  disambig: 'Page is a disambiguation page, the item is not',
  notdisambig: 'The item is a disambiguation item, the page is not',
  otheritem: 'Page is connected to another item',
  unknownwiki: 'Unknown wiki',
  error: 'Could not check',
};

const shown = computed(() => (result.value ? result.value.links.filter((l) => !problemsOnly.value || l.state !== 'ok') : []));
const problems = computed(() => result.value?.links.filter((l) => l.state !== 'ok').length || 0);

async function run() {
  const q = normQid(input.value);
  error.value = '';
  if (!q) { error.value = t('Give a valid Q-id.'); return; }
  loading.value = true;
  try {
    result.value = await post<ItemCheck>('/api/sitelinks/check', { qid: q, lang: lang.value });
  } catch (e) {
    error.value = errText(e);
    result.value = null;
  } finally {
    loading.value = false;
  }
}
onMounted(() => { if (preQid) void run(); });
</script>

<template>
  <div class="row g-3">
    <div class="col-xl-4 wi-col">
      <div class="card">
        <div class="card-body">
          <form @submit.prevent="run">
            <label class="form-label" for="sl-check">{{ t('Wikidata item') }}</label>
            <input id="sl-check" v-model="input" class="form-control" placeholder="Q42" autocomplete="off" />
            <p class="wi-hint mt-1">{{ t('Every sitelink of the item is opened on its wiki to see that the page exists, is not a redirect, and matches the item on disambiguation.') }}</p>
            <div class="wi-actions"><button type="submit" class="btn btn-primary" :disabled="loading"><i class="ti ti-list-check me-1"></i>{{ loading ? t('Checking…') : t('Check') }}</button></div>
          </form>
          <label class="form-check"><input v-model="problemsOnly" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Show problems only') }}</span></label>
        </div>
      </div>
    </div>
    <div class="col-xl-8 wi-col">
      <div v-if="error" class="alert alert-danger wi-alert"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>
      <div v-if="result" class="card">
        <div class="card-header wi-row">
          <h3 class="card-title wi-grow"><a :href="itemUrl(result.qid)" target="_blank" rel="noopener">{{ result.qid }}</a> {{ result.label }}</h3>
          <span v-if="result.isDisambig" class="badge bg-blue-lt">{{ t('disambiguation item') }}</span>
          <span class="badge" :class="problems ? 'bg-yellow-lt' : 'bg-green-lt'">{{ t('{n} problems', { n: problems }) }}</span>
        </div>
        <div v-if="result.description || result.redirectTo" class="card-body pb-0">
          <p class="wi-hint">{{ result.description }}<template v-if="result.redirectTo"> · {{ t('redirect to {id}', { id: result.redirectTo }) }}</template></p>
        </div>
        <div v-if="!shown.length" class="card-body"><p class="wi-hint">{{ result.links.length ? t('All sitelinks look fine.') : t('This item has no sitelinks.') }}</p></div>
        <div v-else class="table-responsive">
          <table class="table card-table table-sm">
            <thead><tr><th>{{ t('Wiki') }}</th><th>{{ t('Page') }}</th><th>{{ t('Status') }}</th></tr></thead>
            <tbody>
              <tr v-for="l in shown" :key="l.site">
                <td><code>{{ l.site }}</code></td>
                <td class="wi-wrap"><a v-if="l.url" :href="l.url" target="_blank" rel="noopener">{{ l.title }}</a><span v-else>{{ l.title }}</span></td>
                <td>
                  <span class="badge" :class="BADGE[l.state]">{{ t(TEXT[l.state]) }}</span>
                  <div v-if="l.target" class="wi-hint">→ {{ l.target }}</div>
                  <div v-if="l.state === 'otheritem' && l.pageQid" class="wi-hint"><a :href="itemUrl(l.pageQid)" target="_blank" rel="noopener">{{ l.pageQid }}</a></div>
                  <div v-if="l.message" class="wi-hint">{{ l.message }}</div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-wrap { overflow-wrap: anywhere; }
</style>
