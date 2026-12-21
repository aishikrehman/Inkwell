<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { boot, get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { diffUrl, pageUrl, source, sourceWiki, target, targetWiki } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import LoginCard from '@/components/LoginCard.vue';
import ZFold from '@/components/z/ZFold.vue';
import ZModal from '@/components/z/ZModal.vue';
import CodeEditor from '@/components/wikiedit/CodeEditor.vue';
import FixLinksPanel from '@/components/wikiedit/FixLinksPanel.vue';
import CategoriesPanel from '@/components/wikiedit/CategoriesPanel.vue';
import RefsPanel from '@/components/wikiedit/RefsPanel.vue';
import TagsPanel from '@/components/wikiedit/TagsPanel.vue';
import RulesPanel from '@/components/wikiedit/RulesPanel.vue';
import DisambigPanel from '@/components/wikiedit/DisambigPanel.vue';
import TranslatePanel from '@/components/wikiedit/TranslatePanel.vue';
import WikidataPanel from '@/components/wikiedit/WikidataPanel.vue';
import { draftKey, mergeUse, useCount, type Ctx, type Draft, type EditPage, type Proposal, type SaveAnswer, type Sel, type ToolUse } from '@/components/wikiedit/shared';

type Tab = 'edit' | 'preview' | 'changes';
type Watch = 'preferences' | 'watch' | 'unwatch' | 'nochange';
interface Settings { fontSize: number; wrap: boolean; panel: boolean; minor: boolean; watch: Watch; open: Record<string, boolean> }

const KEY = 'wi-wikiedit:settings';
const DEFAULTS: Settings = { fontSize: 14, wrap: true, panel: true, minor: false, watch: 'preferences', open: { fixlinks: true } };
const stored = readStore<Partial<Settings>>(KEY, {});
const s = reactive<Settings>({ ...DEFAULTS, ...stored, open: { ...DEFAULTS.open, ...(stored.open || {}) } });
watch(s, (v) => writeStore(KEY, v), { deep: true });

const route = useRoute();
const router = useRouter();
const editor = ref<InstanceType<typeof CodeEditor> | null>(null);

const titleInput = ref(typeof route.query.title === 'string' ? route.query.title : '');
const suggestions = ref<string[]>([]);
const suggestOpen = ref(false);
const loading = ref(false);
const loadError = ref('');
const page = ref<EditPage | null>(null);
const text = ref('');
const tab = ref<Tab>('edit');
const sel = ref<Sel>({ from: 0, to: 0, text: '' });
const hist = ref({ undo: 0, redo: 0 });
const draftOffer = ref<Draft | null>(null);

const use = ref<ToolUse>({});
const summary = ref('');
const summaryTouched = ref(false);
const autoSummary = ref('');

const proposal = ref<Proposal | null>(null);
const proposalDiff = ref<string | null>(null);
const proposalError = ref('');

const previewHtml = ref('');
const previewFor = ref<string | null>(null);
const diffHtml = ref('');
const diffFor = ref<string | null>(null);
const viewBusy = ref(false);
const viewError = ref('');

const saveOpen = ref(false);
const saving = ref(false);
const saveError = ref('');
const saved = ref<SaveAnswer | null>(null);
const conflict = ref<{ mine: string; current: EditPage; diff: string | null } | null>(null);

const dirty = computed(() => !!page.value && text.value !== page.value.text);
const rtl = computed(() => !!page.value?.rtl);
const ctx = computed<Ctx>(() => ({
  wiki: target.value,
  source: source.value,
  title: page.value?.title || '',
  text: text.value,
  lang: page.value?.lang || targetWiki.value?.lang || '',
  sourceLang: sourceWiki.value?.lang || '',
  rtl: rtl.value,
}));
const protectedLevel = computed(() => page.value?.protection.find((p) => p.type === (page.value?.exists ? 'edit' : 'create'))?.level || '');

let suggestTimer: ReturnType<typeof setTimeout> | null = null;
watch(titleInput, (q) => {
  if (suggestTimer) clearTimeout(suggestTimer);
  const v = q.trim();
  if (!v || !targetWiki.value || v === page.value?.title) { suggestions.value = []; return; }
  suggestTimer = setTimeout(async () => {
    try {
      const r = await get<{ titles: string[] }>(`/api/wikiedit/suggest?wiki=${encodeURIComponent(target.value)}&q=${encodeURIComponent(v)}`);
      if (titleInput.value.trim() === v) suggestions.value = r.titles.filter((x) => x !== v);
    } catch { suggestions.value = []; }
  }, 200);
});

function clearViews() {
  previewFor.value = null;
  diffFor.value = null;
  previewHtml.value = '';
  diffHtml.value = '';
  viewError.value = '';
}

async function open(title = titleInput.value) {
  const tt = title.trim();
  if (!tt || !targetWiki.value) return;
  if (dirty.value && !window.confirm(t('You have unsaved changes. Open another page anyway? A draft is kept in this browser.'))) return;
  suggestOpen.value = false;
  suggestions.value = [];
  loading.value = true;
  loadError.value = '';
  try {
    const p = await post<EditPage>('/api/wikiedit/load', { wiki: target.value, title: tt });
    page.value = p;
    titleInput.value = p.title;
    text.value = p.text;
    editor.value?.reset(p.text);
    use.value = {};
    summary.value = '';
    summaryTouched.value = false;
    proposal.value = null;
    conflict.value = null;
    saved.value = null;
    tab.value = 'edit';
    clearViews();
    const d = readStore<Draft | null>(draftKey(target.value, p.title), null);
    draftOffer.value = d && typeof d.text === 'string' && d.text !== p.text ? d : null;
    if (route.query.title !== p.title || route.query.wiki !== target.value) void router.replace({ query: { ...route.query, wiki: target.value, title: p.title } });
  } catch (e) {
    loadError.value = errText(e);
  } finally {
    loading.value = false;
  }
}

function closeSuggest() { setTimeout(() => { suggestOpen.value = false; }, 150); }

function pickSuggestion(x: string) {
  titleInput.value = x;
  void open(x);
}

function restoreDraft() {
  if (!draftOffer.value) return;
  text.value = draftOffer.value.text;
  draftOffer.value = null;
}
function discardDraft() {
  if (page.value) localStorage.removeItem(draftKey(target.value, page.value.title));
  draftOffer.value = null;
}

let draftTimer: ReturnType<typeof setTimeout> | null = null;
watch(text, () => {
  if (draftTimer) clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    const p = page.value;
    if (!p || draftOffer.value) return;
    const key = draftKey(target.value, p.title);
    if (text.value === p.text) localStorage.removeItem(key);
    else writeStore(key, { text: text.value, revid: p.revid, at: Date.now() } satisfies Draft);
  }, 1500);
  if (page.value && text.value === page.value.text) use.value = {};
});

