<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { boot, get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { diffUrl, pageUrl, target, targetWiki } from '@/lib/wikis';
import LoginCard from '@/components/LoginCard.vue';
import ZField from '@/components/z/ZField.vue';
import PagelistBuilder from '@/components/wsindex/PagelistBuilder.vue';
import TransclusionCheck from '@/components/wsindex/TransclusionCheck.vue';
import { indexText, pagelistTag, type PageRange } from '@/components/wsindex/pagelist';
import type { IndexField, IndexFile, ProofreadConfig } from '@/components/wsindex/types';

const tab = ref(readStore<'create' | 'check'>('wi-wsindex-tab', 'create'));
watch(tab, (v) => writeStore('wi-wsindex-tab', v));

const config = ref<ProofreadConfig | null>(null);
const configError = ref('');
const configLoading = ref(false);
const fileInput = ref('');
const file = ref<IndexFile | null>(null);
const fileLoading = ref(false);
const fileError = ref('');
const values = reactive<Record<string, string>>({});
const ranges = ref<PageRange[]>([]);
const manual = ref<string | null>(null);
const summary = ref('');
const saving = ref(false);
const saveError = ref('');
const created = ref<{ title: string; revid: number | null } | null>(null);
const checkIndex = ref('');

const isWikisource = computed(() => !!targetWiki.value && /wikisource$|^sourceswiki$/.test(targetWiki.value.dbname));
const fields = computed<IndexField[]>(() => config.value?.fields || []);
const pagesKey = computed(() => fields.value.find((f) => f.type === 'pagelist')?.key || fields.value.find((f) => f.key.toLowerCase() === 'pages')?.key || 'Pages');
const tag = computed(() => pagelistTag(ranges.value));
const fileBase = computed(() => (file.value ? file.value.title.slice(file.value.title.indexOf(':') + 1) : ''));
const indexTitle = computed(() => (config.value && fileBase.value ? `${config.value.indexPrefix}:${fileBase.value}` : ''));
const generated = computed(() => {
  const keys = fields.value.map((f) => f.key);
  if (!keys.includes(pagesKey.value)) keys.push(pagesKey.value);
  return indexText(keys, { ...values, [pagesKey.value]: tag.value });
});
const wikitext = computed({
  get: () => manual.value ?? generated.value,
  set: (v: string) => { manual.value = v; },
});
const canCreate = computed(() => !!boot.user && !!file.value?.exists && !!config.value && !saving.value && !!wikitext.value.trim());
const metaRows = computed(() => Object.entries(file.value?.metadata || {}).filter(([, v]) => v && v.length < 300).slice(0, 30));

watch(target, async (w) => {
  config.value = null;
  configError.value = '';
  file.value = null;
  created.value = null;
  if (!w) return;
  configLoading.value = true;
  try {
    const c = await get<ProofreadConfig>(`/api/wsindex/config?wiki=${encodeURIComponent(w)}`);
    if (target.value !== w) return;
    config.value = c;
    for (const k of Object.keys(values)) delete values[k];
    for (const f of c.fields) values[f.key] = f.default || '';
  } catch (e) {
    configError.value = errText(e);
  } finally {
    configLoading.value = false;
  }
}, { immediate: true });

async function loadFile() {
  const wiki = targetWiki.value;
  const want = fileInput.value.trim();
  if (!wiki || !want || fileLoading.value) return;
  fileLoading.value = true;
  fileError.value = '';
  created.value = null;
  try {
    const f = await get<IndexFile>(`/api/wsindex/file?wiki=${encodeURIComponent(wiki.dbname)}&file=${encodeURIComponent(want)}`);
    file.value = f;
    if (!f.exists) {
      fileError.value = t('The file was not found.');
      return;
    }
    fileInput.value = f.title;
    if (!ranges.value.length && f.pages) ranges.value = [{ id: 1, from: 1, to: f.pages, style: 'normal', start: null, label: '' }];
    checkIndex.value = f.title;
    useMetadata(false);
  } catch (e) {
    file.value = null;
    fileError.value = errText(e);
  } finally {
    fileLoading.value = false;
  }
}

function useMetadata(overwrite: boolean) {
  const meta = file.value?.metadata || {};
  const pick = (...names: string[]) => names.map((n) => Object.entries(meta).find(([k]) => k.toLowerCase() === n)?.[1]).find(Boolean) || '';
  const map: Record<string, string> = { title: pick('title'), author: pick('author', 'artist', 'creator'), publisher: pick('publisher') };
  for (const f of fields.value) {
    const v = map[f.key.toLowerCase()];
    if (v && (overwrite || !values[f.key])) values[f.key] = v;
  }
}

function resetText() {
  manual.value = null;
}

async function create() {
  const wiki = targetWiki.value;
  if (!wiki || !file.value || !canCreate.value) return;
  saving.value = true;
  saveError.value = '';
  try {
    created.value = await post<{ title: string; revid: number | null }>('/api/wsindex/create', { wiki: wiki.dbname, file: file.value.title, text: wikitext.value, summary: summary.value.trim() || undefined });
    checkIndex.value = created.value.title;
  } catch (e) {
    saveError.value = errText(e);
  } finally {
    saving.value = false;
  }
}

const size = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);
</script>

