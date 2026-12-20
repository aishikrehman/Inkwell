<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { boot, get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { diffUrl, pageUrl, target, targetWiki } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import LoginCard from '@/components/LoginCard.vue';
import ZField from '@/components/z/ZField.vue';

type CiteKind = 'web' | 'news' | 'journal' | 'book';
interface CiteTemplate { kind: CiteKind; name: string; found: boolean; params: Record<string, string> }
interface CiteTemplates { templates: Record<CiteKind, CiteTemplate> }
interface Proposal { raw: string; url: string; kind: CiteKind | null; template: string | null; replacement: string | null; title: string | null; error: string | null }
interface Scan { title: string; revid: number; oldText: string; refs: Proposal[]; templates: CiteTemplates }
interface Row extends Proposal { on: boolean; edited: string }
interface Applied { title: string; revid: number; oldText: string; text: string; applied: number; diff: string }
interface Saved { revid: number | null; nochange: boolean; title: string }
interface Settings { title: string; addAccess: boolean; note: string }

const KEY = 'wi-settings:reffill';
const s = reactive<Settings>({ title: '', addAccess: true, note: '', ...readStore<Partial<Settings>>(KEY, {}) });
watch(s, (v) => writeStore(KEY, v), { deep: true });

const today = () => new Date().toISOString().slice(0, 10);
const accessDate = ref(today());
const KINDS: { kind: CiteKind; label: string }[] = [
  { kind: 'web', label: 'Web page' },
  { kind: 'news', label: 'News' },
  { kind: 'journal', label: 'Journal' },
  { kind: 'book', label: 'Book' },
];

const templates = ref<CiteTemplates | null>(null);
const tplError = ref('');
const scanning = ref(false);
const scan = ref<Scan | null>(null);
const rows = ref<Row[]>([]);
const error = ref('');
const preview = ref<Applied | null>(null);
const previewing = ref(false);
const saving = ref(false);
const saved = ref<Saved | null>(null);

async function loadTemplates() {
  templates.value = null;
  tplError.value = '';
  const w = targetWiki.value;
  if (!w) return;
  try {
    const r = await get<CiteTemplates>(`/api/reffill/templates?wiki=${encodeURIComponent(w.dbname)}`);
    if (targetWiki.value?.dbname === w.dbname) templates.value = r;
  } catch (e) {
    tplError.value = errText(e);
  }
}
watch(targetWiki, () => { scan.value = null; rows.value = []; preview.value = null; saved.value = null; error.value = ''; void loadTemplates(); }, { immediate: true });

const chosen = computed(() => rows.value.filter((r) => r.on && r.edited.trim()));
const found = computed(() => rows.value.filter((r) => r.replacement).length);
watch(() => rows.value.map((r) => `${r.on}:${r.edited}`).join('\n'), () => { preview.value = null; });

async function runScan() {
  const title = s.title.trim();
  if (!title || !targetWiki.value) return;
  scanning.value = true;
  error.value = '';
  scan.value = null;
  rows.value = [];
  preview.value = null;
  saved.value = null;
  try {
    const r = await post<Scan>('/api/reffill/scan', { wiki: target.value, title, accessDate: s.addAccess ? accessDate.value.trim() : '' });
    scan.value = r;
    templates.value = r.templates;
    rows.value = r.refs.map((p) => ({ ...p, on: !!p.replacement, edited: p.replacement || '' }));
  } catch (e) {
    error.value = errText(e);
  } finally {
    scanning.value = false;
  }
}

async function showChanges() {
  if (!scan.value || !chosen.value.length) return;
  previewing.value = true;
  error.value = '';
  try {
    preview.value = await post<Applied>('/api/reffill/apply', { wiki: target.value, title: scan.value.title, picks: chosen.value.map((r) => ({ raw: r.raw, replacement: r.edited.trim() })) });
  } catch (e) {
    error.value = errText(e);
  } finally {
    previewing.value = false;
  }
}

async function save() {
  const p = preview.value;
  if (!p || !p.applied || !boot.user) return;
  saving.value = true;
  error.value = '';
  try {
    saved.value = await post<Saved>('/api/reffill/save', { wiki: target.value, title: p.title, text: p.text, baseRevid: p.revid, n: p.applied, note: s.note });
    preview.value = null;
    rows.value = [];
  } catch (e) {
    error.value = errText(e);
  } finally {
    saving.value = false;
  }
}

function setAll(on: boolean) {
  for (const r of rows.value) if (r.edited.trim()) r.on = on;
}
</script>

<template>
  <div class="wi-tool wi-reffill">
    <div class="row g-3">
      <div class="col-12 col-xl-4 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-file-search me-1"></i>{{ t('Page') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Page title')">
              <input v-model="s.title" class="form-control" @keydown.enter.prevent="runScan" />
            </ZField>
            <label class="form-check"><input v-model="s.addAccess" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Add the access date') }}</span></label>
            <ZField v-if="s.addAccess" :label="t('Access date')" :help="t('Written as it is. Today in yyyy-mm-dd by default.')">
              <input v-model="accessDate" class="form-control" maxlength="40" />
            </ZField>
            <ZField :label="t('Edit summary note')" :help="t('Optional, added after the summary.')">
              <input v-model="s.note" class="form-control" maxlength="200" />
            </ZField>
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="!s.title.trim() || !targetWiki || scanning" @click="runScan"><i class="ti ti-search me-1"></i>{{ scanning ? t('Looking up references…') : t('Find bare references') }}</button>
            </div>
            <p v-if="!targetWiki" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a target wiki to start.') }}</span></p>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-quote me-1"></i>{{ t('Citation templates on this wiki') }}</h3></div>
          <div class="card-body">
            <p class="wi-hint">{{ t('Found through Wikidata from the English templates. Parameter names come from each template\'s TemplateData; English names are used where none match.') }}</p>
            <p v-if="tplError" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ tplError }}</span></p>
            <p v-else-if="targetWiki && !templates" class="wi-hint">{{ t('Loading…') }}</p>
            <ul v-if="templates" class="list-group list-group-flush wi-reffill-tpls">
              <li v-for="k in KINDS" :key="k.kind" class="list-group-item">
                <span class="wi-grow">{{ t(k.label) }}</span>
                <code>{{ templates.templates[k.kind].name }}</code>
                <span v-if="templates.templates[k.kind].found" class="badge bg-green-lt">{{ t('{n} parameters mapped', { n: Object.keys(templates.templates[k.kind].params).length }) }}</span>
                <span v-else class="badge bg-orange-lt">{{ k.kind === 'web' ? t('Not found') : t('Not found, web page is used') }}</span>
              </li>
            </ul>
          </div>
        </div>
      </div>

      <div class="col-12 col-xl-8 wi-col">
        <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
        <div v-if="saved" class="alert alert-success wi-alert">
          <i class="ti ti-circle-check"></i>
          <span class="wi-grow">{{ saved.nochange ? t('No change needed') : t('Saved.') }} <a v-if="targetWiki" :href="pageUrl(targetWiki, saved.title)" target="_blank" rel="noopener">{{ saved.title }}</a></span>
          <a v-if="saved.revid && targetWiki" :href="diffUrl(targetWiki, saved.revid)" target="_blank" rel="noopener" class="btn btn-sm">{{ t('diff') }}</a>
        </div>

        <div v-if="scan" class="card">
          <div class="card-header">
            <h3 class="card-title"><i class="ti ti-list-check me-1"></i>{{ t('References') }}: <a v-if="targetWiki" :href="pageUrl(targetWiki, scan.title)" target="_blank" rel="noopener">{{ scan.title }}</a></h3>
          </div>
          <div class="card-body">
            <p v-if="!rows.length" class="wi-hint">{{ t('No bare references were found on this page.') }}</p>
            <template v-else>
              <div class="wi-actions">
                <span class="wi-hint">{{ t('{found} of {total} references can be filled.', { found, total: rows.length }) }}</span>
                <button type="button" class="btn btn-sm" @click="setAll(true)">{{ t('Select all') }}</button>
                <button type="button" class="btn btn-sm" @click="setAll(false)">{{ t('Select none') }}</button>
              </div>
              <div v-for="(r, i) in rows" :key="i" class="wi-reffill-ref" :class="{ 'is-off': !r.on }">
                <label class="form-check">
                  <input v-model="r.on" class="form-check-input" type="checkbox" :disabled="!r.edited.trim()" />
                  <span class="form-check-label"><a :href="r.url" target="_blank" rel="noopener noreferrer">{{ r.url }}</a></span>
                </label>
                <div class="wi-reffill-label">{{ t('Before') }}</div>
                <pre class="wi-reffill-code">{{ r.raw }}</pre>
                <p v-if="r.error" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t(r.error) }}</span></p>
                <template v-if="r.replacement || r.edited">
                  <div class="wi-reffill-label">{{ t('After') }} <span v-if="r.template" class="badge bg-blue-lt">{{ r.template }}</span></div>
                  <textarea v-model="r.edited" class="form-control wi-reffill-edit" rows="3" spellcheck="false" :aria-label="t('After')"></textarea>
                </template>
              </div>
              <div class="wi-actions">
                <button type="button" class="btn btn-primary" :disabled="!chosen.length || previewing" @click="showChanges"><i class="ti ti-arrows-diff me-1"></i>{{ previewing ? t('Loading…') : t('Show changes ({n})', { n: chosen.length }) }}</button>
              </div>
            </template>
          </div>
        </div>

        <div v-if="preview" class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-arrows-diff me-1"></i>{{ t('Changes') }}</h3></div>
          <div class="card-body">
            <p v-if="!preview.applied" class="wi-hint">{{ t('The chosen references are no longer on the page.') }}</p>
            <template v-else>
              <p class="wi-hint">{{ t('{n} references will be filled.', { n: preview.applied }) }}</p>
              <DiffTable :html="preview.diff" />
              <div class="wi-actions">
                <button type="button" class="btn btn-primary" :disabled="!boot.user || saving" @click="save"><i class="ti ti-device-floppy me-1"></i>{{ saving ? t('Saving…') : t('Save') }}</button>
              </div>
              <LoginCard v-if="!boot.user" :what="t('Log in to save changes.')" />
            </template>
          </div>
        </div>

        <div v-if="!scan && !saved" class="card">
          <div class="card-body">
            <p class="wi-hint">{{ t('Finds references that are only a link, looks the link up with Citoid and writes a citation template in the local names. Check every reference before saving.') }}</p>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-reffill-tpls .list-group-item { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; padding-left: 0; padding-right: 0; overflow-wrap: anywhere; }
.wi-reffill-ref { border: 1px solid var(--z-border); border-radius: 8px; padding: 0.75rem; margin-bottom: 0.75rem; min-width: 0; }
.wi-reffill-ref.is-off { opacity: 0.7; }
.wi-reffill-ref .form-check-label { overflow-wrap: anywhere; }
.wi-reffill-label { font-size: 0.8rem; font-weight: 600; color: var(--z-fg-muted); margin: 0.5rem 0 0.25rem; }
.wi-reffill-code { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; padding: 0.5rem; background: var(--z-bg-muted, #f6f6f6); border-radius: 6px; font-size: 0.8rem; }
.wi-reffill-edit { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 0.8rem; }
</style>
