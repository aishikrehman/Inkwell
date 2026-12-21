<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { pageUrl, source, sourceWiki, target, targetWiki } from '@/lib/wikis';
import PageListPicker from '@/components/PageListPicker.vue';
import ZField from '@/components/z/ZField.vue';
import ZFold from '@/components/z/ZFold.vue';

type From = 'category' | 'list' | 'class' | 'sparql';
type Sort = 'sitelinks' | 'views' | 'title';
interface Row { title: string; qid: string | null; sitelinks: number | null; views: number | null; label: string; labelLang: string; description: string; descriptionLang: string }
interface Found { rows: Row[]; checked: number; truncated: boolean; prefix: string | null }
interface Settings { from: From; category: string; depth: number; cls: string; prop: string; value: string; subclasses: boolean; query: string; limit: number; views: 0 | 30 | 60; sort: Sort }

const KEY = 'wi-settings:missing';
const defaults: Settings = { from: 'category', category: '', depth: 0, cls: '', prop: '', value: '', subclasses: false, query: '', limit: 500, views: 0, sort: 'sitelinks' };
const s = reactive<Settings>({ ...defaults, ...readStore<Partial<Settings>>(KEY, {}) });
watch(s, (v) => writeStore(KEY, v), { deep: true });

const FROM: { value: From; label: string; icon: string }[] = [
  { value: 'category', label: 'Category', icon: 'folder' },
  { value: 'list', label: 'Page list', icon: 'list' },
  { value: 'class', label: 'Wikidata class', icon: 'hierarchy' },
  { value: 'sparql', label: 'SPARQL', icon: 'code' },
];

const listText = ref('');
const loading = ref(false);
const error = ref('');
const found = ref<Found | null>(null);
const filter = ref('');
const copied = ref('');

const listTitles = computed(() => [...new Set(listText.value.split('\n').map((x) => x.replace(/_/g, ' ').trim()).filter(Boolean))]);
const ready = computed(() => !!sourceWiki.value && !!targetWiki.value && source.value !== target.value);
const canFind = computed(() => ready.value && !loading.value && (
  s.from === 'category' ? !!s.category.trim()
    : s.from === 'list' ? listTitles.value.length > 0
      : s.from === 'sparql' ? !!s.query.trim()
        : !!s.cls.trim() || (!!s.prop.trim() && !!s.value.trim())));

const shown = computed(() => {
  const rows = found.value?.rows || [];
  const q = filter.value.trim().toLowerCase();
  const list = q ? rows.filter((r) => r.title.toLowerCase().includes(q) || r.label.toLowerCase().includes(q) || r.description.toLowerCase().includes(q)) : [...rows];
  const key = (r: Row) => (s.sort === 'views' ? r.views ?? -1 : r.sitelinks ?? -1);
  return list.sort((a, b) => (s.sort === 'title' ? a.title.localeCompare(b.title) : key(b) - key(a) || a.title.localeCompare(b.title)));
});
const hasViews = computed(() => !!found.value?.rows.some((r) => r.views !== null));

watch([source, target], () => { found.value = null; error.value = ''; });

function addTitles(list: string[], replace: boolean) {
  listText.value = [...new Set([...(replace ? [] : listTitles.value), ...list])].join('\n');
}

async function find() {
  error.value = '';
  if (!ready.value) { error.value = t('Choose two different wikis first.'); return; }
  loading.value = true;
  found.value = null;
  try {
    const spec = s.from === 'category' ? { category: s.category, depth: s.depth }
      : s.from === 'list' ? { titles: listTitles.value }
        : s.from === 'sparql' ? { query: s.query }
          : { cls: s.cls, prop: s.prop, value: s.value, subclasses: s.subclasses };
    found.value = await post<Found>('/api/missing/find', { source: source.value, wiki: target.value, from: s.from, ...spec, limit: s.limit, views: s.views, sort: s.sort });
    if (s.views) s.sort = 'views';
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.value = false;
  }
}

const srcUrl = (title: string) => (sourceWiki.value ? pageUrl(sourceWiki.value, title) : '#');
const handoff = (path: string, title: string) => ({ path, query: { source: source.value, wiki: target.value, title } });

function csvCell(v: unknown): string {
  const x = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x;
}

function csv(): string {
  const head = ['title', 'item', 'sitelinks', 'views', 'label', 'description'];
  return [head.join(','), ...shown.value.map((r) => [r.title, r.qid, r.sitelinks, r.views, r.label, r.description].map(csvCell).join(','))].join('\n');
}

function wikitext(): string {
  const p = found.value?.prefix;
  const link = (title: string) => (p ? `[[:${p}:${title}|${title}]]` : `[${srcUrl(title)} ${title}]`);
  const cell = (x: string) => x.replace(/\|/g, '{{!}}');
  const lines = ['{| class="wikitable sortable"', `! ${[t('Article'), t('Item'), t('Sitelinks'), ...(hasViews.value ? [t('Views')] : []), t('Label'), t('Description')].join(' !! ')}`];
  for (const r of shown.value) {
    lines.push('|-', `| ${[link(r.title), r.qid ? `[[d:${r.qid}|${r.qid}]]` : '', String(r.sitelinks ?? ''), ...(hasViews.value ? [String(r.views ?? '')] : []), cell(r.label), cell(r.description)].join(' || ')}`);
  }
  lines.push('|}');
  return lines.join('\n');
}

