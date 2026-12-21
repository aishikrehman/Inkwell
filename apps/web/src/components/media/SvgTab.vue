<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { boot, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { target, targetWiki, wikiByName } from '@/lib/wikis';
import ZField from '@/components/z/ZField.vue';
import AccessNote from './AccessNote.vue';
import DetailsForm from './DetailsForm.vue';
import MdStatus, { type StatusKind } from './MdStatus.vue';
import {
  WARNING_TEXT, captionOf, detailFields, fileUrl, mediaConfig, newDetails, safeTitle, sendUpload, useInfoTemplate, useLicenseMap, useTargetAccess, wikiMedia,
  type MediaConfig, type UploadWarning, type WikiMedia,
} from './shared';

interface SvgFile { title: string; name: string; exists: boolean; shared: boolean; url: string | null; descriptionUrl: string | null; thumb: string | null }
interface Issue { level: 'error' | 'warning' | 'info'; code: string; message: string; line?: number }
interface Unit { key: number; id: string | null; parts: string[]; langs: Record<string, string[]> }
interface Check { ok: boolean; issues: Issue[]; info: { bytes: number; width: string | null; height: string | null; viewBox: string | null; texts: number; languages: string[] }; units: Unit[]; languages: string[] }

const BLANK = '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">\n  \n</svg>\n';
const COMMONS = 'commonswiki';

const cfg = ref<MediaConfig | null>(null);
const openName = ref('');
const file = ref<SvgFile | null>(null);
const fileWiki = ref('');
const code = ref('');
const loaded = ref('');
const check = ref<Check | null>(null);
const previewUrl = ref('');
const error = ref('');
const busy = ref('');
const lang = ref('');
const fromLang = ref('en');
const drafts = ref<Record<number, string[]>>({});
const comment = ref('');
const newName = ref('');
const d = reactive(newDetails());
const wm = ref<WikiMedia | null>(null);
const result = ref<{ kind: StatusKind; text: string; url?: string | null; warnings?: UploadWarning[]; filekey?: string | null } | null>(null);
let checkTimer: ReturnType<typeof setTimeout> | null = null;

const uploadWiki = computed(() => (file.value ? fileWiki.value : target.value));
const licenseMap = useLicenseMap(uploadWiki);
const infoTemplate = useInfoTemplate(uploadWiki);
const { state: access } = useTargetAccess(uploadWiki, () => !!boot.user);
const changed = computed(() => code.value !== loaded.value);
const errors = computed(() => check.value?.issues.filter((i) => i.level === 'error').length || 0);
const LEVEL: Record<Issue['level'], { kind: StatusKind; word: string }> = { error: { kind: 'bad', word: 'Error' }, warning: { kind: 'warn', word: 'Warning' }, info: { kind: 'info', word: 'Note' } };

onMounted(async () => { cfg.value = await mediaConfig().catch(() => null); });
onBeforeUnmount(() => { if (previewUrl.value) URL.revokeObjectURL(previewUrl.value); if (checkTimer) clearTimeout(checkTimer); });
watch(uploadWiki, async (w) => { wm.value = w ? await wikiMedia(w).catch(() => null) : null; }, { immediate: true });

watch(code, (v) => {
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value);
  previewUrl.value = v.trim() ? URL.createObjectURL(new Blob([v], { type: 'image/svg+xml' })) : '';
  if (checkTimer) clearTimeout(checkTimer);
  checkTimer = setTimeout(runCheck, 700);
});
watch([lang, check], () => {
  const l = lang.value.trim();
  drafts.value = Object.fromEntries((check.value?.units || []).map((u) => [u.key, u.parts.map((_, k) => u.langs[l]?.[k] || '')]));
});

async function runCheck() {
  if (!code.value.trim()) { check.value = null; return; }
  try {
    check.value = await post<Check>('/api/media/svg/check', { svg: code.value });
  } catch (e) {
    error.value = errText(e);
  }
}

