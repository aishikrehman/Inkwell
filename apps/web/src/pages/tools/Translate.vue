<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import type { MtEngine, WikiRef } from '@wi/shared';
import { ApiError, boot, get, post } from '@/lib/api';
import { errText, formatDate, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { diffUrl, pageUrl, source, sourceWiki, target, targetWiki } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import LoginCard from '@/components/LoginCard.vue';
import ZEmpty from '@/components/z/ZEmpty.vue';
import ZField from '@/components/z/ZField.vue';
import ZSteps from '@/components/z/ZSteps.vue';
import ZToast from '@/components/z/ZToast.vue';
import ZToolHead from '@/components/z/ZToolHead.vue';
import { useToast } from '@/components/z/toast';
import GlossaryCard from '@/components/translate/GlossaryCard.vue';
import LinksCard from '@/components/translate/LinksCard.vue';
import SectionCard from '@/components/translate/SectionCard.vue';
import {
  ENGINES, NEARLY_UNEDITED, PROSE, applyGlossary, freshState, mergeState, progressOf, readGlossary, readLocalDraft, sectionShare, writeGlossary, writeLocalDraft,
  type CxLoaded, type CxState, type DraftRow, type GlossaryEntry, type Published, type Review,
} from '@/components/translate/cx';

const SETTINGS = 'wi-translate-settings';
const prefs = reactive({ engine: 'mint' as MtEngine, view: 'side' as 'side' | 'stack', wikitext: false, translateTitle: true, ...readStore<Record<string, unknown>>(SETTINGS, {}) });
watch(prefs, (v) => writeStore(SETTINGS, v), { deep: true });

const toaster = useToast();
const articleTitle = ref('');
const loading = ref(false);
const error = ref('');
const data = ref<CxLoaded | null>(null);
const state = ref<CxState | null>(null);
const src = ref<WikiRef | null>(null);
const wiki = ref<WikiRef | null>(null);
const resume = ref<{ kind: 'db' | 'local'; progress: number; at: string; id?: number } | null>(null);
const busy = ref(new Set<string>());
const bulk = ref<{ done: number; all: number } | null>(null);
const ill = ref('');
const glossary = ref<GlossaryEntry[]>([]);
const drafts = ref<DraftRow[]>([]);
const draftsLoaded = ref(false);
const saving = ref(false);
const savedAt = ref<string | null>(null);
const dirty = ref(false);
const review = ref<Review | null>(null);
const reviewing = ref(false);
const reviewTab = ref<'diff' | 'preview'>('preview');
const publishing = ref(false);
const result = ref<Published | null>(null);
let timer: ReturnType<typeof setTimeout> | null = null;
let settle = false;
function setState(v: CxState | null) { settle = true; state.value = v; dirty.value = false; }

const step = computed(() => (result.value ? 4 : review.value ? 3 : data.value ? 2 : 1));
const canLoad = computed(() => !!sourceWiki.value && !!targetWiki.value && sourceWiki.value.dbname !== targetWiki.value.dbname && !!articleTitle.value.trim() && !loading.value);
const progress = computed(() => (data.value && state.value ? progressOf(data.value.sections, state.value) : 0));
const canMt = computed(() => prefs.engine !== 'none' || !!data.value?.redLinks.length);
const lowSections = computed(() => {
  if (!data.value || !state.value) return [];
  return data.value.sections.filter((s) => { const v = sectionShare(s.blocks, state.value!.blocks); return v !== null && v < NEARLY_UNEDITED; });
});
const parts = computed(() => (data.value && state.value ? data.value.sections.flatMap((s) => s.blocks.map((b) => state.value!.blocks[b.id]?.text || '')) : []));
const hasText = computed(() => parts.value.some((p) => p.trim()));
const wikiPair = computed(() => (src.value && wiki.value ? `${src.value.dbname}:${wiki.value.dbname}` : ''));

watch(targetWiki, (w) => { ill.value = w ? readStore<string>(`wi-translate-ill:${w.dbname}`, '') : ''; }, { immediate: true });
watch(ill, (v) => { if (wiki.value) writeStore(`wi-translate-ill:${wiki.value.dbname}`, v); });
watch(wikiPair, () => { glossary.value = src.value && wiki.value ? readGlossary(src.value.lang, wiki.value.lang) : []; }, { immediate: true });
watch(glossary, (v) => { if (src.value && wiki.value) writeGlossary(src.value.lang, wiki.value.lang, v); }, { deep: true });

watch(() => boot.user, (u) => { if (u && !draftsLoaded.value) void loadDrafts(); }, { immediate: true });

async function loadDrafts() {
  if (!boot.user) return;
  try {
    drafts.value = (await get<{ drafts: DraftRow[] }>('/api/translate/drafts')).drafts;
    draftsLoaded.value = true;
  } catch {}
}

function reset() {
  data.value = null;
  setState(null);
  resume.value = null;
  review.value = null;
  result.value = null;
  savedAt.value = null;
  dirty.value = false;
  error.value = '';
}

async function load(titleOverride?: string) {
  const s = sourceWiki.value;
  const w = targetWiki.value;
  const title = (titleOverride ?? articleTitle.value).trim();
  if (!s || !w || !title) return;
  reset();
  loading.value = true;
  try {
    const d = await post<CxLoaded>('/api/translate/load', { source: s.dbname, wiki: w.dbname, title, engine: prefs.engine, translateTitle: prefs.translateTitle });
    src.value = s;
    wiki.value = w;
    data.value = d;
    articleTitle.value = d.sourceTitle;
    if (!ill.value && d.wrappers.length) ill.value = d.wrappers[0];
    setState(freshState(d));
    if (d.draft && d.draft.status !== 'published') resume.value = { kind: 'db', progress: d.draft.progress, at: d.draft.updatedAt, id: d.draft.id };
    else if (!boot.user) {
      const local = readLocalDraft(s.dbname, w.dbname, d.sourceTitle);
      if (local) resume.value = { kind: 'local', progress: progressOf(d.sections, mergeState(d, local)), at: '' };
    }
    dirty.value = false;
  } catch (e) {
    error.value = e instanceof ApiError && e.code === 'missingtitle' ? t('Page not found.') : errText(e);
  } finally {
    loading.value = false;
  }
}

async function continueDraft() {
  const d = data.value;
  const r = resume.value;
  if (!d || !r || !src.value || !wiki.value) return;
  try {
    if (r.kind === 'db' && r.id) {
      const row = await get<{ state: Partial<CxState> | null }>(`/api/translate/drafts/${r.id}`);
      setState(mergeState(d, row.state));
    } else {
      setState(mergeState(d, readLocalDraft(src.value.dbname, wiki.value.dbname, d.sourceTitle)));
    }
    resume.value = null;
    dirty.value = false;
  } catch (e) {
    toaster.error(errText(e));
  }
}

async function openDraft(row: DraftRow) {
  source.value = row.source;
  target.value = row.wiki;
  articleTitle.value = row.sourceTitle;
  await load(row.sourceTitle);
  if (resume.value) await continueDraft();
}

async function deleteDraft(row: DraftRow) {
  if (!window.confirm(t('Delete the saved draft of {title}?', { title: row.sourceTitle }))) return;
  try {
    await post(`/api/translate/drafts/${row.id}/delete`);
    drafts.value = drafts.value.filter((d) => d.id !== row.id);
  } catch (e) {
    toaster.error(errText(e));
  }
}

watch(state, () => {
  if (settle) { settle = false; return; }
  if (!state.value || loading.value) return;
  dirty.value = true;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { void saveDraft(true); }, 5000);
}, { deep: true });
onBeforeUnmount(() => { if (timer) clearTimeout(timer); });

