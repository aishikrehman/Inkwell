<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { pageUrl, target, targetWiki } from '@/lib/wikis';
import ZField from '@/components/z/ZField.vue';
import ZFold from '@/components/z/ZFold.vue';
import RevMeta from './RevMeta.vue';
import RevDiff from './RevDiff.vue';
import type { BlameResult, Rev } from './types';

const props = defineProps<{ title: string; text: string }>();
const emit = defineEmits<{ 'update:title': [string]; history: [number] }>();

interface Settings { method: 'auto' | 'wikiwho' | 'bisect'; depth: number; maxRequests: number; exact: boolean; earliest: boolean }
const KEY = 'wi-settings:blame';
const s = reactive<Settings>({ method: 'auto', depth: 5000, maxRequests: 60, exact: false, earliest: true, ...readStore<Partial<Settings>>(KEY, {}) });
watch(s, (v) => writeStore(KEY, v), { deep: true });

const page = computed({ get: () => props.title, set: (v: string) => emit('update:title', v) });
const snippet = ref(props.text);
const source = ref('');
const sourceTitle = ref('');
const wikiwho = ref<boolean | null>(null);
const box = ref<HTMLTextAreaElement | null>(null);
const busy = ref(false);
const loadingSource = ref(false);
const error = ref('');
const result = ref<BlameResult | null>(null);
const diffFor = ref<number | null>(null);

watch(target, () => { result.value = null; source.value = ''; wikiwho.value = null; });

async function loadSource() {
  error.value = '';
  if (!target.value) { error.value = t('Choose a wiki first.'); return; }
  if (!page.value.trim()) { error.value = t('Give a title.'); return; }
  loadingSource.value = true;
  try {
    const r = await get<{ title: string; text: string; wikiwho: boolean }>(`/api/blame/source?wiki=${encodeURIComponent(target.value)}&title=${encodeURIComponent(page.value.trim())}`);
    source.value = r.text;
    sourceTitle.value = r.title;
    wikiwho.value = r.wikiwho;
  } catch (e) {
    error.value = errText(e);
  } finally {
    loadingSource.value = false;
  }
}

function useSelection() {
  const el = box.value;
  if (!el) return;
  const picked = el.value.slice(el.selectionStart, el.selectionEnd);
  if (picked.trim()) snippet.value = picked.slice(0, 2000);
}