async function open() {
  if (!target.value || !openName.value.trim() || busy.value) return;
  busy.value = 'open';
  error.value = '';
  result.value = null;
  try {
    const r = await post<{ file: SvgFile; svg: string | null }>('/api/media/svg/file', { wiki: target.value, name: openName.value });
    if (!r.file.exists || r.svg === null) { error.value = t('The file was not found on this wiki.'); return; }
    file.value = r.file;
    fileWiki.value = r.file.shared && target.value !== COMMONS ? COMMONS : target.value;
    code.value = r.svg;
    loaded.value = r.svg;
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = '';
  }
}

function startNew() {
  file.value = null;
  code.value = BLANK;
  loaded.value = '';
  result.value = null;
}

async function machine() {
  const units = check.value?.units || [];
  const l = lang.value.trim();
  if (!units.length || !l || busy.value) return;
  busy.value = 'mt';
  error.value = '';
  try {
    const flat = units.flatMap((u) => u.parts);
    const r = await post<{ texts: string[] }>('/api/media/svg/mt', { texts: flat, from: fromLang.value.trim() || 'en', to: l, engine: 'mint' });
    let k = 0;
    const next: Record<number, string[]> = {};
    for (const u of units) {
      next[u.key] = u.parts.map((_, j) => drafts.value[u.key]?.[j] || r.texts[k + j] || '');
      k += u.parts.length;
    }
    drafts.value = next;
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = '';
  }
}

async function apply() {
  if (!lang.value.trim() || busy.value) return;
  busy.value = 'apply';
  error.value = '';
  try {
    const r = await post<{ svg: string; changed: number }>('/api/media/svg/apply', { svg: code.value, lang: lang.value.trim(), translations: drafts.value });
    code.value = r.svg;
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = '';
  }
}

async function upload(ignoreWarnings = false) {
  if (!cfg.value || !uploadWiki.value || busy.value) return;
  busy.value = 'upload';
  error.value = '';
  const reupload = !!file.value;
  const name = reupload ? file.value!.name : safeTitle(newName.value.trim().replace(/(\.svg)?$/i, '.svg'));
  try {
    const r = await sendUpload(cfg.value, {
      wiki: uploadWiki.value, filename: name, bytes: result.value?.filekey ? null : new TextEncoder().encode(code.value), mime: 'image/svg+xml', filekey: result.value?.filekey, ignoreWarnings,
      mode: reupload ? 'reupload' : 'new',
      fields: reupload ? { comment: comment.value } : { ...detailFields(d, wm.value, licenseMap.value, infoTemplate.value), comment: comment.value },
    }, () => undefined);
    if (r.result === 'warning') { result.value = { kind: 'warn', text: t('Needs a look'), warnings: r.warnings, filekey: r.filekey }; return; }
    loaded.value = code.value;
    result.value = { kind: 'ok', text: t('Uploaded'), url: r.descriptionUrl || fileUrl(wikiByName(uploadWiki.value)?.url, wm.value?.fileNs || 'File', r.filename) };
    const captions = reupload ? {} : captionOf(d, wm.value);
    if (Object.keys(captions).length) await post('/api/media/sdc', { wiki: uploadWiki.value, filename: r.filename, captions }).catch(() => undefined);
  } catch (e) {
    result.value = { kind: 'bad', text: errText(e) };
  } finally {
    busy.value = '';
  }
}

function download() {
  const a = document.createElement('a');
  a.href = previewUrl.value;
  a.download = file.value?.name || safeTitle(newName.value || 'drawing.svg').replace(/(\.svg)?$/i, '.svg');
  a.click();
}
</script>