function download(kind: 'csv' | 'wiki') {
  const text = kind === 'csv' ? csv() : wikitext();
  const blob = new Blob([kind === 'csv' ? '\uFEFF' + text : text], { type: kind === 'csv' ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `missing-${source.value}-${target.value}.${kind === 'csv' ? 'csv' : 'txt'}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function copyWiki() {
  try {
    await navigator.clipboard.writeText(wikitext());
    copied.value = 'wiki';
    setTimeout(() => { copied.value = ''; }, 2000);
  } catch {}
}
</script>

<template>
  <div class="row g-3">
    <div class="col-12 col-xl-4 wi-col">
      <div class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-file-search me-1"></i>{{ t('Where to look') }}</h3></div>
        <div class="card-body">
          <div class="wi-ms-from" role="radiogroup" :aria-label="t('Where to look')">
            <button v-for="f in FROM" :key="f.value" type="button" class="btn btn-sm" :class="s.from === f.value ? 'btn-primary' : ''" role="radio" :aria-checked="s.from === f.value" @click="s.from = f.value"><i :class="`ti ti-${f.icon} me-1`"></i>{{ t(f.label) }}</button>
          </div>

          <template v-if="s.from === 'category'">
            <ZField :label="t('Category on the source wiki')">
              <input v-model="s.category" class="form-control" @keydown.enter="canFind && find()" />
            </ZField>
            <ZField :label="t('Subcategory depth')">
              <select v-model.number="s.depth" class="form-select">
                <option v-for="n in [0, 1, 2, 3, 4, 5]" :key="n" :value="n">{{ n }}</option>
              </select>
            </ZField>
          </template>

          <template v-else-if="s.from === 'list'">
            <ZFold :title="t('Make a list')" icon="list">
              <PageListPicker v-if="source" :wiki="source" @add="addTitles($event, false)" @replace="addTitles($event, true)" />
            </ZFold>
            <ZField :label="t('Articles on the source wiki')" :help="t('{n} titles.', { n: listTitles.length })">
              <textarea v-model="listText" class="form-control wi-mono" rows="7"></textarea>
            </ZField>
          </template>

          <template v-else-if="s.from === 'class'">
            <ZField :label="t('Instance of (class)')" :help="t('A Q-id, for example Q5 for humans. Leave empty to use only the property.')">
              <input v-model="s.cls" class="form-control wi-mono" placeholder="Q…" />
            </ZField>
            <label class="form-check"><input v-model="s.subclasses" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Include subclasses') }}</span></label>
            <div class="wi-two">
              <ZField :label="t('Property')"><input v-model="s.prop" class="form-control wi-mono" placeholder="P…" /></ZField>
              <ZField :label="t('Value')"><input v-model="s.value" class="form-control wi-mono" placeholder="Q…" /></ZField>
            </div>
          </template>

          <ZField v-else :label="t('SPARQL query')" :help="t('Items are read from the ?item column, or the first column with an item.')">
            <textarea v-model="s.query" class="form-control wi-mono" rows="8" spellcheck="false" placeholder="SELECT ?item WHERE { … }"></textarea>
          </ZField>

          <div class="wi-two">
            <ZField :label="t('At most')">
              <select v-model.number="s.limit" class="form-select">
                <option v-for="n in [100, 250, 500, 1000, 2000]" :key="n" :value="n">{{ n }}</option>
              </select>
            </ZField>
            <ZField :label="t('Page views')" :help="t('Views on the source wiki. Slower for long lists.')">
              <select v-model.number="s.views" class="form-select">
                <option :value="0">{{ t('Skip') }}</option>
                <option :value="30">{{ t('Last {n} days', { n: 30 }) }}</option>
                <option :value="60">{{ t('Last {n} days', { n: 60 }) }}</option>
              </select>
            </ZField>
          </div>
          <div class="wi-actions">
            <button type="button" class="btn btn-primary" :disabled="!canFind" @click="find"><i class="ti ti-search me-1"></i>{{ loading ? t('Searching…') : t('Find missing articles') }}</button>
          </div>
          <div v-if="loading" class="progress wi-progress" role="progressbar" :aria-label="t('Progress')"><div class="progress-bar progress-bar-indeterminate"></div></div>
        </div>
      </div>
    </div>

    <div class="col-12 col-xl-8 wi-col">
      <div v-if="!ready" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose two different wikis first.') }}</span></div>
      <div v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title"><i class="ti ti-file-plus me-1"></i>{{ t('Missing articles') }}</h3>
          <div v-if="found?.rows.length" class="card-actions wi-ms-exp">
            <button type="button" class="btn btn-sm" @click="download('csv')"><i class="ti ti-file-spreadsheet me-1"></i>CSV</button>
            <button type="button" class="btn btn-sm" @click="download('wiki')"><i class="ti ti-download me-1"></i>{{ t('Wikitext') }}</button>
            <button type="button" class="btn btn-sm" @click="copyWiki"><i :class="`ti ti-${copied ? 'check' : 'copy'} me-1`"></i>{{ copied ? t('Copied') : t('Copy') }}</button>
          </div>
        </div>
        <div v-if="loading" class="card-body text-secondary">{{ t('Loading…') }}</div>
        <div v-else-if="!found" class="card-body text-secondary">{{ t('Choose where to look and search.') }}</div>
        <div v-else-if="!found.rows.length" class="card-body"><span class="badge bg-green-lt"><i class="ti ti-circle-check me-1"></i>{{ t('Nothing missing') }}</span> <span class="text-secondary">{{ t('{n} checked.', { n: found.checked }) }}</span></div>
        <template v-else>
          <div class="card-body wi-ms-bar">
            <span class="badge bg-red-lt"><i class="ti ti-file-x me-1"></i>{{ t('{n} missing', { n: found.rows.length }) }}</span>
            <span class="badge bg-secondary-lt">{{ t('{n} checked.', { n: found.checked }) }}</span>
            <span v-if="found.truncated" class="badge bg-yellow-lt"><i class="ti ti-alert-triangle me-1"></i>{{ t('The list was cut short.') }}</span>
            <input v-model="filter" class="form-control form-control-sm wi-ms-filter" :placeholder="t('Filter')" :aria-label="t('Filter')" />
            <select v-model="s.sort" class="form-select form-select-sm wi-ms-sort" :aria-label="t('Sort by')">
              <option value="sitelinks">{{ t('Most sitelinks') }}</option>
              <option value="views" :disabled="!hasViews">{{ t('Most views') }}</option>
              <option value="title">{{ t('Title') }}</option>
            </select>
          </div>
          <div class="table-responsive wi-ms-scroll">
            <table class="table card-table table-vcenter">
              <thead>
                <tr>
                  <th>{{ t('Article') }}</th>
                  <th class="text-end">{{ t('Sitelinks') }}</th>
                  <th v-if="hasViews" class="text-end">{{ t('Views') }}</th>
                  <th>{{ t('On Wikidata') }}</th>
                  <th class="w-1"></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="r in shown" :key="r.title">
                  <td class="wi-ms-t">
                    <a :href="srcUrl(r.title)" target="_blank" rel="noopener">{{ r.title }}</a>
                    <div v-if="r.qid"><a class="wi-ms-q" :href="`https://www.wikidata.org/wiki/${r.qid}`" target="_blank" rel="noopener">{{ r.qid }}</a></div>
                    <div v-else><span class="badge bg-secondary-lt">{{ t('No item') }}</span></div>
                  </td>
                  <td class="text-end">{{ r.sitelinks ?? '–' }}</td>
                  <td v-if="hasViews" class="text-end">{{ r.views === null ? '–' : r.views.toLocaleString() }}</td>
                  <td class="wi-ms-t">
                    <div v-if="r.label">{{ r.label }}<span v-if="r.labelLang !== targetWiki?.lang" class="badge bg-secondary-lt ms-1">{{ r.labelLang }}</span></div>
                    <div v-if="r.description" class="text-secondary small">{{ r.description }}<span v-if="r.descriptionLang !== targetWiki?.lang" class="badge bg-secondary-lt ms-1">{{ r.descriptionLang }}</span></div>
                  </td>
                  <td class="wi-ms-go">
                    <router-link class="btn btn-sm" :to="handoff('/tool/translate', r.title)" :title="t('Translate')"><i class="ti ti-language"></i><span class="wi-ms-lbl">{{ t('Translate') }}</span></router-link>
                    <router-link class="btn btn-sm" :to="handoff('/tool/importer', r.title)" :title="t('Import')"><i class="ti ti-file-import"></i><span class="wi-ms-lbl">{{ t('Import') }}</span></router-link>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-ms-from { display: flex; flex-wrap: wrap; gap: .375rem; margin-bottom: 1rem; }
.wi-ms-from .btn { min-height: 40px; }
.wi-ms-bar { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; padding-top: .75rem; padding-bottom: .75rem; }
.wi-ms-filter { flex: 1 1 10rem; max-width: 16rem; margin-left: auto; }
.wi-ms-sort { flex: 0 1 11rem; }
.wi-ms-exp { display: flex; flex-wrap: wrap; gap: .375rem; }
.wi-ms-scroll { max-height: 70vh; overflow: auto; }
.wi-ms-t { overflow-wrap: anywhere; min-width: 8rem; vertical-align: top; }
.wi-ms-q { font-size: .8125rem; }
.wi-ms-go { display: flex; gap: .375rem; flex-wrap: wrap; justify-content: flex-end; }
.wi-ms-go .btn { min-height: 40px; gap: .25rem; }
@media (max-width: 575.98px) { .wi-ms-lbl { display: none; } }
</style>