watch(use, async (u) => {
  if (!useCount(u)) { autoSummary.value = ''; if (!summaryTouched.value) summary.value = ''; return; }
  try {
    const r = await post<{ summary: string }>('/api/wikiedit/summary', { wiki: target.value, use: u });
    autoSummary.value = r.summary;
    if (!summaryTouched.value) summary.value = r.summary;
  } catch {}
}, { deep: true });

watch(target, () => {
  page.value = null;
  text.value = '';
  editor.value?.reset('');
  proposal.value = null;
  conflict.value = null;
  saved.value = null;
  draftOffer.value = null;
  clearViews();
});

async function showPreview() {
  tab.value = 'preview';
  if (!page.value || previewFor.value === text.value) return;
  viewBusy.value = true;
  viewError.value = '';
  const snap = text.value;
  try {
    previewHtml.value = (await post<{ html: string }>('/api/preview', { wiki: target.value, title: page.value.title, text: snap })).html;
    previewFor.value = snap;
  } catch (e) {
    viewError.value = errText(e);
  } finally {
    viewBusy.value = false;
  }
}

async function showChanges() {
  tab.value = 'changes';
  const p = page.value;
  if (!p || diffFor.value === text.value) return;
  viewBusy.value = true;
  viewError.value = '';
  const snap = text.value;
  try {
    diffHtml.value = snap === p.text ? '' : (await post<{ html: string }>('/api/wikiedit/diff', p.exists ? { wiki: target.value, title: p.title, fromRevid: p.revid, text: snap } : { wiki: target.value, title: p.title, fromText: '', text: snap })).html;
    diffFor.value = snap;
  } catch (e) {
    viewError.value = errText(e);
  } finally {
    viewBusy.value = false;
  }
}

