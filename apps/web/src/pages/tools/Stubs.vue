<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { usePrefill } from '@/lib/prefill';
import { pageUrl, source, target, targetWiki } from '@/lib/wikis';
import PageListPicker from '@/components/PageListPicker.vue';
import ZEmpty from '@/components/z/ZEmpty.vue';
import ZField from '@/components/z/ZField.vue';
import FactsCard from '@/components/stubs/FactsCard.vue';
import SourceCard from '@/components/stubs/SourceCard.vue';
import StubTable from '@/components/stubs/StubTable.vue';
import { bytes, type StubDefaults, type StubFindResult, type StubFrom, type StubSection, type StubSource, type StubSources } from '@/components/stubs/types';

interface Settings { from: StubFrom; maxBytes: number; depth: number; limit: number; top: number; prefer: string }
const KEY = 'wi-settings:stubs';
const s = reactive<Settings>({ from: 'category', maxBytes: 3000, depth: 1, limit: 500, top: 8, prefer: '', ...readStore<Partial<Settings>>(KEY, {}) });
watch(s, (v) => writeStore(KEY, v), { deep: true });

const TABS: { value: StubFrom; label: string; icon: string }[] = [
  { value: 'category', label: 'Stub category', icon: 'category' },
  { value: 'template', label: 'Stub template', icon: 'template' },
  { value: 'short', label: 'Short pages', icon: 'file-text' },
  { value: 'list', label: 'Page list', icon: 'list' },
];

const names = reactive<Record<'category' | 'template', string>>({ category: '', template: '' });
const nameKey = () => `wi-stubs-names:${target.value}`;
const defaults = ref<StubDefaults | null>(null);
const listText = ref('');
const found = ref<StubFindResult | null>(null);
const finding = ref(false);
const findError = ref('');

const pre = usePrefill();
const article = ref(pre.title);
const detail = ref<StubSources | null>(null);
const loading = ref(false);
const error = ref('');
let ticket = 0;

const listTitles = computed(() => [...new Set(listText.value.split('\n').map((x) => x.replace(/_/g, ' ').trim()).filter(Boolean))]);
const wikiLink = (title: string) => (targetWiki.value ? pageUrl(targetWiki.value, title) : '#');
const maxSize = computed(() => Math.max(1, ...(detail.value?.sources || []).map((x) => x.size)));
const canFind = computed(() => !!target.value && !finding.value && (s.from === 'short' || (s.from === 'list' ? !!listTitles.value.length : !!names[s.from].trim())));
const suggestion = computed(() => {
  const d = defaults.value;
  if (!d) return [];
  if (s.from === 'category') return d.category ? [d.category] : [];
  if (s.from === 'template') return [d.template, d.asbox].filter((x): x is string => !!x);
  return [];
});

async function loadDefaults() {
  defaults.value = null;
  Object.assign(names, { category: '', template: '' }, readStore<Partial<typeof names>>(nameKey(), {}));
  if (!target.value) return;
  const w = target.value;
  try {
    const d = await get<StubDefaults>(`/api/stubs/defaults?wiki=${encodeURIComponent(w)}`);
    if (w !== target.value) return;
    defaults.value = d;
    if (!names.category && d.category) names.category = d.category;
    if (!names.template && (d.template || d.asbox)) names.template = (d.template || d.asbox)!;
  } catch {}
}
watch(target, () => { found.value = null; detail.value = null; void loadDefaults(); }, { immediate: true });
watch(names, (v) => { if (target.value) writeStore(nameKey(), { ...v }); }, { deep: true });

function addTitles(list: string[], replace = false) {
  listText.value = [...new Set([...(replace ? [] : listTitles.value), ...list])].join('\n');
}

async function find() {
  if (!canFind.value) return;
  finding.value = true;
  findError.value = '';
  found.value = null;
  try {
    found.value = await post<StubFindResult>('/api/stubs/find', {
      wiki: target.value, from: s.from, name: s.from === 'category' || s.from === 'template' ? names[s.from].trim() : undefined,
      titles: s.from === 'list' ? listTitles.value.slice(0, 500) : undefined, maxBytes: s.maxBytes, depth: s.depth, limit: s.limit,
    });
  } catch (e) {
    findError.value = errText(e);
  } finally {
    finding.value = false;
  }
}

async function open(title?: string) {
  if (title) article.value = title;
  const tt = article.value.trim();
  if (!tt || !target.value) return;
  const mine = ++ticket;
  loading.value = true;
  error.value = '';
  detail.value = null;
  try {
    const prefer = s.prefer.split(',').map((x) => x.trim()).filter(Boolean).join(',');
    const r = await get<StubSources>(`/api/stubs/sources?wiki=${encodeURIComponent(target.value)}&title=${encodeURIComponent(tt)}&top=${s.top}${prefer ? `&prefer=${encodeURIComponent(prefer)}` : ''}`);
    if (mine === ticket) detail.value = r;
  } catch (e) {
    if (mine === ticket) error.value = errText(e);
  } finally {
    if (mine === ticket) loading.value = false;
  }
}
if (pre.title) void open();