<template>
  <div class="wi-tool wi-wsindex">
    <p v-if="!targetWiki" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a Wikisource as the target wiki to start.') }}</span></p>
    <p v-else-if="!isWikisource" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('This tool is meant for Wikisource; the chosen wiki may not have ProofreadPage.') }}</span></p>
    <p v-if="configError" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ configError }}</span></p>

    <div class="card wi-tabs-card">
      <div class="card-header">
        <ul class="nav nav-tabs card-header-tabs" role="tablist">
          <li class="nav-item"><button type="button" class="nav-link" :class="{ active: tab === 'create' }" role="tab" :aria-selected="tab === 'create'" @click="tab = 'create'"><i class="ti ti-file-plus me-1"></i>{{ t('Create index') }}</button></li>
          <li class="nav-item"><button type="button" class="nav-link" :class="{ active: tab === 'check' }" role="tab" :aria-selected="tab === 'check'" @click="tab = 'check'"><i class="ti ti-list-check me-1"></i>{{ t('Transclusion check') }}</button></li>
        </ul>
      </div>
      <div class="card-body">
        <div v-show="tab === 'create'" role="tabpanel">
          <div class="wi-split">
            <div class="wi-main">
              <section>
                <h3 class="wi-ws-h">{{ t('1. File') }}</h3>
                <ZField :label="t('PDF or DjVu file')" :help="t('A file on Commons or on this wiki')">
                  <div class="wi-title-row">
                    <input v-model="fileInput" class="form-control" spellcheck="false" @keydown.enter="loadFile" />
                    <button type="button" class="btn btn-primary" :disabled="!targetWiki || !fileInput.trim() || fileLoading" @click="loadFile"><i class="ti ti-download me-1"></i>{{ t('Read') }}</button>
                  </div>
                </ZField>
                <div v-if="fileLoading" class="progress progress-sm wi-progress" :aria-label="t('Loading…')"><div class="progress-bar progress-bar-indeterminate"></div></div>
                <p v-if="fileError" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ fileError }}</span></p>
                <div v-if="file?.exists" class="wi-ws-file">
                  <img v-if="file.thumb" :src="file.thumb" :alt="fileBase" class="wi-ws-thumb" loading="lazy" />
                  <div class="wi-grow">
                    <a v-if="targetWiki" :href="pageUrl(targetWiki, file.title)" target="_blank" rel="noopener"><strong>{{ fileBase }}</strong></a>
                    <p class="wi-hint">{{ file.mime }} · {{ t('{n} pages', { n: file.pages }) }} · {{ size(file.size) }}<template v-if="file.shared"> · {{ t('from Commons') }}</template></p>
                    <p v-if="!file.pages" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('The page count is unknown; this may not be a multi-page file.') }}</span></p>
                  </div>
                </div>
                <details v-if="metaRows.length" class="wi-more">
                  <summary>{{ t('File details ({n})', { n: metaRows.length }) }}</summary>
                  <table class="table card-table wi-ws-meta"><tbody><tr v-for="[k, v] in metaRows" :key="k"><th>{{ k }}</th><td>{{ v }}</td></tr></tbody></table>
                  <button type="button" class="btn btn-sm" @click="useMetadata(true)"><i class="ti ti-arrow-down me-1"></i>{{ t('Fill title and author from these') }}</button>
                </details>
              </section>

              <section>
                <h3 class="wi-ws-h">{{ t('2. Index fields') }}</h3>
                <p class="wi-hint">
                  <template v-if="config?.fieldsFrom">{{ t('Fields from {page}', { page: config.fieldsFrom }) }}</template>
                  <template v-else-if="config">{{ t('This wiki has no index field configuration; a basic set is shown.') }}</template>
                  <template v-else-if="configLoading">{{ t('Loading…') }}</template>
                </p>
                <template v-for="f in fields" :key="f.key">
                  <ZField v-if="f.key !== pagesKey" :label="f.label === f.key ? f.key : `${f.label} (${f.key})`">
                    <select v-if="f.values.length" v-model="values[f.key]" class="form-select">
                      <option value="">—</option>
                      <option v-for="o in f.values" :key="o.value" :value="o.value">{{ o.label }}</option>
                    </select>
                    <input v-else-if="f.type === 'number'" v-model="values[f.key]" class="form-control" inputmode="numeric" />
                    <textarea v-else-if="f.type === 'text' || f.type === 'wikitext'" v-model="values[f.key]" class="form-control" rows="2"></textarea>
                    <input v-else v-model="values[f.key]" class="form-control" />
                  </ZField>
                </template>
              </section>

              <section>
                <h3 class="wi-ws-h">{{ t('3. Page numbers') }}</h3>
                <PagelistBuilder v-model="ranges" :count="file?.pages || 0" />
              </section>
            </div>

            <div class="wi-side">
              <div class="card">
                <div class="card-header d-flex flex-wrap align-items-center gap-2">
                  <h3 class="card-title m-0 wi-grow"><i class="ti ti-code me-2"></i>{{ t('Index page') }}</h3>
                  <button v-if="manual !== null" type="button" class="btn btn-sm btn-ghost-secondary" @click="resetText"><i class="ti ti-refresh me-1"></i>{{ t('Rebuild from the form') }}</button>
                </div>
                <div class="card-body">
                  <p v-if="indexTitle" class="wi-hint"><strong>{{ indexTitle }}</strong></p>
                  <p v-if="manual !== null" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Edited by hand: form changes no longer update this text.') }}</span></p>
                  <textarea v-model="wikitext" class="form-control wi-ws-code" rows="16" spellcheck="false" :aria-label="t('Index page')"></textarea>
                  <ZField :label="t('Edit summary')" :help="t('Leave empty for the automatic summary.')">
                    <input v-model="summary" class="form-control" maxlength="500" />
                  </ZField>
                  <LoginCard v-if="!boot.user" :what="t('Log in to create the index.')" />
                  <div v-else class="wi-actions">
                    <button type="button" class="btn btn-primary" :disabled="!canCreate" @click="create"><i class="ti ti-file-plus me-1"></i>{{ t('Create {title}', { title: indexTitle || t('index') }) }}</button>
                  </div>
                  <p class="wi-hint">{{ t('The page is only created if it does not exist yet.') }}</p>
                  <p v-if="saveError" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ saveError }}</span></p>
                  <p v-if="created && targetWiki" class="wi-msg is-success"><i class="ti ti-circle-check"></i><span>
                    <a :href="pageUrl(targetWiki, created.title)" target="_blank" rel="noopener">{{ created.title }}</a> {{ t('created.') }}
                    <a v-if="created.revid" :href="diffUrl(targetWiki, created.revid)" target="_blank" rel="noopener">{{ t('diff') }}</a> ·
                    <button type="button" class="btn btn-link btn-sm p-0" @click="tab = 'check'">{{ t('Transclusion check') }}</button>
                  </span></p>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div v-show="tab === 'check'" role="tabpanel">
          <TransclusionCheck :initial="checkIndex" :config="config" />
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-ws-h { margin: 0 0 .5rem; font-size: 1rem; font-weight: 650; }
.wi-main > section + section { margin-top: .5rem; }
.wi-ws-file { display: flex; gap: .75rem; align-items: flex-start; margin-top: .75rem; }
.wi-ws-thumb { width: 72px; max-height: 110px; object-fit: contain; border: 1px solid var(--z-border); border-radius: 4px; flex: none; }
.wi-ws-meta { font-size: .8rem; margin: .5rem 0; }
.wi-ws-meta th { white-space: nowrap; width: 1%; }
.wi-ws-meta td { overflow-wrap: anywhere; }
.wi-ws-code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: .8rem; }
</style>