async function saveDraft(quiet = false) {
  const d = data.value;
  const st = state.value;
  if (!d || !st || !src.value || !wiki.value || saving.value || resume.value) return;
  if (timer) { clearTimeout(timer); timer = null; }
  if (!boot.user) {
    writeLocalDraft(src.value.dbname, wiki.value.dbname, d.sourceTitle, st);
    savedAt.value = new Date().toISOString();
    dirty.value = false;
    return;
  }
  saving.value = true;
  try {
    const r = await post<{ id: number; updatedAt: string }>('/api/translate/drafts', { source: src.value.dbname, wiki: wiki.value.dbname, sourceTitle: d.sourceTitle, sourceRevid: d.sourceRevid, title: st.title, progress: progress.value, state: st });
    savedAt.value = r.updatedAt;
    dirty.value = false;
    if (!quiet) toaster.success(t('Draft saved'));
    void loadDrafts();
  } catch (e) {
    if (!quiet) toaster.error(errText(e));
  } finally {
    saving.value = false;
  }
}

function blockById(id: string) {
  for (const s of data.value?.sections || []) for (const b of s.blocks) if (b.id === id) return b;
  return null;
}

async function mt(ids: string[], replace: boolean) {
  const d = data.value;
  const st = state.value;
  if (!d || !st || !src.value || !wiki.value) return;
  const want = ids.filter((id) => !busy.value.has(id) && blockById(id));
  if (!want.length) return;
  for (const id of want) busy.value.add(id);
  try {
    const red = Object.entries(st.red).map(([title, mode]) => ({ title, mode }));
    for (let i = 0; i < want.length; i += 30) {
      const part = want.slice(i, i + 30);
      const r = await post<{ texts: string[] }>('/api/translate/mt', {
        source: src.value.dbname, wiki: wiki.value.dbname, engine: prefs.engine,
        blocks: part.map((id) => blockById(id)!.source), red, ill: ill.value, glossary: glossary.value,
      });
      part.forEach((id, k) => {
        const s = st.blocks[id];
        const out = r.texts[k] ?? '';
        if (!s || (!replace && s.text.trim())) return;
        s.text = out;
        s.mt = prefs.engine === 'none' ? null : out;
      });
      if (bulk.value) bulk.value.done += part.length;
    }
  } catch (e) {
    toaster.error(errText(e));
  } finally {
    for (const id of want) busy.value.delete(id);
  }
}