function translateQuery(src: StubSource, sec: StubSection | null): Record<string, string> {
  return { wiki: target.value, from: src.wiki, title: src.title, ...(sec ? { section: sec.index } : {}) };
}
function toTranslate(src: StubSource) { source.value = src.wiki; }
</script>

<template>
  <div class="wi-tool wi-stubs" data-wm="blue">
    <div v-if="!target" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a wiki first.') }}</span></div>

    <div class="row g-3">
      <div class="col-12 col-xl-5 wi-col">
        <div class="card">
          <div class="card-header">
            <ul class="nav nav-tabs card-header-tabs" role="tablist">
              <li v-for="tab in TABS" :key="tab.value" class="nav-item">
                <button type="button" class="nav-link" :class="{ active: s.from === tab.value }" role="tab" :aria-selected="s.from === tab.value" @click="s.from = tab.value"><i :class="`ti ti-${tab.icon} me-1`"></i>{{ t(tab.label) }}</button>
              </li>
            </ul>
          </div>
          <div class="card-body">
            <template v-if="s.from === 'category' || s.from === 'template'">
              <ZField :label="s.from === 'category' ? t('Category') : t('Template')" :help="s.from === 'category' ? t('Articles in this category and its subcategories.') : t('Articles that use this template.')">
                <input v-model="names[s.from]" class="form-control" @keydown.enter.prevent="find" />
              </ZField>
              <div v-if="suggestion.length" class="wi-stubs-chips">
                <span class="text-secondary small"><i class="ti ti-sparkles me-1"></i>{{ t('From Wikidata') }}</span>
                <button v-for="x in suggestion" :key="x" type="button" class="btn btn-sm" :class="names[s.from] === x ? 'btn-primary' : ''" @click="names[s.from] = x">{{ x }}</button>
              </div>
            </template>
            <template v-else-if="s.from === 'list'">
              <PageListPicker v-if="target" :wiki="target" @add="addTitles($event)" @replace="addTitles($event, true)" />
              <textarea v-model="listText" class="form-control mt-2" rows="5" :placeholder="t('One title per line')" :aria-label="t('Page titles')"></textarea>
              <div class="form-hint">{{ t('{n} pages', { n: listTitles.length }) }}<template v-if="listTitles.length > 500"> · {{ t('The first {n} are checked.', { n: 500 }) }}</template></div>
            </template>
            <p v-else class="text-secondary mb-0"><i class="ti ti-info-circle me-1"></i>{{ t('Uses the wiki\'s Special:ShortPages report, which may be a few days old.') }}</p>

            <div class="wi-stubs-opts">
              <ZField :label="t('Up to (bytes)')" :help="t('Only pages this size or smaller. 0 means any size.')">
                <input v-model.number="s.maxBytes" class="form-control" type="number" min="0" step="500" />
              </ZField>
              <ZField v-if="s.from === 'category'" :label="t('Subcategory depth')">
                <select v-model.number="s.depth" class="form-select">
                  <option v-for="n in [0, 1, 2, 3]" :key="n" :value="n">{{ n }}</option>
                </select>
              </ZField>
              <ZField :label="t('At most')">
                <select v-model.number="s.limit" class="form-select">
                  <option v-for="n in [100, 500, 1000, 5000]" :key="n" :value="n">{{ n }}</option>
                </select>
              </ZField>
            </div>
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="!canFind" @click="find"><i class="ti me-1" :class="finding ? 'ti-loader-2 wi-spin' : 'ti-search'"></i>{{ finding ? t('Searching…') : t('Find stubs') }}</button>
            </div>
            <p v-if="findError" class="wi-msg is-error mt-2"><i class="ti ti-alert-circle"></i><span>{{ findError }}</span></p>
          </div>
        </div>

        <div v-if="found" class="card">
          <div class="card-header">
            <h3 class="card-title"><i class="ti ti-list-details me-1"></i>{{ t('Stubs') }}</h3>
            <div class="card-actions wi-stubs-badges">
              <span class="badge bg-blue-lt">{{ t('{n} found', { n: found.rows.length }) }}</span>
              <span class="badge bg-secondary-lt">{{ t('{n} checked', { n: found.scanned }) }}</span>
              <span v-if="found.truncated" class="badge bg-yellow-lt"><i class="ti ti-alert-triangle me-1"></i>{{ t('Cut short') }}</span>
            </div>
          </div>
          <div v-if="!found.rows.length" class="card-body"><ZEmpty icon="mood-empty" :text="t('No page this small was found.')" /></div>
          <StubTable v-else :rows="found.rows" :selected="detail?.title || ''" :page-link="wikiLink" @open="open" />
        </div>
      </div>

      <div class="col-12 col-xl-7 wi-col">
        <div class="card">
          <div class="card-body">
            <div class="input-group">
              <input v-model="article" class="form-control" :placeholder="t('Article title')" :aria-label="t('Article title')" @keydown.enter.prevent="open()" />
              <button type="button" class="btn" :class="found?.rows.length ? '' : 'btn-primary'" :disabled="!article.trim() || !target || loading" @click="open()"><i class="ti ti-arrows-maximize me-1"></i>{{ t('Show sources') }}</button>
            </div>
            <details class="wi-stubs-more">
              <summary><i class="ti ti-adjustments me-1"></i>{{ t('Options') }}</summary>
              <div class="wi-stubs-opts">
                <ZField :label="t('Other wikis to show')">
                  <select v-model.number="s.top" class="form-select">
                    <option v-for="n in [3, 5, 8, 12, 20, 30]" :key="n" :value="n">{{ n }}</option>
                  </select>
                </ZField>
                <ZField :label="t('Always include')" :help="t('Language codes or wiki names, separated by commas, e.g. en, hi.')">
                  <input v-model="s.prefer" class="form-control" />
                </ZField>
              </div>
            </details>
          </div>
        </div>

        <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
        <div v-if="loading" class="card"><div class="card-body text-secondary"><i class="ti ti-loader-2 wi-spin me-1"></i>{{ t('Looking at other wikis…') }}</div></div>

        <ZEmpty v-else-if="!detail && !error" icon="arrows-maximize" wm="blue" :title="t('Pick a stub')" :text="t('See the same article on other wikis and its Wikidata facts.')" />

        <template v-else-if="detail">
          <div class="card">
            <div class="card-header">
              <h3 class="card-title wi-stubs-title"><i class="ti ti-file-text me-1"></i><a :href="wikiLink(detail.title)" target="_blank" rel="noopener">{{ detail.title }}</a></h3>
              <div class="card-actions"><span class="badge bg-yellow-lt"><i class="ti ti-ruler me-1"></i>{{ bytes(detail.size) }}</span></div>
            </div>
            <div class="card-body">
              <p v-if="detail.label || detail.description" class="mb-2"><strong>{{ detail.label }}</strong><span v-if="detail.description" class="text-secondary"> — {{ detail.description }}</span></p>
              <p v-if="!detail.qid" class="wi-msg is-notice mb-0"><i class="ti ti-unlink"></i><span>{{ t('This page is not connected to Wikidata, so other wikis cannot be found.') }}</span></p>
              <p v-else-if="!detail.sources.length" class="wi-msg is-notice mb-0"><i class="ti ti-world-off"></i><span>{{ t('No other wiki has this article.') }}</span></p>
              <div v-if="detail.own.length" class="wi-stubs-own">
                <span class="text-secondary small">{{ t('Sections here') }}:</span>
                <span v-for="x in detail.own" :key="x.index + x.anchor" class="badge bg-secondary-lt">{{ x.heading }}</span>
              </div>
            </div>
          </div>

          <div v-if="detail.sources.length" class="card">
            <div class="card-header">
              <h3 class="card-title"><i class="ti ti-world me-1"></i>{{ t('Other wikis') }}</h3>
              <div class="card-actions"><span class="badge bg-blue-lt">{{ t('{shown} of {all}', { shown: detail.sources.length, all: detail.others }) }}</span></div>
            </div>
            <div class="card-body wi-stubs-sources">
              <SourceCard v-for="x in detail.sources" :key="x.wiki" :src="x" :max="maxSize" :own="detail.size" :translate="translateQuery" @translate="toTranslate" />
            </div>
          </div>

          <FactsCard v-if="detail.qid" :facts="detail.facts" :qid="detail.qid" />
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-stubs-chips { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; margin: -.25rem 0 .75rem; }
.wi-stubs-opts { display: grid; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); gap: 0 1rem; margin-top: .75rem; }
.wi-stubs-badges { display: flex; flex-wrap: wrap; gap: .25rem; }
.wi-stubs-more { margin-top: .75rem; }
.wi-stubs-more summary { cursor: pointer; min-height: 40px; display: flex; align-items: center; }
.wi-stubs-title a { overflow-wrap: anywhere; }
.wi-stubs-own { display: flex; flex-wrap: wrap; gap: .25rem; align-items: center; margin-top: .5rem; }
.wi-stubs-sources { display: flex; flex-direction: column; gap: .5rem; }
</style>