function onSelection() {
  if (editor.value) sel.value = editor.value.selection();
}

async function propose(p: Proposal) {
  proposal.value = p;
  proposalDiff.value = null;
  proposalError.value = '';
  if (p.text === p.basis) return;
  try {
    proposalDiff.value = (await post<{ html: string }>('/api/wikiedit/diff', { wiki: target.value, title: page.value?.title || '', fromText: p.basis, text: p.text })).html;
  } catch (e) {
    proposalError.value = errText(e);
  }
}
const proposalStale = computed(() => !!proposal.value && proposal.value.basis !== text.value);

function applyProposal() {
  const p = proposal.value;
  if (!p || proposalStale.value || p.text === p.basis) return;
  text.value = p.text;
  use.value = mergeUse(use.value, p.use);
  proposal.value = null;
  tab.value = 'edit';
}

function openSave() {
  if (!page.value) return;
  saveError.value = '';
  if (!summaryTouched.value) summary.value = autoSummary.value;
  saveOpen.value = true;
}

async function doSave() {
  const p = page.value;
  if (!p || !boot.user || saving.value) return;
  saving.value = true;
  saveError.value = '';
  const snap = text.value;
  try {
    const r = await post<SaveAnswer>('/api/wikiedit/save', {
      wiki: target.value, title: p.title, text: snap, summary: summary.value, minor: s.minor, watch: s.watch, isNew: !p.exists,
      baseRevid: p.exists ? p.revid : undefined, basetimestamp: p.timestamp || undefined, starttimestamp: p.starttimestamp, use: use.value, changes: useCount(use.value),
    });
    saveOpen.value = false;
    if (r.conflict && r.current) {
      conflict.value = { mine: snap, current: r.current, diff: null };
      try {
        conflict.value.diff = (await post<{ html: string }>('/api/wikiedit/diff', { wiki: target.value, title: p.title, fromText: r.current.text, text: snap })).html;
      } catch {}
      return;
    }
    saved.value = r;
    localStorage.removeItem(draftKey(target.value, p.title));
    try {
      const fresh = await post<EditPage>('/api/wikiedit/load', { wiki: target.value, title: r.title || p.title });
      page.value = fresh;
      if (text.value === snap) text.value = fresh.text;
    } catch {
      page.value = { ...p, exists: true, text: snap, revid: r.revid || p.revid, timestamp: r.timestamp || p.timestamp };
    }
    use.value = {};
    summary.value = '';
    summaryTouched.value = false;
    clearViews();
  } catch (e) {
    saveError.value = errText(e);
  } finally {
    saving.value = false;
  }
}

function keepMine() {
  const c = conflict.value;
  if (!c) return;
  page.value = { ...c.current };
  text.value = c.mine;
  conflict.value = null;
  clearViews();
}
function takeTheirs() {
  const c = conflict.value;
  if (!c) return;
  page.value = { ...c.current };
  text.value = c.current.text;
  use.value = {};
  conflict.value = null;
  clearViews();
}
async function copyMine() {
  if (conflict.value) try { await navigator.clipboard.writeText(conflict.value.mine); } catch {}
}