<template>
  <div class="row g-3">
    <div class="col-xl-6 wi-col">
      <div class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-folder-open me-2"></i>{{ t('Open an SVG') }}</h3></div>
        <div class="card-body">
          <form class="wi-row" @submit.prevent="open">
            <input v-model="openName" class="form-control" :aria-label="t('File name')" placeholder="File:….svg" autocomplete="off" />
            <button type="submit" class="btn btn-primary" :disabled="!target || !openName.trim() || !!busy"><i class="ti ti-download me-1"></i>{{ busy === 'open' ? t('Opening…') : t('Open') }}</button>
            <button type="button" class="btn btn-outline-secondary" @click="startNew"><i class="ti ti-plus me-1"></i>{{ t('New') }}</button>
          </form>
          <p v-if="file" class="wi-hint mt-2"><i class="ti ti-file-vector me-1"></i><a :href="file.descriptionUrl || '#'" target="_blank" rel="noopener">{{ file.title }}</a> · {{ wikiByName(fileWiki)?.name || fileWiki }}</p>
        </div>
      </div>
      <div class="card">
        <div class="card-header">
          <h3 class="card-title wi-grow"><i class="ti ti-code me-2"></i>{{ t('Code') }}</h3>
          <MdStatus v-if="changed && code" kind="info" :text="t('Changed')" />
        </div>
        <div class="card-body">
          <textarea v-model="code" class="form-control wi-mono md-code" rows="16" spellcheck="false" :aria-label="t('Code')" :placeholder="t('Paste SVG code here')"></textarea>
        </div>
      </div>
      <div v-if="check" class="card">
        <div class="card-header">
          <h3 class="card-title wi-grow"><i class="ti ti-checklist me-2"></i>{{ t('Check') }}</h3>
          <MdStatus :kind="errors ? 'bad' : check.issues.length ? 'warn' : 'ok'" :text="errors ? t('{n} errors', { n: errors }) : check.issues.length ? t('{n} notes', { n: check.issues.length }) : t('Ready for the wiki')" />
        </div>
        <ul v-if="check.issues.length" class="list-group list-group-flush md-issues">
          <li v-for="(i, k) in check.issues" :key="k" class="list-group-item">
            <MdStatus :kind="LEVEL[i.level].kind" :text="t(LEVEL[i.level].word)" />
            <span class="ms-2">{{ i.message }}</span>
            <span v-if="i.line" class="wi-hint ms-1">({{ t('line {n}', { n: i.line }) }})</span>
          </li>
        </ul>
      </div>
    </div>
    <div class="col-xl-6 wi-col">
      <div v-if="error" class="alert alert-danger wi-alert m-0"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>
      <div class="card">
        <div class="card-header">
          <h3 class="card-title wi-grow"><i class="ti ti-eye me-2"></i>{{ t('Preview') }}</h3>
          <button v-if="previewUrl" type="button" class="btn btn-ghost-secondary btn-sm" @click="download"><i class="ti ti-file-download me-1"></i>{{ t('Download') }}</button>
        </div>
        <div class="card-body md-preview">
          <img v-if="previewUrl" :src="previewUrl" :alt="t('Preview')" />
          <p v-else class="wi-hint">{{ t('Open a file or start a new one.') }}</p>
        </div>
      </div>
      <div v-if="check?.units.length" class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-language me-2"></i>{{ t('Translate') }}</h3></div>
        <div class="card-body">
          <div class="wi-two">
            <ZField :label="t('Language')" for-id="mds-lang" :help="t('The language code to add or change, such as bn.')"><input id="mds-lang" v-model="lang" class="form-control" autocomplete="off" /></ZField>
            <ZField :label="t('From')" for-id="mds-from" :help="t('The language of the original text, for machine translation.')"><input id="mds-from" v-model="fromLang" class="form-control" autocomplete="off" /></ZField>
          </div>
          <p v-if="check.languages.length" class="wi-row mb-3"><span class="wi-hint">{{ t('Already in:') }}</span><button v-for="l in check.languages" :key="l" type="button" class="badge bg-blue-lt border-0" @click="lang = l">{{ l }}</button></p>
          <div v-if="lang.trim()" class="md-units">
            <div v-for="u in check.units" :key="u.key" class="md-unit">
              <template v-for="(p, j) in u.parts" :key="j">
                <label class="wi-hint" :for="`mds-u${u.key}-${j}`">{{ p }}</label>
                <input v-if="drafts[u.key]" :id="`mds-u${u.key}-${j}`" v-model="drafts[u.key][j]" class="form-control form-control-sm" autocomplete="off" />
              </template>
            </div>
          </div>
          <div class="wi-actions">
            <button type="button" class="btn btn-outline-secondary" :disabled="!lang.trim() || !!busy" @click="machine"><i class="ti ti-robot me-1"></i>{{ busy === 'mt' ? t('Translating…') : t('Machine translation') }}</button>
            <button type="button" class="btn btn-primary" :disabled="!lang.trim() || !!busy" @click="apply"><i class="ti ti-check me-1"></i>{{ t('Apply to the code') }}</button>
          </div>
        </div>
      </div>
      <AccessNote v-if="code" :loading="access.loading" :blocked="access.access?.blocked" :missing-grant="access.access?.missingGrant" :no-right="!!access.access && !access.access.missingGrant && !access.access.can.upload" :error="access.error" />
      <div v-if="code" class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-upload me-2"></i>{{ file ? t('Upload a new version') : t('Upload as a new file') }}</h3></div>
        <div class="card-body">
          <ZField v-if="!file" :label="t('File name')" for-id="mds-name"><input id="mds-name" v-model="newName" class="form-control" placeholder="….svg" autocomplete="off" /></ZField>
          <DetailsForm v-if="!file" v-model:info-template="infoTemplate" :d="d" :wm="wm" :license-map="licenseMap" uid="mds" />
          <ZField :label="t('Summary')" for-id="mds-sum"><input id="mds-sum" v-model="comment" class="form-control" autocomplete="off" /></ZField>
          <p v-if="!file && targetWiki" class="wi-hint">{{ t('Goes to {wiki}.', { wiki: targetWiki.name }) }}</p>
          <div v-if="result" class="mt-2">
            <MdStatus :kind="result.kind" :text="result.text" />
            <a v-if="result.url" :href="result.url" target="_blank" rel="noopener" class="ms-2"><i class="ti ti-external-link me-1"></i>{{ t('Open file page') }}</a>
            <ul v-if="result.warnings?.length" class="md-warn"><li v-for="w in result.warnings" :key="w.code">{{ t(WARNING_TEXT[w.code] || w.code) }}</li></ul>
            <button v-if="result.warnings?.length" type="button" class="btn btn-sm btn-outline-warning mt-1" :disabled="!!busy" @click="upload(true)">{{ t('Upload anyway') }}</button>
          </div>
          <div class="wi-actions">
            <button type="button" class="btn btn-primary" :disabled="!boot.user || !!busy || !!errors || (!file && !newName.trim()) || (!!file && !changed) || !access.access?.can.upload" @click="upload()"><i class="ti ti-upload me-1"></i>{{ busy === 'upload' ? t('Uploading…') : t('Upload') }}</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.md-code { min-height: 16rem; resize: vertical; white-space: pre; overflow: auto; }
.md-preview { display: flex; align-items: center; justify-content: center; min-height: 12rem; background-image: repeating-conic-gradient(var(--z-hover) 0% 25%, transparent 0% 50%); background-size: 20px 20px; }
.md-preview img { max-width: 100%; max-height: 28rem; }
.md-issues { max-height: 18rem; overflow: auto; }
.md-units { display: flex; flex-direction: column; gap: .6rem; max-height: 24rem; overflow: auto; }
.md-unit { display: flex; flex-direction: column; gap: .2rem; padding-bottom: .5rem; border-bottom: 1px solid var(--z-border); }
.md-warn { margin: .35rem 0 0; padding-inline-start: 1.1rem; font-size: .875rem; }
</style>