async function translateAll() {
  const d = data.value;
  const st = state.value;
  if (!d || !st) return;
  const ids = d.sections.flatMap((s) => s.blocks.filter((b) => PROSE.has(b.kind) && !st.blocks[b.id]?.text.trim()).map((b) => b.id));
  if (!ids.length) return;
  bulk.value = { done: 0, all: ids.length };
  try { await mt(ids, false); } finally { bulk.value = null; }
}

function useGlossary() {
  const st = state.value;
  if (!st) return;
  let n = 0;
  for (const s of Object.values(st.blocks)) {
    const next = applyGlossary(s.text, glossary.value);
    if (next !== s.text) { s.text = next; n++; }
  }
  toaster.success(t('{n} paragraphs changed', { n }));
}

async function startReview() {
  const d = data.value;
  const st = state.value;
  if (!d || !st || !src.value || !wiki.value) return;
  reviewing.value = true;
  error.value = '';
  try {
    review.value = await post<Review>('/api/translate/review', { source: src.value.dbname, wiki: wiki.value.dbname, where: st.where, title: st.title, parts: parts.value, sourceTitle: d.sourceTitle, sourceRevid: d.sourceRevid });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (e) {
    error.value = errText(e);
  } finally {
    reviewing.value = false;
  }
}

async function publish() {
  const d = data.value;
  const st = state.value;
  if (!d || !st || !src.value || !wiki.value || !review.value || publishing.value) return;
  publishing.value = true;
  error.value = '';
  try {
    if (dirty.value) await saveDraft(true);
    const r = await post<Published>('/api/translate/publish', { source: src.value.dbname, wiki: wiki.value.dbname, where: st.where, title: st.title, parts: parts.value, sourceTitle: d.sourceTitle, sourceRevid: d.sourceRevid, qid: d.qid });
    result.value = r;
    if (!boot.user) writeLocalDraft(src.value.dbname, wiki.value.dbname, d.sourceTitle, null);
    toaster.success(t('Published: {title}', { title: r.title }), r.revid ? { href: diffUrl(wiki.value, r.revid), link: 'diff' } : undefined);
    void loadDrafts();
  } catch (e) {
    error.value = e instanceof ApiError && e.code === 'articleexists' ? t('A page with this title already exists. Choose another title or your user space.') : errText(e);
  } finally {
    publishing.value = false;
  }
}

function backToEditing() {
  review.value = null;
  error.value = '';
}

function startNew() {
  reset();
  articleTitle.value = '';
}

const sitelinkNote = computed(() => {
  const r = result.value;
  if (!r) return '';
  return r.sitelink === 'set' ? t('Linked on Wikidata') : r.sitelink === 'failed' ? t('Wikidata was not updated: {why}', { why: r.sitelinkError || '' }) : t('No Wikidata item to link');
});
const shareOf = (sid: string) => {
  const s = data.value?.sections.find((x) => x.id === sid);
  return s && state.value ? sectionShare(s.blocks, state.value.blocks) : null;
};
const sectionDone = (sid: string) => {
  const s = data.value?.sections.find((x) => x.id === sid);
  if (!s || !state.value) return [0, 0];
  const counted = s.blocks.filter((b) => PROSE.has(b.kind));
  return [counted.filter((b) => state.value!.blocks[b.id]?.text.trim()).length, counted.length];
};
</script>

<template>
  <div class="wi-tool wi-translate" data-wm="green">
    <ZToolHead icon="language" wm="green" :description="t('Translate an article from another wiki, section by section.')" />
    <ZSteps :step="step" :labels="['Article', 'Translate', 'Review', 'Published']" />

    <div v-if="!data" class="row g-3">
      <div class="col-12 col-xl-6 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-file-search me-2"></i>{{ t('Article') }}</h3></div>
          <div class="card-body">
            <form @submit.prevent="load()">
              <ZField :label="t('Source article')" :help="t('A title on the source wiki. Links, categories and templates are mapped to the target wiki through Wikidata.')">
                <input v-model="articleTitle" class="form-control" spellcheck="false" :lang="sourceWiki?.lang" :placeholder="sourceWiki ? sourceWiki.name : ''" />
              </ZField>
              <ZField :label="t('Machine translation')">
                <select v-model="prefs.engine" class="form-select">
                  <option v-for="e in ENGINES" :key="e.value" :value="e.value">{{ t(e.label) }}</option>
                </select>
              </ZField>
              <label class="form-check"><input v-model="prefs.translateTitle" class="form-check-input" type="checkbox" :disabled="prefs.engine === 'none'" /><span class="form-check-label">{{ t('Translate the title too') }}</span></label>
              <div class="wi-actions">
                <button type="submit" class="btn btn-primary" :disabled="!canLoad">
                  <i class="ti me-1" :class="loading ? 'ti-loader-2' : 'ti-player-play'"></i>{{ loading ? t('Loading…') : t('Start translating') }}
                </button>
              </div>
            </form>
            <p v-if="!sourceWiki || !targetWiki" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a target wiki and a source wiki to start.') }}</span></p>
            <p v-else-if="sourceWiki.dbname === targetWiki.dbname" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('Choose two different wikis.') }}</span></p>
            <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
          </div>
        </div>
      </div>
      <div class="col-12 col-xl-6 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-files me-2"></i>{{ t('My translations') }}</h3><span v-if="drafts.length" class="badge bg-blue-lt ms-auto">{{ drafts.length }}</span></div>
          <div v-if="!boot.user" class="card-body"><LoginCard :what="t('Log in to keep drafts on the server and publish.')" /></div>
          <div v-else-if="!drafts.length" class="card-body"><ZEmpty icon="files" wm="green" :text="t('No saved translations yet.')" /></div>
          <ul v-else class="list-group list-group-flush wi-tr-drafts">
            <li v-for="d in drafts" :key="d.id" class="list-group-item">
              <div class="wi-tr-draft-main">
                <button type="button" class="btn btn-link p-0 text-start wi-tr-draft-title" @click="openDraft(d)">{{ d.sourceTitle }}<span v-if="d.title && d.title !== d.sourceTitle" class="wi-hint"> → {{ d.title }}</span></button>
                <span class="wi-hint">{{ d.source }} → {{ d.wiki }} · {{ formatDate(d.updatedAt) }}</span>
                <div class="progress progress-sm" :aria-label="t('{n}% translated', { n: d.progress })"><div class="progress-bar" :style="{ width: `${d.progress}%` }"></div></div>
              </div>
              <span v-if="d.status === 'published'" class="badge bg-green-lt"><i class="ti ti-circle-check me-1"></i>{{ t('Published') }}</span>
              <span v-else class="badge bg-blue-lt">{{ t('{n}% translated', { n: d.progress }) }}</span>
              <button type="button" class="btn btn-sm btn-icon btn-ghost-danger" :aria-label="t('Delete')" :title="t('Delete')" @click="deleteDraft(d)"><i class="ti ti-trash"></i></button>
            </li>
          </ul>
        </div>
      </div>
    </div>

    <template v-else-if="state && src && wiki">
      <div v-if="result" class="card wi-tr-done">
        <div class="card-body">
          <ZEmpty icon="circle-check" wm="green" :title="t('Published')">
            <a :href="pageUrl(wiki, result.title)" target="_blank" rel="noopener">{{ result.title }}</a>
            <template v-if="result.revid"> · <a :href="diffUrl(wiki, result.revid)" target="_blank" rel="noopener">{{ t('diff') }}</a></template>
          </ZEmpty>
          <p class="wi-msg" :class="result.sitelink === 'failed' ? 'is-warning' : 'is-notice'"><i class="ti" :class="result.sitelink === 'set' ? 'ti-link' : 'ti-info-circle'"></i><span>{{ sitelinkNote }}</span></p>
          <div class="wi-actions"><button type="button" class="btn btn-primary" @click="startNew"><i class="ti ti-plus me-1"></i>{{ t('Translate another article') }}</button></div>
        </div>
      </div>

      <template v-else-if="review">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-eye-check me-2"></i>{{ t('Review') }}</h3></div>
          <div class="card-body">
            <p class="wi-tr-target"><i class="ti ti-file-text me-1"></i><a :href="pageUrl(wiki, review.title)" target="_blank" rel="noopener">{{ review.title }}</a>
              <span class="badge ms-2" :class="review.exists ? 'bg-yellow-lt' : 'bg-green-lt'">{{ review.exists ? t('Exists') : t('New page') }}</span></p>
            <ZField :label="t('Summary')"><input class="form-control" :value="review.summary" readonly /></ZField>
            <div v-if="lowSections.length" class="wi-msg is-warning">
              <i class="ti ti-alert-triangle"></i>
              <span>{{ t('These sections are nearly unchanged machine translation: {list}. Please check and improve them first.', { list: lowSections.map((s) => s.heading || t('Lead section')).join(', ') }) }}</span>
            </div>
            <p v-if="review.exists" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ t('A page with this title already exists. Choose another title or your user space.') }}</span></p>
            <ul class="nav nav-tabs mt-3" role="tablist">
              <li class="nav-item"><button type="button" class="nav-link" :class="{ active: reviewTab === 'preview' }" role="tab" :aria-selected="reviewTab === 'preview'" @click="reviewTab = 'preview'"><i class="ti ti-eye me-1"></i>{{ t('Preview') }}</button></li>
              <li class="nav-item"><button type="button" class="nav-link" :class="{ active: reviewTab === 'diff' }" role="tab" :aria-selected="reviewTab === 'diff'" @click="reviewTab = 'diff'"><i class="ti ti-arrows-diff me-1"></i>{{ t('Changes') }}</button></li>
            </ul>
            <div v-if="reviewTab === 'preview'" class="wi-preview wi-tr-preview" :lang="wiki.lang" dir="auto" v-html="review.html"></div>
            <div v-else class="wi-tr-diff"><DiffTable :html="review.diff" /></div>
            <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
            <LoginCard v-if="!boot.user" :what="t('Log in to publish.')" />
          </div>
          <div class="card-footer wi-review-bar">
            <button v-if="boot.user" type="button" class="btn btn-primary" :disabled="publishing || review.exists" @click="publish"><i class="ti ti-send me-1"></i>{{ publishing ? t('Publishing…') : t('Publish') }}</button>
            <button type="button" class="btn" :disabled="publishing" @click="backToEditing"><i class="ti ti-arrow-left me-1"></i>{{ t('Back to editing') }}</button>
          </div>
        </div>
      </template>

      <template v-else>
        <div v-if="resume" class="alert alert-info wi-tr-resume">
          <i class="ti ti-history"></i>
          <span>{{ resume.at ? t('You have a saved draft ({n}%, {date}).', { n: resume.progress, date: formatDate(resume.at) }) : t('You have a draft in this browser ({n}%).', { n: resume.progress }) }}</span>
          <span class="wi-tr-resume-bar">
            <button type="button" class="btn btn-primary btn-sm" @click="continueDraft"><i class="ti ti-player-play me-1"></i>{{ t('Continue') }}</button>
            <button type="button" class="btn btn-sm" @click="resume = null">{{ t('Start over') }}</button>
          </span>
        </div>

        <div class="card wi-tr-bar">
          <div class="card-body">
            <div class="wi-tr-bar-top">
              <div class="wi-tr-pair">
                <a :href="pageUrl(src, data.sourceTitle)" target="_blank" rel="noopener" :lang="src.lang">{{ data.sourceTitle }}</a>
                <i class="ti ti-arrow-right wi-hint"></i>
                <span class="badge bg-blue-lt">{{ wiki.name || wiki.dbname }}</span>
                <span v-if="data.existing" class="badge bg-yellow-lt"><i class="ti ti-alert-triangle me-1"></i>{{ t('Already exists:') }} <a :href="pageUrl(wiki, data.existing)" target="_blank" rel="noopener" class="ms-1">{{ data.existing }}</a></span>
                <span v-else class="badge bg-green-lt"><i class="ti ti-sparkles me-1"></i>{{ t('Missing on this wiki') }}</span>
              </div>
              <div class="wi-tr-progress">
                <div class="progress progress-sm" :aria-label="t('{n}% translated', { n: progress })"><div class="progress-bar bg-green" :style="{ width: `${progress}%` }"></div></div>
                <span class="wi-hint">{{ t('{n}% translated', { n: progress }) }}</span>
              </div>
            </div>
            <div class="wi-tr-tools">
              <select v-model="prefs.engine" class="form-select form-select-sm" :aria-label="t('Machine translation')">
                <option v-for="e in ENGINES" :key="e.value" :value="e.value">{{ t(e.label) }}</option>
              </select>
              <button type="button" class="btn btn-sm" :disabled="!!bulk || !!resume" @click="translateAll">
                <i class="ti me-1" :class="bulk ? 'ti-loader-2' : 'ti-language'"></i>{{ bulk ? t('Translating {done} of {all}…', bulk) : t('Translate all empty paragraphs') }}
              </button>
              <div class="btn-group btn-group-sm wi-tr-view" role="group" :aria-label="t('Layout')">
                <button type="button" class="btn" :class="{ active: prefs.view === 'side' }" :aria-pressed="prefs.view === 'side'" :title="t('Side by side')" @click="prefs.view = 'side'"><i class="ti ti-layout-columns"></i></button>
                <button type="button" class="btn" :class="{ active: prefs.view === 'stack' }" :aria-pressed="prefs.view === 'stack'" :title="t('Stacked')" @click="prefs.view = 'stack'"><i class="ti ti-layout-rows"></i></button>
              </div>
              <label class="form-check form-switch m-0"><input v-model="prefs.wikitext" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Source as wikitext') }}</span></label>
            </div>
          </div>
        </div>

        <div class="row g-3">
          <div class="col-12 col-xl-3 wi-col">
            <nav class="card wi-tr-toc" :aria-label="t('Sections')">
              <div class="card-header"><h3 class="card-title"><i class="ti ti-list me-2"></i>{{ t('Sections') }}</h3></div>
              <ul class="list-group list-group-flush">
                <li v-for="s in data.sections" :key="s.id" class="list-group-item" :class="{ 'is-sub': s.level > 2 }">
                  <a :href="`#tr-${s.id}`">{{ s.heading || t('Lead section') }}</a>
                  <span class="wi-tr-toc-meta">
                    <i v-if="(shareOf(s.id) ?? 1) < NEARLY_UNEDITED" class="ti ti-alert-triangle text-warning" :title="t('Nearly unchanged machine translation')"></i>
                    <span class="wi-hint">{{ sectionDone(s.id)[0] }}/{{ sectionDone(s.id)[1] }}</span>
                  </span>
                </li>
              </ul>
            </nav>
            <LinksCard v-model:ill="ill" :data="data" :red="state.red" :wiki="wiki" :src="src" />
            <GlossaryCard v-model="glossary" :from="src.lang" :to="wiki.lang" @apply="useGlossary" />
          </div>

          <div class="col-12 col-xl-9 wi-col">
            <fieldset class="wi-tr-sections" :disabled="!!resume">
              <SectionCard v-for="s in data.sections" :key="s.id" :section="s" :blocks="state.blocks" :view="prefs.view" :wikitext="prefs.wikitext" :busy="busy" :lang="wiki.lang" :can-mt="canMt" @mt="mt" />
            </fieldset>

            <div class="card">
              <div class="card-header"><h3 class="card-title"><i class="ti ti-send me-2"></i>{{ t('Publish') }}</h3></div>
              <div class="card-body">
                <ZField :label="t('Title')">
                  <input v-model="state.title" class="form-control" :lang="wiki.lang" dir="auto" spellcheck="false" />
                </ZField>
                <ZField :label="t('Publish to')" :help="t('Your user space or the Draft namespace is safer when the article is not ready. The Wikidata sitelink is only added for a new article.')">
                  <div class="wi-inline-radios">
                    <label class="form-check form-check-inline"><input v-model="state.where" class="form-check-input" type="radio" value="main" /><span class="form-check-label">{{ t('New article') }}</span></label>
                    <label class="form-check form-check-inline"><input v-model="state.where" class="form-check-input" type="radio" value="user" /><span class="form-check-label">{{ t('My user space') }}</span></label>
                    <label v-if="data.hasDraft" class="form-check form-check-inline"><input v-model="state.where" class="form-check-input" type="radio" value="draft" /><span class="form-check-label">{{ t('Draft namespace') }}</span></label>
                  </div>
                </ZField>
                <p v-if="data.existing && state.where === 'main'" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('This article already exists here as {title}.', { title: data.existing }) }}</span></p>
                <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
              </div>
              <div class="card-footer wi-review-bar">
                <button type="button" class="btn btn-primary" :disabled="!hasText || !state.title.trim() || reviewing || !!resume" @click="startReview"><i class="ti ti-eye-check me-1"></i>{{ reviewing ? t('Loading…') : t('Review') }}</button>
                <button type="button" class="btn" :disabled="saving || !!resume" @click="saveDraft(false)"><i class="ti ti-device-floppy me-1"></i>{{ saving ? t('Saving…') : t('Save draft') }}</button>
                <span class="wi-hint">
                  <template v-if="savedAt">{{ boot.user ? t('Saved') : t('Saved in this browser') }} · {{ formatDate(savedAt) }}</template>
                  <template v-else-if="dirty">{{ t('Not saved yet') }}</template>
                </span>
                <button type="button" class="btn btn-ghost-secondary ms-auto" @click="startNew"><i class="ti ti-x me-1"></i>{{ t('Close') }}</button>
              </div>
            </div>
          </div>
        </div>
      </template>
    </template>
    <ZToast />
  </div>