function onKey(e: KeyboardEvent) {
  const mod = e.ctrlKey || e.metaKey;
  if (!mod || !page.value) return;
  const k = e.key.toLowerCase();
  if (k === 's' && !e.shiftKey) { e.preventDefault(); openSave(); }
  else if (k === 'p' && e.shiftKey) { e.preventDefault(); void showPreview(); }
  else if (k === 'd' && e.shiftKey) { e.preventDefault(); void showChanges(); }
}
function beforeUnload(e: BeforeUnloadEvent) {
  if (dirty.value) { e.preventDefault(); e.returnValue = ''; }
}
onMounted(() => {
  window.addEventListener('keydown', onKey);
  window.addEventListener('beforeunload', beforeUnload);
  if (typeof route.query.wiki === 'string' && route.query.wiki && route.query.wiki !== target.value) target.value = route.query.wiki;
  if (titleInput.value.trim()) setTimeout(() => { if (targetWiki.value) void open(); }, 0);
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey);
  window.removeEventListener('beforeunload', beforeUnload);
});
watch(targetWiki, (w, old) => { if (w && !old && !page.value && titleInput.value.trim() && route.query.title) void open(); });

const font = (d: number) => { s.fontSize = Math.min(24, Math.max(10, s.fontSize + d)); };
const fmt = (iso: string | null) => (iso ? iso.replace('T', ' ').replace('Z', '') : '');
const SECTIONS = [
  { id: 'fixlinks', icon: 'link', title: 'Link Fixer' },
  { id: 'categories', icon: 'category', title: 'Categories' },
  { id: 'refs', icon: 'quote', title: 'References' },
  { id: 'tags', icon: 'tags', title: 'Maintenance tags' },
  { id: 'rules', icon: 'replace', title: 'Find & replace rules' },
  { id: 'disambig', icon: 'arrows-split', title: 'Disambiguation links' },
  { id: 'translate', icon: 'language', title: 'Translate selection' },
  { id: 'wikidata', icon: 'database', title: 'Wikidata' },
] as const;
</script>

