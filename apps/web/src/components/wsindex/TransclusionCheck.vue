<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { get } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { csv, downloadText } from '@/lib/settings';
import { pageUrl, targetWiki } from '@/lib/wikis';
import ZField from '@/components/z/ZField.vue';
import { QUALITY_COLOR, type IndexStatus, type PageRow, type ProofreadConfig } from './types';

const props = defineProps<{ initial: string; config: ProofreadConfig | null }>();

const index = ref(props.initial);
const loading = ref(false);
const error = ref('');
const status = ref<IndexStatus | null>(null);
const view = ref<'gaps' | 'all' | 'missing' | 'untranscluded'>('gaps');

watch(() => props.initial, (v) => { if (v) index.value = v; });

const levelName = (q: number | null) => (q === null ? t('Unknown') : props.config?.levels.find((l) => l.level === q)?.name || String(q));
const isGap = (r: PageRow) => !r.exists || (r.quality !== 0 && !r.transcludedIn.length);
const rows = computed(() => {
  const all = status.value?.rows || [];
  if (view.value === 'all') return all;
  if (view.value === 'missing') return all.filter((r) => !r.exists);
  if (view.value === 'untranscluded') return all.filter((r) => r.exists && r.quality !== 0 && !r.transcludedIn.length);
  return all.filter(isGap);
});
const short = (title: string) => title.slice(title.indexOf(':') + 1);

async function check() {
  const wiki = targetWiki.value;
  const want = index.value.trim();
  if (!wiki || !want || loading.value) return;
  loading.value = true;
  error.value = '';
  status.value = null;
  try {
    status.value = await get<IndexStatus>(`/api/wsindex/status?wiki=${encodeURIComponent(wiki.dbname)}&index=${encodeURIComponent(want)}`);
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.value = false;
  }
}

function exportCsv() {
  if (!status.value) return;
  const data = [['page', 'label', 'exists', 'quality', 'transcluded in'], ...status.value.rows.map((r) => [r.title, r.label, r.exists ? 'yes' : 'no', r.quality ?? '', r.transcludedIn.join('; ')])];
  downloadText('transclusion-check.csv', csv(data), 'text/csv');
}
</script>