</template>

<style scoped>
.wi-translate { display: flex; flex-direction: column; gap: 1rem; }
.wi-tr-drafts .list-group-item { display: flex; align-items: center; gap: .75rem; min-width: 0; }
.wi-tr-draft-main { display: flex; flex-direction: column; gap: .25rem; min-width: 0; flex: 1; }
.wi-tr-draft-title { overflow-wrap: anywhere; font-weight: 500; min-height: 40px; }
.wi-tr-resume { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.wi-tr-resume-bar { display: flex; gap: .5rem; margin-left: auto; }
.wi-tr-bar { position: sticky; top: var(--z-band-h, 0); z-index: 5; }
.wi-tr-bar-top { display: flex; flex-wrap: wrap; gap: .75rem; align-items: center; justify-content: space-between; }
.wi-tr-pair { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; min-width: 0; overflow-wrap: anywhere; }
.wi-tr-progress { display: flex; align-items: center; gap: .5rem; min-width: 12rem; }
.wi-tr-progress .progress { flex: 1; }
.wi-tr-tools { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; margin-top: .75rem; }
.wi-tr-tools .form-select { width: auto; min-height: 40px; }
.wi-tr-tools > .btn, .wi-tr-view .btn { min-height: 40px; }
.wi-tr-toc .list-group { max-height: 40vh; overflow-y: auto; }
.wi-tr-toc .list-group-item { display: flex; align-items: center; gap: .5rem; padding: .5rem 1rem; }
.wi-tr-toc .list-group-item.is-sub { padding-left: 2rem; }
.wi-tr-toc a { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.wi-tr-toc-meta { display: flex; gap: .25rem; align-items: center; }
.wi-tr-sections { border: 0; padding: 0; margin: 0; min-width: 0; display: flex; flex-direction: column; gap: 1rem; }
.wi-tr-target { display: flex; flex-wrap: wrap; align-items: center; overflow-wrap: anywhere; }
.wi-tr-preview { max-height: 70vh; overflow: auto; margin-top: .75rem; }
.wi-tr-diff { max-height: 70vh; overflow: auto; margin-top: .75rem; }
.wi-review-bar { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
@media (max-width: 991.98px) {
  .wi-tr-bar { position: static; }
  .wi-tr-view { display: none; }
}
</style>