<template>
  <div class="wi-tool wi-wikiedit">
    <div class="card">
      <div class="card-body we-openbar">
        <div class="we-title">
          <input
            v-model="titleInput" class="form-control" :placeholder="t('Page title')" :aria-label="t('Page title')" autocomplete="off" :disabled="!targetWiki"
            @focus="suggestOpen = true" @blur="closeSuggest" @keydown.enter.prevent="open()" @keydown.esc="suggestOpen = false"
          />
          <ul v-if="suggestOpen && suggestions.length" class="we-suggest" role="listbox">
            <li v-for="x in suggestions" :key="x" role="option"><button type="button" @mousedown.prevent="pickSuggestion(x)">{{ x }}</button></li>
          </ul>
        </div>
        <button type="button" class="btn btn-primary" :disabled="!titleInput.trim() || !targetWiki || loading" @click="open()"><i class="ti ti-file-pencil me-1"></i>{{ loading ? t('Loading…') : t('Open') }}</button>
      </div>
      <div v-if="page" class="card-body we-status">
        <span v-if="!page.exists" class="badge bg-green-lt">{{ t('New page') }}</span>
        <span v-else class="badge bg-blue-lt">{{ t('Revision {id}', { id: page.revid }) }} · {{ fmt(page.timestamp) }}</span>
        <span v-if="page.redirect" class="badge bg-orange-lt">{{ t('Redirect') }}</span>
        <span v-if="protectedLevel" class="badge bg-red-lt"><i class="ti ti-lock me-1"></i>{{ protectedLevel }}</span>
        <span v-if="page.contentmodel !== 'wikitext'" class="badge bg-orange-lt">{{ page.contentmodel }}</span>
        <span v-if="dirty" class="badge bg-secondary-lt">{{ t('Unsaved changes') }}</span>
        <a v-if="targetWiki && page.exists" :href="pageUrl(targetWiki, page.title)" target="_blank" rel="noopener" class="ms-auto">{{ page.title }} <i class="ti ti-external-link"></i></a>
      </div>
      <div v-if="!targetWiki" class="card-body pt-0"><p class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a target wiki to start.') }}</span></p></div>
      <div v-if="loadError" class="card-body pt-0"><p class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ loadError }}</span></p></div>
    </div>

    <div v-if="draftOffer" class="alert alert-info wi-alert wi-alert-row">
      <i class="ti ti-device-floppy"></i>
      <span class="wi-grow">{{ t('A draft of this page from {when} is saved in this browser.', { when: new Date(draftOffer.at).toLocaleString() }) }}<span v-if="page && draftOffer.revid !== page.revid"> {{ t('The page has changed since then.') }}</span></span>
      <button type="button" class="btn btn-sm btn-primary" @click="restoreDraft">{{ t('Restore') }}</button>
      <button type="button" class="btn btn-sm" @click="discardDraft">{{ t('Discard') }}</button>
    </div>

    <div v-if="saved && !saved.conflict" class="alert alert-success wi-alert wi-alert-row">
      <i class="ti ti-circle-check"></i>
      <span class="wi-grow">{{ saved.nochange ? t('No change needed') : t('Saved.') }} <a v-if="targetWiki && saved.title" :href="pageUrl(targetWiki, saved.title)" target="_blank" rel="noopener">{{ saved.title }}</a></span>
      <a v-if="saved.revid && targetWiki" :href="diffUrl(targetWiki, saved.revid)" target="_blank" rel="noopener" class="btn btn-sm">{{ t('diff') }}</a>
    </div>

    <div v-if="conflict" class="card we-conflict">
      <div class="card-header"><h3 class="card-title"><i class="ti ti-git-merge me-1"></i>{{ t('Edit conflict') }}</h3></div>
      <div class="card-body">
        <p class="wi-hint">{{ t('Someone saved this page after you opened it (revision {id}). Compare the versions, then keep yours (it will be saved over the new revision when you save again) or take the current one.', { id: conflict.current.revid }) }}</p>
        <h4 class="we-h">{{ t('Changes from the current version to yours') }}</h4>
        <DiffTable v-if="conflict.diff" :html="conflict.diff" />
        <p v-else-if="conflict.diff === ''" class="wi-hint">{{ t('The two versions are the same.') }}</p>
        <div class="row g-2 mt-1">
          <div class="col-12 col-md-6"><label class="form-label">{{ t('Your text') }}</label><textarea class="form-control wi-mono we-merge" readonly :value="conflict.mine" :dir="rtl ? 'rtl' : 'ltr'"></textarea></div>
          <div class="col-12 col-md-6"><label class="form-label">{{ t('Current text') }}</label><textarea class="form-control wi-mono we-merge" readonly :value="conflict.current.text" :dir="rtl ? 'rtl' : 'ltr'"></textarea></div>
        </div>
        <div class="wi-actions">
          <button type="button" class="btn btn-primary" @click="keepMine"><i class="ti ti-check me-1"></i>{{ t('Keep my text') }}</button>
          <button type="button" class="btn" @click="takeTheirs"><i class="ti ti-download me-1"></i>{{ t('Use the current text') }}</button>
          <button type="button" class="btn" @click="copyMine"><i class="ti ti-copy me-1"></i>{{ t('Copy my text') }}</button>
        </div>
      </div>
    </div>

    <div class="row g-3">
      <div class="col-12 wi-col" :class="{ 'col-xl-8': s.panel && page }">
        <div class="card we-main">
          <div class="card-header we-head">
            <ul class="nav nav-tabs card-header-tabs we-tabs" role="tablist">
              <li class="nav-item"><button type="button" class="nav-link" :class="{ active: tab === 'edit' }" role="tab" :aria-selected="tab === 'edit'" @click="tab = 'edit'"><i class="ti ti-code me-1"></i>{{ t('Edit') }}</button></li>
              <li class="nav-item"><button type="button" class="nav-link" :class="{ active: tab === 'preview' }" role="tab" :aria-selected="tab === 'preview'" :disabled="!page" :title="'Ctrl+Shift+P'" @click="showPreview"><i class="ti ti-eye me-1"></i>{{ t('Preview') }}</button></li>
              <li class="nav-item"><button type="button" class="nav-link" :class="{ active: tab === 'changes' }" role="tab" :aria-selected="tab === 'changes'" :disabled="!page" :title="'Ctrl+Shift+D'" @click="showChanges"><i class="ti ti-arrows-diff me-1"></i>{{ t('Changes') }}</button></li>
            </ul>
            <div class="we-tools" role="toolbar" :aria-label="t('Editor')">
              <button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="!hist.undo" :title="t('Undo') + ' (Ctrl+Z)'" @click="editor?.undo()"><i class="ti ti-arrow-back-up"></i></button>
              <button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="!hist.redo" :title="t('Redo') + ' (Ctrl+Y)'" @click="editor?.redo()"><i class="ti ti-arrow-forward-up"></i></button>
              <button type="button" class="btn btn-sm btn-ghost-secondary" :title="t('Find') + ' (Ctrl+F)'" @click="tab = 'edit'; editor?.openSearch()"><i class="ti ti-search"></i></button>
              <button type="button" class="btn btn-sm btn-ghost-secondary" :title="t('Replace') + ' (Ctrl+H)'" @click="tab = 'edit'; editor?.openReplace()"><i class="ti ti-replace"></i></button>
              <button type="button" class="btn btn-sm btn-ghost-secondary" :title="t('Smaller text')" @click="font(-1)"><i class="ti ti-text-decrease"></i></button>
              <span class="we-size">{{ s.fontSize }}</span>
              <button type="button" class="btn btn-sm btn-ghost-secondary" :title="t('Larger text')" @click="font(1)"><i class="ti ti-text-increase"></i></button>
              <button type="button" class="btn btn-sm btn-ghost-secondary" :class="{ active: s.wrap }" :aria-pressed="s.wrap" :title="t('Wrap lines')" @click="s.wrap = !s.wrap"><i class="ti ti-text-wrap"></i></button>
              <button type="button" class="btn btn-sm btn-ghost-secondary d-none d-xl-inline-flex" :aria-pressed="s.panel" :title="s.panel ? t('Hide tools') : t('Show tools')" @click="s.panel = !s.panel"><i :class="s.panel ? 'ti ti-layout-sidebar-right-collapse' : 'ti ti-layout-sidebar-right-expand'"></i></button>
              <button type="button" class="btn btn-sm btn-primary" :disabled="!page" :title="'Ctrl+S'" @click="openSave"><i class="ti ti-device-floppy me-1"></i>{{ t('Save') }}</button>
            </div>
          </div>
          <div class="card-body we-body">
            <div v-show="tab === 'edit'" class="we-edit">
              <CodeEditor
                ref="editor" v-model="text" class="we-cm" :rtl="rtl" :lang="ctx.lang" :font-size="s.fontSize" :wrap="s.wrap" :label="t('Wikitext')"
                :placeholder="page ? (page.exists ? '' : t('Start writing the new page…')) : t('Open a page to start editing.')"
                @selection="onSelection" @history="hist = $event"
              />
            </div>
            <div v-if="tab !== 'edit'" class="we-view">
              <p v-if="viewBusy" class="wi-hint">{{ t('Loading…') }}</p>
              <p v-if="viewError" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ viewError }}</span></p>
              <template v-if="tab === 'preview' && !viewBusy">
                <div class="we-preview mw-parser-output" :dir="rtl ? 'rtl' : 'ltr'" :lang="ctx.lang" v-html="previewHtml"></div>
              </template>
              <template v-if="tab === 'changes' && !viewBusy">
                <p v-if="!dirty" class="wi-hint">{{ t('No changes yet.') }}</p>
                <DiffTable v-else-if="diffHtml" :html="diffHtml" />
              </template>
              <div v-if="(tab === 'preview' && previewFor !== null && previewFor !== text) || (tab === 'changes' && diffFor !== null && diffFor !== text)" class="wi-actions">
                <button type="button" class="btn btn-sm" @click="previewFor = null; diffFor = null; tab === 'preview' ? showPreview() : showChanges()"><i class="ti ti-refresh me-1"></i>{{ t('Update') }}</button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div v-if="page" class="col-12 col-xl-4 wi-col we-side" :class="{ 'd-xl-none': !s.panel }">
        <div v-if="proposal" class="card we-proposal">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-arrows-diff me-1"></i>{{ t('Proposed change') }}: {{ proposal.label }}</h3></div>
          <div class="card-body">
            <p v-if="proposal.note" class="wi-hint">{{ proposal.note }}</p>
            <p v-if="proposal.text === proposal.basis" class="wi-msg is-success"><i class="ti ti-circle-check"></i><span>{{ t('Nothing to change.') }}</span></p>
            <template v-else>
              <p v-if="proposalStale" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('The text changed since this check. Run it again.') }}</span></p>
              <p v-if="proposalError" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ proposalError }}</span></p>
              <p v-else-if="proposalDiff === null" class="wi-hint">{{ t('Loading…') }}</p>
              <DiffTable v-else :html="proposalDiff" inline />
            </template>
            <div class="wi-actions">
              <button type="button" class="btn btn-primary btn-sm" :disabled="proposalStale || proposal.text === proposal.basis" @click="applyProposal"><i class="ti ti-check me-1"></i>{{ t('Apply to the editor') }}</button>
              <button type="button" class="btn btn-sm" @click="proposal = null">{{ t('Discard') }}</button>
            </div>
          </div>
        </div>

        <p class="wi-hint we-note">{{ t('The tools work on the text in the editor. Nothing is saved until you press Save.') }}</p>

        <ZFold v-for="sec in SECTIONS" :key="sec.id" v-model="s.open[sec.id]" :title="t(sec.title)" :icon="sec.icon">
          <FixLinksPanel v-if="sec.id === 'fixlinks'" :ctx="ctx" @propose="propose" />
          <CategoriesPanel v-else-if="sec.id === 'categories'" :ctx="ctx" @propose="propose" />
          <RefsPanel v-else-if="sec.id === 'refs'" :ctx="ctx" @propose="propose" />
          <TagsPanel v-else-if="sec.id === 'tags'" :ctx="ctx" @propose="propose" />
          <RulesPanel v-else-if="sec.id === 'rules'" :ctx="ctx" @propose="propose" />
          <DisambigPanel v-else-if="sec.id === 'disambig'" :ctx="ctx" @propose="propose" />
          <TranslatePanel v-else-if="sec.id === 'translate'" :ctx="ctx" :selection="sel" @propose="propose" />
          <WikidataPanel v-else :wiki="ctx.wiki" :title="page.title" :exists="page.exists" />
        </ZFold>
      </div>
    </div>

    <ZModal v-model:open="saveOpen" :title="t('Save changes')" :primary="saving ? t('Saving…') : t('Save')" icon="device-floppy" @primary="doSave">
      <div class="we-save">
        <LoginCard v-if="!boot.user" />
        <p v-if="page && !dirty && page.exists" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('There are no changes to save.') }}</span></p>
        <label class="form-label" for="we-summary">{{ t('Edit summary') }}</label>
        <input id="we-summary" v-model="summary" class="form-control" maxlength="450" :dir="rtl ? 'rtl' : 'auto'" @input="summaryTouched = true" />
        <p class="wi-hint">{{ t('“· Wikimedia ToolKIT” is added at the end.') }}</p>
        <label class="form-check mt-2"><input v-model="s.minor" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('This is a minor edit') }}</span></label>
        <label class="form-label mt-2" for="we-watch">{{ t('Watchlist') }}</label>
        <select id="we-watch" v-model="s.watch" class="form-select form-select-sm">
          <option value="preferences">{{ t('As in my preferences') }}</option>
          <option value="watch">{{ t('Watch this page') }}</option>
          <option value="unwatch">{{ t('Stop watching') }}</option>
          <option value="nochange">{{ t('Do not change') }}</option>
        </select>
        <p v-if="saveError" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ saveError }}</span></p>
      </div>
    </ZModal>
  </div>