async function find() {
  error.value = '';
  result.value = null;
  diffFor.value = null;
  if (!target.value) { error.value = t('Choose a wiki first.'); return; }
  if (!page.value.trim()) { error.value = t('Give a title.'); return; }
  if (!snippet.value.trim()) { error.value = t('Give the text to look for.'); return; }
  busy.value = true;
  try {
    result.value = await post<BlameResult>('/api/blame/find', { wiki: target.value, title: page.value.trim(), text: snippet.value, ...s });
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

const hits = computed(() => {
  const r = result.value;
  const out: { key: string; label: string; tone: 'green' | 'blue'; rev: Rev }[] = [];
  if (!r?.found || !r.added) return out;
  out.push({ key: 'added', label: r.first ? t('Last added') : t('Added'), tone: 'green', rev: r.added });
  if (r.first) out.push({ key: 'first', label: t('First added'), tone: 'blue', rev: r.first });
  return out;
});

const FALLBACK: Record<string, string> = {
  unsupported: 'WikiWho does not cover this wiki, so the history was searched.',
  notfound: 'WikiWho did not find the text in the current page, so the history was searched.',
  failed: 'WikiWho did not answer, so the history was searched.',
};
const wikiLink = (title: string) => (targetWiki.value ? pageUrl(targetWiki.value, title) : '#');
const toggleDiff = (revid: number) => { diffFor.value = diffFor.value === revid ? null : revid; };
</script>

<template>
  <div class="row g-3">
    <div class="col-12 col-xl-5 wi-col">
      <div class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-text-scan-2 me-1"></i>{{ t('Text to trace') }}</h3></div>
        <div class="card-body">
          <ZField :label="t('Page')">
            <div class="wi-bl-row">
              <input v-model="page" class="form-control" @keydown.enter="loadSource" />
              <button type="button" class="btn" :disabled="loadingSource || !target" :title="t('Load the current text to pick from')" @click="loadSource"><i class="ti ti-file-text me-1"></i>{{ t('Load text') }}</button>
            </div>
          </ZField>
          <ZField :label="t('Text')" :help="t('A word, sentence or piece of wikitext from the page. Spaces and line breaks are ignored unless you ask for an exact match.')">
            <textarea v-model="snippet" class="form-control wi-mono" rows="3" maxlength="2000"></textarea>
          </ZField>
          <ZFold v-if="source" :title="t('Pick from the page text')" icon="hand-finger" :model-value="true">
            <textarea ref="box" class="form-control wi-mono wi-bl-src" :value="source" rows="10" readonly :aria-label="sourceTitle"></textarea>
            <div class="wi-actions">
              <button type="button" class="btn btn-sm" @click="useSelection"><i class="ti ti-cursor-text me-1"></i>{{ t('Use the selected text') }}</button>
            </div>
          </ZFold>
          <ZFold :title="t('Options')" icon="adjustments">
            <ZField :label="t('Method')" :help="t('WikiWho knows who wrote each word, but covers only some Wikipedias. Searching the history works on every wiki.')">
              <select v-model="s.method" class="form-select">
                <option value="auto">{{ t('Automatic') }}</option>
                <option value="wikiwho">WikiWho</option>
                <option value="bisect">{{ t('Search the history') }}</option>
              </select>
            </ZField>
            <div class="wi-two">
              <ZField :label="t('Revisions to search')">
                <select v-model.number="s.depth" class="form-select">
                  <option v-for="n in [1000, 5000, 20000, 50000]" :key="n" :value="n">{{ n.toLocaleString() }}</option>
                </select>
              </ZField>
              <ZField :label="t('At most requests')" :help="t('Each request reads a few old revisions. More requests find older text but take longer.')">
                <select v-model.number="s.maxRequests" class="form-select">
                  <option v-for="n in [30, 60, 120, 200]" :key="n" :value="n">{{ n }}</option>
                </select>
              </ZField>
            </div>
            <label class="form-check"><input v-model="s.exact" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Exact match (spaces count)') }}</span></label>
            <label class="form-check"><input v-model="s.earliest" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Also find the first time it was added') }}</span></label>
          </ZFold>
          <p v-if="wikiwho !== null" class="form-hint"><i :class="`ti ti-${wikiwho ? 'circle-check' : 'info-circle'} me-1`"></i>{{ wikiwho ? t('WikiWho covers this wiki.') : t('WikiWho does not cover this wiki; the history will be searched.') }}</p>
          <div class="wi-actions">
            <button type="button" class="btn btn-primary" :disabled="busy || !target" @click="find"><i class="ti ti-search me-1"></i>{{ busy ? t('Searching…') : t('Find who added it') }}</button>
          </div>
        </div>
      </div>
    </div>

    <div class="col-12 col-xl-7 wi-col">
      <div v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>
      <div class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-user-search me-1"></i>{{ t('Result') }}</h3></div>
        <div v-if="busy" class="card-body text-secondary"><i class="ti ti-loader-2 me-1"></i>{{ t('Searching the history…') }}</div>
        <div v-else-if="!result" class="card-body text-secondary">{{ t('Give a page and a piece of its text.') }}</div>
        <div v-else class="card-body wi-bl-result">
          <div class="wi-bl-status">
            <span v-if="result.found" class="badge bg-green-lt"><i class="ti ti-circle-check me-1"></i>{{ t('Found') }}</span>
            <span v-else-if="result.exhausted" class="badge bg-yellow-lt"><i class="ti ti-alert-triangle me-1"></i>{{ t('Stopped at the request limit') }}</span>
            <span v-else class="badge bg-red-lt"><i class="ti ti-circle-x me-1"></i>{{ t('Not found') }}</span>
            <span v-if="result.found && !result.inLatest" class="badge bg-yellow-lt"><i class="ti ti-eraser me-1"></i>{{ t('Not in the current text') }}</span>
            <span class="badge bg-secondary-lt">{{ result.method === 'wikiwho' ? 'WikiWho' : t('History search') }}</span>
            <span class="badge bg-secondary-lt" :title="t('Requests used')"><i class="ti ti-arrows-exchange me-1"></i>{{ t('{n} requests', { n: result.requests }) }}</span>
            <span v-if="result.method === 'bisect'" class="badge bg-secondary-lt">{{ t('{n} of {total} revisions checked', { n: result.checked, total: result.revisions }) }}</span>
          </div>
          <div v-if="result.fallback && FALLBACK[result.fallback]" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t(FALLBACK[result.fallback]) }}</span></div>
          <div v-if="result.truncated" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Only the newest {n} revisions were searched.', { n: result.revisions }) }}</span></div>
          <div v-if="result.exhausted && result.found" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('The search stopped early; an earlier addition may be missing. Allow more requests to look further.') }}</span></div>
          <p v-if="!result.found" class="text-secondary mb-0">{{ result.exhausted ? t('Allow more requests in the options and try again.') : t('This text was not found in the searched revisions of {title}.', { title: result.title }) }}</p>

          <div v-for="h in hits" :key="h.key" class="wi-bl-hit">
            <RevMeta :rev="h.rev" :label="h.label" :tone="h.tone" />
            <div class="wi-bl-hit-actions">
              <button type="button" class="btn btn-sm" :aria-expanded="diffFor === h.rev.revid" @click="toggleDiff(h.rev.revid)"><i class="ti ti-file-diff me-1"></i>{{ diffFor === h.rev.revid ? t('Hide diff') : t('Show diff') }}</button>
              <button type="button" class="btn btn-sm btn-ghost-secondary" @click="emit('history', h.rev.revid)"><i class="ti ti-history me-1"></i>{{ t('Open in history') }}</button>
            </div>
            <RevDiff v-if="diffFor === h.rev.revid" :from="h.rev.parentid" :to="h.rev.revid" />
          </div>
          <div v-if="result.revertOf" class="wi-msg is-notice"><i class="ti ti-arrow-back-up"></i><span>{{ t('This edit restored an earlier version, revision {id}.', { id: result.revertOf.revid }) }}</span></div>

          <ZFold v-if="result.parts.length > 1" :title="t('Words by revision')" icon="chart-bar">
            <ul class="list-unstyled wi-bl-parts">
              <li v-for="p in result.parts" :key="p.revid">
                <span class="badge bg-blue-lt">{{ t('{n} words', { n: p.tokens }) }}</span>
                <a :href="wikiLink(`User:${p.user}`)" target="_blank" rel="noopener">{{ p.user || t('(hidden)') }}</a>
                <button type="button" class="btn btn-sm btn-ghost-secondary" @click="emit('history', p.revid)">#{{ p.revid }}</button>
              </li>
            </ul>
          </ZFold>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-bl-row { display: flex; gap: .5rem; }
.wi-bl-row .form-control { min-width: 0; }
.wi-bl-row .btn { flex: none; }
.wi-bl-src { font-size: .8125rem; }
.wi-bl-result { display: grid; gap: 1rem; }
.wi-bl-status { display: flex; flex-wrap: wrap; gap: .5rem; }
.wi-bl-hit { display: grid; gap: .75rem; padding: 1rem; border: 1px solid var(--z-border); border-radius: .5rem; min-width: 0; }
.wi-bl-hit-actions { display: flex; flex-wrap: wrap; gap: .5rem; }
.wi-bl-hit-actions .btn { min-height: 40px; }
.wi-bl-parts { display: grid; gap: .5rem; margin: 0; }
.wi-bl-parts li { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; overflow-wrap: anywhere; }
</style>