<template>
  <div class="wi-tc">
    <p class="wi-lead">{{ t('Lists the pages of an index with their proofreading level and the main-namespace pages that transclude them, so gaps stand out.') }}</p>
    <ZField :label="t('Index or file')" :help="t('With or without the {prefix}: prefix', { prefix: config?.indexPrefix || 'Index' })">
      <div class="wi-title-row">
        <input v-model="index" class="form-control" spellcheck="false" @keydown.enter="check" />
        <button type="button" class="btn btn-primary" :disabled="!targetWiki || !index.trim() || loading" @click="check"><i class="ti ti-search me-1"></i>{{ t('Check') }}</button>
      </div>
    </ZField>
    <div v-if="loading" class="progress progress-sm wi-progress" :aria-label="t('Loading…')"><div class="progress-bar progress-bar-indeterminate"></div></div>
    <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>

    <template v-if="status">
      <p v-if="!status.exists" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('{index} does not exist yet; pages were taken from the file.', { index: status.index }) }}</span></p>
      <div class="wi-tc-stats">
        <div class="wi-tc-stat"><strong>{{ status.counts.total }}</strong><span>{{ t('Pages') }}</span></div>
        <div class="wi-tc-stat"><strong>{{ status.counts.missing }}</strong><span>{{ t('Not created') }}</span></div>
        <div class="wi-tc-stat"><strong>{{ status.counts.notTranscluded }}</strong><span>{{ t('Not transcluded') }}</span></div>
        <div v-for="(n, q) in status.counts.byQuality" :key="q" class="wi-tc-stat"><strong><span class="wi-tc-dot" :style="{ background: QUALITY_COLOR[q] || '#fff' }"></span>{{ n }}</strong><span>{{ levelName(q === '?' ? null : Number(q)) }}</span></div>
      </div>
      <p v-if="status.truncated" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Only the first 2,000 pages were checked.') }}</span></p>

      <div class="wi-tc-map" :aria-label="t('Pages at a glance')">
        <a
          v-for="r in status.rows"
          :key="r.title"
          class="wi-tc-cell"
          :class="{ 'is-missing': !r.exists, 'is-gap': isGap(r) && r.exists }"
          :style="r.exists ? { background: QUALITY_COLOR[String(r.quality)] || '#fff' } : {}"
          :href="targetWiki ? pageUrl(targetWiki, r.title) : undefined"
          target="_blank"
          rel="noopener"
          :title="`${short(r.title)} · ${r.label || '–'} · ${r.exists ? levelName(r.quality) : t('Not created')}${r.exists && r.quality !== 0 && !r.transcludedIn.length ? ' · ' + t('Not transcluded') : ''}`"
        ></a>
      </div>

      <div class="wi-actions">
        <select v-model="view" class="form-select wi-tc-view" :aria-label="t('Show')">
          <option value="gaps">{{ t('Gaps only') }}</option>
          <option value="missing">{{ t('Not created') }}</option>
          <option value="untranscluded">{{ t('Not transcluded') }}</option>
          <option value="all">{{ t('All pages') }}</option>
        </select>
        <button type="button" class="btn btn-sm" @click="exportCsv"><i class="ti ti-download me-1"></i>CSV</button>
      </div>
      <p v-if="!rows.length" class="wi-msg is-success"><i class="ti ti-circle-check"></i><span>{{ t('No gaps found.') }}</span></p>
      <div v-else class="wi-tc-table">
        <table class="table card-table">
          <thead><tr><th>{{ t('Page') }}</th><th>{{ t('Label') }}</th><th>{{ t('Level') }}</th><th>{{ t('Transcluded in') }}</th></tr></thead>
          <tbody>
            <tr v-for="r in rows.slice(0, 1000)" :key="r.title">
              <td><a v-if="targetWiki" :href="pageUrl(targetWiki, r.title)" target="_blank" rel="noopener" :class="{ 'text-red': !r.exists }">{{ short(r.title) }}</a></td>
              <td>{{ r.label }}</td>
              <td>
                <span v-if="!r.exists" class="wi-hint">{{ t('Not created') }}</span>
                <span v-else class="badge wi-tc-q" :style="{ background: QUALITY_COLOR[String(r.quality)] || '#fff' }">{{ levelName(r.quality) }}</span>
              </td>
              <td>
                <template v-if="r.transcludedIn.length">
                  <template v-for="(p, i) in r.transcludedIn" :key="p"><template v-if="i">, </template><a v-if="targetWiki" :href="pageUrl(targetWiki, p)" target="_blank" rel="noopener">{{ p }}</a></template>
                </template>
                <span v-else-if="r.exists && r.quality !== 0" class="text-red wi-hint">{{ t('Not transcluded') }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </div>
</template>

<style scoped>
.wi-tc-stats { display: grid; grid-template-columns: repeat(auto-fill, minmax(7.5rem, 1fr)); gap: .5rem; margin: .75rem 0; }
.wi-tc-stat { display: flex; flex-direction: column; border: 1px solid var(--z-border); border-radius: 8px; padding: .5rem .65rem; font-size: .8rem; color: var(--z-fg-muted); min-width: 0; }
.wi-tc-stat strong { display: flex; align-items: center; gap: .35rem; font-size: 1.15rem; color: var(--z-fg); }
.wi-tc-dot { width: .8rem; height: .8rem; border-radius: 3px; border: 1px solid rgba(0, 0, 0, .15); }
.wi-tc-map { display: flex; flex-wrap: wrap; gap: 3px; margin: .5rem 0; }
.wi-tc-cell { width: 14px; height: 18px; border-radius: 2px; border: 1px solid rgba(0, 0, 0, .15); }
.wi-tc-cell.is-missing { background: #fff; border: 1px dashed var(--z-red); }
.wi-tc-cell.is-gap { outline: 2px solid var(--z-red); outline-offset: -1px; }
.wi-tc-view { flex: 0 1 14rem; width: auto; }
.wi-tc-table { overflow-x: auto; max-height: 560px; overflow-y: auto; }
.wi-tc-table td { overflow-wrap: anywhere; font-size: .875rem; }
.wi-tc-q { color: #202122; }
</style>