</template>

<style>
.wi-wikiedit .we-openbar { display: flex; gap: .5rem; align-items: center; flex-wrap: wrap; }
.wi-wikiedit .we-title { position: relative; flex: 1 1 16rem; min-width: 0; }
.wi-wikiedit .we-suggest { position: absolute; z-index: 20; left: 0; right: 0; top: 100%; margin: 2px 0 0; padding: 4px 0; list-style: none; background: var(--z-surface); border: 1px solid var(--z-border-strong); border-radius: 8px; box-shadow: 0 8px 24px rgba(0,0,0,.12); max-height: 18rem; overflow-y: auto; }
.wi-wikiedit .we-suggest button { display: block; width: 100%; text-align: start; padding: .35rem .75rem; border: 0; background: transparent; color: var(--z-fg); font: inherit; overflow-wrap: anywhere; }
.wi-wikiedit .we-suggest button:hover { background: var(--z-hover); }
.wi-wikiedit .we-status { display: flex; flex-wrap: wrap; gap: .4rem; align-items: center; padding-top: 0; }
.wi-wikiedit .we-head { justify-content: space-between; padding-bottom: 0; }
.wi-wikiedit .we-tabs { margin-bottom: 0; flex-wrap: nowrap; }
.wi-wikiedit .we-tabs .nav-link { white-space: nowrap; }
.wi-wikiedit .we-tools { display: flex; flex-wrap: wrap; align-items: center; gap: .15rem; padding-bottom: .4rem; }
.wi-wikiedit .we-tools .btn.active { background: var(--z-brand-soft); }
.wi-wikiedit .we-size { font-size: .8rem; color: var(--z-fg-muted); min-width: 1.5rem; text-align: center; }
.wi-wikiedit .we-body { padding: .5rem; }
.wi-wikiedit .we-cm { height: max(360px, calc(100vh - 300px)); }
.wi-wikiedit .we-view { min-height: 360px; padding: .5rem; overflow-x: auto; }
.wi-wikiedit .we-preview { overflow-wrap: anywhere; }
.wi-wikiedit .we-preview img { max-width: 100%; height: auto; }
.wi-wikiedit .we-preview table { max-width: 100%; }
.wi-wikiedit .we-merge { height: 16rem; font-size: .8rem; }
.wi-wikiedit .we-h { margin: .75rem 0 .5rem; font-size: .95rem; font-weight: 650; }
.wi-wikiedit .we-side { display: flex; flex-direction: column; gap: .75rem; }
.wi-wikiedit .we-side > .card { margin: 0; }
.wi-wikiedit .we-note { margin: 0; }
.wi-wikiedit .we-proposal .wi-diff-wrap { max-height: 50vh; overflow: auto; }
.wi-wikiedit .we-save { display: flex; flex-direction: column; gap: .25rem; min-width: min(28rem, 80vw); }
.we-panel { display: flex; flex-direction: column; gap: .35rem; min-width: 0; }
.we-panel .wi-actions { margin: .35rem 0 .15rem; }
.we-checks { display: flex; flex-direction: column; gap: .1rem; }
.we-scroll { max-height: 16rem; overflow-y: auto; }
.we-list .list-group-item { padding: .35rem .25rem; background: transparent; overflow-wrap: anywhere; }
.we-list .list-group-item.is-off { opacity: .5; text-decoration: line-through; }
.we-catrow, .we-oprow { display: flex; align-items: center; gap: .25rem; min-width: 0; }
.we-from { color: var(--z-fg-muted); }
.we-red { color: var(--z-red); }
.we-sub { border-top: 1px solid var(--z-border); padding-top: .5rem; margin-top: .25rem; display: flex; flex-direction: column; gap: .35rem; min-width: 0; }
.we-plain { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: .15rem; font-size: .875rem; overflow-wrap: anywhere; }
.we-sugg { list-style: none; padding: 0; margin: 0; display: flex; flex-wrap: wrap; gap: .15rem; }
.we-key { flex: 0 1 7rem !important; }
.we-lang { flex: 0 1 5rem !important; }
.we-all { flex: 0 1 12rem !important; }
.we-ref { border: 1px solid var(--z-border); border-radius: 8px; padding: .4rem .5rem; display: flex; flex-direction: column; gap: .3rem; min-width: 0; }
.we-ref.is-off { opacity: .6; }
.we-url { overflow-wrap: anywhere; font-size: .85rem; }
.we-code { font-size: .78rem; }
.we-details summary { cursor: pointer; font-size: .875rem; }
.we-item { margin: 0; overflow-wrap: anywhere; }
@media (max-width: 767.98px) {
  .wi-wikiedit .we-cm { height: 60vh; }
  .wi-wikiedit .we-head { flex-direction: column; align-items: stretch; }
  .wi-wikiedit .we-tabs { overflow-x: auto; }
}
</style>
