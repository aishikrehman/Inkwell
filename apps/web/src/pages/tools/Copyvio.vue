<script setup lang="ts">
import { onBeforeUnmount, reactive, ref, watch } from 'vue';
import { get } from '@/lib/api';
import { errText, formatDate, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { usePrefill } from '@/lib/prefill';
import { target } from '@/lib/wikis';
import ZField from '@/components/z/ZField.vue';
import ZFold from '@/components/z/ZFold.vue';
import CvResult from '@/components/copyvio/CvResult.vue';
import type { CvResultData } from '@/components/copyvio/types';

interface NewPage { title: string; revid: number; user: string; timestamp: string; size: number }
const KEY = 'wi-settings:copyvio';
const s = reactive({ engine: false, links: true, ...readStore<Partial<{ engine: boolean; links: boolean }>>(KEY, {}) });
watch(s, (v) => writeStore(KEY, v), { deep: true });

const pre = usePrefill();
const what = ref<'page' | 'revision'>('page');
const title = ref(pre.title);
const oldid = ref('');
const url = ref('');
const result = ref<CvResultData | null>(null);
const loading = ref(false);
const error = ref('');
const elapsed = ref(0);
let timer = 0;
onBeforeUnmount(() => window.clearInterval(timer));

const newPages = ref<NewPage[]>([]);
const npLoading = ref(false);

async function run(compare = '', noCache = false) {
  if (!target.value) { error.value = t('Choose a wiki first.'); return; }
  const p = new URLSearchParams({ wiki: target.value });
  if (what.value === 'revision') {
    if (!/^\d+$/.test(oldid.value.trim())) { error.value = t('Give a revision id.'); return; }
    p.set('oldid', oldid.value.trim());
  } else {
    if (!title.value.trim()) { error.value = t('Give a title.'); return; }
    p.set('title', title.value.trim());
  }
  if (compare) p.set('url', compare);
  if (s.engine) p.set('engine', '1');
  if (!s.links) p.set('links', '0');
  if (noCache) p.set('nocache', '1');
  error.value = '';
  result.value = null;
  loading.value = true;
  elapsed.value = 0;
  const start = Date.now();
  window.clearInterval(timer);
  timer = window.setInterval(() => { elapsed.value = Math.round((Date.now() - start) / 1000); }, 1000);
  try {
    result.value = await get<CvResultData>(`/api/copyvio/check?${p}`);
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.value = false;
    window.clearInterval(timer);
  }
}

function compareWith(u: string) {
  url.value = u;
  void run(u);
}

async function loadNew() {
  if (!target.value) return;
  npLoading.value = true;
  try {
    newPages.value = (await get<{ pages: NewPage[] }>(`/api/copyvio/newpages?wiki=${encodeURIComponent(target.value)}`)).pages;
  } catch (e) {
    error.value = errText(e);
  } finally {
    npLoading.value = false;
  }
}

function pick(p: NewPage) {
  what.value = 'page';
  title.value = p.title;
  url.value = '';
  void run();
}
watch(target, () => { newPages.value = []; result.value = null; });
</script>

<template>
  <div class="wi-tool wi-copyvio">
    <div class="row g-3">
      <div class="col-12 col-xl-4 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-file-search me-1"></i>{{ t('What to check') }}</h3></div>
          <div class="card-body">
            <div class="btn-group w-100 mb-3" role="group" :aria-label="t('What to check')">
              <button type="button" class="btn" :class="{ active: what === 'page' }" :aria-pressed="what === 'page'" @click="what = 'page'"><i class="ti ti-file me-1"></i>{{ t('Page') }}</button>
              <button type="button" class="btn" :class="{ active: what === 'revision' }" :aria-pressed="what === 'revision'" @click="what = 'revision'"><i class="ti ti-history me-1"></i>{{ t('Revision') }}</button>
            </div>
            <ZField v-if="what === 'page'" :label="t('Page')"><input v-model="title" class="form-control" @keydown.enter="run(url.trim())" /></ZField>
            <ZField v-else :label="t('Revision id')"><input v-model="oldid" class="form-control" inputmode="numeric" @keydown.enter="run(url.trim())" /></ZField>
            <ZField :label="t('Compare with a URL')" :help="t('Optional. Empty searches the web and the links on the page.')">
              <input v-model="url" class="form-control" type="url" placeholder="https://" />
            </ZField>
            <label class="form-check"><input v-model="s.links" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Check the links on the page') }}</span></label>
            <label class="form-check"><input v-model="s.engine" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Search the web (slower)') }}</span></label>
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="loading || !target" @click="run(url.trim())"><i class="ti ti-shield-search me-1"></i>{{ t('Check') }}</button>
              <button v-if="result" type="button" class="btn btn-ghost-secondary" :disabled="loading" @click="run(url.trim(), true)"><i class="ti ti-refresh me-1"></i>{{ t('Check again') }}</button>
            </div>
          </div>
        </div>

        <ZFold :title="t('New pages')" icon="file-plus" @update:model-value="(o: boolean) => { if (o && !newPages.length) loadNew(); }">
          <div v-if="npLoading" class="text-secondary">{{ t('Loading…') }}</div>
          <ul v-else-if="newPages.length" class="list-group list-group-flush wi-cv-np">
            <li v-for="p in newPages" :key="p.revid" class="list-group-item list-group-item-action" role="button" tabindex="0" @click="pick(p)" @keydown.enter="pick(p)">
              <div class="fw-bold wi-cv-t">{{ p.title }}</div>
              <div class="small text-secondary">{{ p.user }} · {{ formatDate(p.timestamp) }} · {{ t('{n} bytes', { n: p.size }) }}</div>
            </li>
          </ul>
          <div v-else class="text-secondary">{{ t('No new pages.') }}</div>
        </ZFold>
      </div>

      <div class="col-12 col-xl-8 wi-col">
        <div v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-report-search me-1"></i>{{ t('Result') }}</h3></div>
          <div v-if="loading" class="card-body text-secondary" role="status"><i class="ti ti-loader-2 me-1"></i>{{ t('Checking… {s} s. Searches can take a minute or two.', { s: elapsed }) }}</div>
          <div v-else-if="!result" class="card-body text-secondary">{{ t('Give a page or a revision and check it.') }}</div>
          <div v-else class="card-body"><CvResult :result="result" @compare="compareWith" /></div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-cv-np { max-height: 50vh; overflow: auto; margin: -.5rem -1rem; }
.wi-cv-np .list-group-item { min-height: 2.75rem; cursor: pointer; }
.wi-cv-t { overflow-wrap: anywhere; }
@media (prefers-reduced-motion: no-preference) { .ti-loader-2 { display: inline-block; animation: wi-cv-spin 1.2s linear infinite; } }
@keyframes wi-cv-spin { to { transform: rotate(360deg); } }
</style>
