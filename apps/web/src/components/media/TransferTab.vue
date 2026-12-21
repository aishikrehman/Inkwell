<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { boot, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { source, target, wikiByName } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import ZEmpty from '@/components/z/ZEmpty.vue';
import ZField from '@/components/z/ZField.vue';
import AccessNote from './AccessNote.vue';
import MdStatus, { type StatusKind } from './MdStatus.vue';
import { WARNING_TEXT, fileUrl, useInfoTemplate, useSourceLicenseMap, useTargetAccess, type UploadWarning } from './shared';

interface Version { timestamp: string; user: string; comment: string; size: number }
interface Row {
  title: string; name: string; exists: boolean; local: boolean; thumb: string | null; descriptionUrl: string | null; versions: Version[];
  license: { ok: boolean; template: string | null; reason: string; detected: string };
  onTarget: { exists: boolean; url: string | null; dupes: string[] };
}
interface Prep { filename: string; text: string; translated: { lang: string; text: string } | null }
interface Done { filename: string; url: string | null; uploaded: number; total: number; warnings: UploadWarning[] }
interface NcPlan { template: string | null; title: string; revid: number; text: string; already: boolean; diff: string }

const COMMONS = 'commonswiki';
const up = ref(true);
const local = computed(() => (target.value && target.value !== COMMONS ? target.value : source.value !== COMMONS ? source.value : ''));
const from = computed(() => (up.value ? local.value : COMMONS));
const to = computed(() => (up.value ? COMMONS : local.value));
const name = (w: string) => wikiByName(w)?.name || w;

const mode = ref<'file' | 'category' | 'page'>('file');
const value = ref('');
const rows = ref<Row[]>([]);
const open = ref<Row | null>(null);
const prep = ref<Prep | null>(null);
const translate = ref(false);
const categories = ref('');
const done = ref<Done | null>(null);
const nc = ref<NcPlan | null>(null);
const ncSaved = ref(false);
const error = ref('');
const busy = ref('');
const srcMap = useSourceLicenseMap(from);
const infoTemplate = useInfoTemplate(to);
const { state: access } = useTargetAccess(to, () => !!boot.user);

watch([from, to], () => { rows.value = []; open.value = null; prep.value = null; done.value = null; });

async function find() {
  if (!from.value || !value.value.trim() || busy.value) return;
  busy.value = 'find';
  error.value = '';
  rows.value = [];
  open.value = null;
  try {
    const l = await post<{ titles: string[] }>('/api/media/transfer/list', { wiki: from.value, mode: mode.value, value: value.value.trim() });
    if (!l.titles.length) { error.value = t('No files found.'); return; }
    const r = await post<{ files: Row[] }>('/api/media/transfer/info', { source: from.value, target: to.value, titles: l.titles.slice(0, 50), licenseMap: srcMap.value });
    rows.value = r.files;
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = '';
  }
}

function verdict(r: Row): { kind: StatusKind; text: string } {
  if (!r.exists || !r.local) return { kind: 'bad', text: t('Not stored here') };
  if (r.onTarget.dupes.length) return { kind: 'bad', text: t('Already there') };
  if (!r.license.ok) return r.license.reason === 'nonfree' ? { kind: 'bad', text: t('Not free') } : { kind: 'warn', text: t('License unclear') };
  if (r.onTarget.exists) return { kind: 'warn', text: t('Name taken') };
  return { kind: 'ok', text: t('Can be moved') };
}

async function review(r: Row) {
  open.value = r;
  prep.value = null;
  done.value = null;
  nc.value = null;
  ncSaved.value = false;
  busy.value = 'prep';
  error.value = '';
  try {
    prep.value = await post<Prep>('/api/media/transfer/prepare', {
      source: from.value, target: to.value, title: r.title, translate: translate.value, licenseMap: srcMap.value, infoTemplate: infoTemplate.value,
      categories: categories.value.split('\n').map((c) => c.trim()).filter(Boolean),
    });
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = '';
  }
}

async function run(ignoreWarnings = false) {
  if (!open.value || !prep.value || busy.value) return;
  busy.value = 'run';
  error.value = '';
  try {
    done.value = await post<Done>('/api/media/transfer/run', {
      source: from.value, target: to.value, title: open.value.title, filename: prep.value.filename, text: prep.value.text, licenseMap: srcMap.value, ignoreWarnings,
    });
    if (done.value.uploaded && up.value) await planNc();
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = '';
  }
}

async function planNc() {
  if (!open.value || !done.value) return;
  try {
    nc.value = await post<NcPlan>('/api/media/nowcommons/plan', { wiki: from.value, title: open.value.title, commonsName: done.value.filename });
  } catch {
    nc.value = null;
  }
}

async function saveNc() {
  if (!nc.value || !done.value || busy.value) return;
  busy.value = 'nc';
  try {
    await post('/api/media/nowcommons/save', { wiki: from.value, title: nc.value.title, text: nc.value.text, commonsName: done.value.filename, baseRevid: nc.value.revid });
    ncSaved.value = true;
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = '';
  }
}

const warnText = (w: UploadWarning) => t(WARNING_TEXT[w.code] || w.code);
</script>

<template>
  <div class="row g-3">
    <div class="col-xl-5 wi-col">
      <div class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-arrows-exchange me-2"></i>{{ t('Direction') }}</h3></div>
        <div class="card-body">
          <div class="md-dir">
            <span class="md-dir-wiki"><i class="ti ti-world me-1"></i>{{ from ? name(from) : t('Choose a wiki first.') }}</span>
            <i class="ti ti-arrow-right md-dir-arrow" aria-hidden="true"></i>
            <span class="md-dir-wiki"><i class="ti ti-world me-1"></i>{{ to ? name(to) : t('Choose a wiki first.') }}</span>
            <button type="button" class="btn btn-ghost-primary btn-icon" :aria-label="t('Swap')" :title="t('Swap')" @click="up = !up"><i class="ti ti-arrows-left-right"></i></button>
          </div>
        </div>
      </div>
      <div class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-search me-2"></i>{{ t('Find files') }}</h3></div>
        <div class="card-body">
          <form @submit.prevent="find">
            <div class="btn-group w-100 mb-3" role="group">
              <button v-for="m in (['file', 'category', 'page'] as const)" :key="m" type="button" class="btn" :class="mode === m ? 'btn-primary' : 'btn-outline-secondary'" :aria-pressed="mode === m" @click="mode = m">{{ t(m === 'file' ? 'File' : m === 'category' ? 'Category' : 'Files on a page') }}</button>
            </div>
            <input v-model="value" class="form-control" :aria-label="t('Name')" :placeholder="mode === 'file' ? 'File:…' : mode === 'category' ? t('Category') : t('Page')" autocomplete="off" />
            <label class="form-check mt-3"><input v-model="translate" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Translate the description') }}</span></label>
            <ZField :label="t('Add categories')" for-id="mdt-cats" :help="t('One per line, without the prefix.')">
              <textarea id="mdt-cats" v-model="categories" class="form-control" rows="2"></textarea>
            </ZField>
            <div class="wi-actions"><button type="submit" class="btn btn-primary" :disabled="!from || !to || !value.trim() || !!busy"><i class="ti ti-search me-1"></i>{{ busy === 'find' ? t('Searching…') : t('Find') }}</button></div>
          </form>
        </div>
      </div>
    </div>
    <div class="col-xl-7 wi-col">
      <AccessNote :loading="access.loading" :blocked="access.access?.blocked" :missing-grant="access.access?.missingGrant" :no-right="!!access.access && !access.access.missingGrant && !access.access.can.upload" :error="access.error" />
      <div v-if="error" class="alert alert-danger wi-alert m-0"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>
      <ZEmpty v-if="!rows.length" icon="arrows-exchange" :title="t('Move files between a wiki and Commons')" :text="t('Find files, check their license, then move them with their history.')" />
      <div v-else class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-photo me-2"></i>{{ t('{n} files', { n: rows.length }) }}</h3></div>
        <ul class="list-group list-group-flush md-rows">
          <li v-for="r in rows" :key="r.title" class="list-group-item" :class="{ 'is-open': open === r }">
            <div class="md-row">
              <img v-if="r.thumb" :src="r.thumb" alt="" class="md-thumb" loading="lazy" />
              <div class="wi-grow">
                <a :href="r.descriptionUrl || '#'" target="_blank" rel="noopener" class="md-name">{{ r.name }}</a>
                <div class="wi-row mt-1">
                  <MdStatus v-bind="verdict(r)" />
                  <span class="badge bg-secondary-lt"><i class="ti ti-history me-1"></i>{{ t('{n} versions', { n: r.versions.length }) }}</span>
                  <span v-if="r.license.template" class="badge bg-blue-lt">{{ r.license.template }}</span>
                </div>
              </div>
              <button type="button" class="btn btn-outline-primary" :disabled="!!busy || !r.exists || !r.local || !!r.onTarget.dupes.length || !r.license.ok" @click="review(r)">{{ t('Review') }}</button>
            </div>
            <div v-if="open === r" class="md-review">
              <p v-if="busy === 'prep'" class="wi-hint"><MdStatus kind="busy" :text="t('Preparing…')" /></p>
              <template v-if="prep && !done">
                <ZField :label="t('New file name')" for-id="mdt-name"><input id="mdt-name" v-model="prep.filename" class="form-control" autocomplete="off" /></ZField>
                <ZField :label="t('Page text')" for-id="mdt-text"><textarea id="mdt-text" v-model="prep.text" class="form-control wi-mono" rows="10"></textarea></ZField>
                <p v-if="prep.translated" class="wi-hint"><i class="ti ti-language me-1"></i>{{ t('The description was translated by machine; check it.') }}</p>
                <div class="wi-actions">
                  <button type="button" class="btn btn-primary" :disabled="!boot.user || !!busy || !access.access?.can.upload" @click="run()"><i class="ti ti-transfer me-1"></i>{{ busy === 'run' ? t('Moving…') : t('Move {n} versions', { n: r.versions.length }) }}</button>
                </div>
              </template>
              <template v-if="done">
                <p class="wi-row">
                  <MdStatus :kind="done.warnings.length ? 'warn' : 'ok'" :text="t('{n} of {total} versions moved', { n: done.uploaded, total: done.total })" />
                  <a v-if="done.url || to" :href="done.url || fileUrl(wikiByName(to)?.url, 'File', done.filename)" target="_blank" rel="noopener"><i class="ti ti-external-link me-1"></i>{{ done.filename }}</a>
                </p>
                <ul v-if="done.warnings.length" class="md-warn"><li v-for="w in done.warnings" :key="w.code">{{ warnText(w) }}</li></ul>
                <button v-if="done.warnings.length && !done.uploaded" type="button" class="btn btn-outline-warning" :disabled="!!busy" @click="run(true)">{{ t('Move anyway') }}</button>
                <div v-if="nc && nc.template && !nc.already" class="mt-3">
                  <p class="fw-bold mb-2"><i class="ti ti-tag me-1"></i>{{ t('Mark the local file as now on Commons') }}</p>
                  <DiffTable :html="nc.diff" />
                  <div class="wi-actions">
                    <MdStatus v-if="ncSaved" kind="ok" :text="t('Saved')" />
                    <button v-else type="button" class="btn btn-primary" :disabled="!!busy" @click="saveNc"><i class="ti ti-device-floppy me-1"></i>{{ t('Save') }}</button>
                  </div>
                </div>
              </template>
            </div>
          </li>
        </ul>
      </div>
    </div>
  </div>
</template>

<style scoped>
.md-dir { display: flex; align-items: center; gap: .6rem; flex-wrap: wrap; }
.md-dir-wiki { padding: .45rem .75rem; border-radius: .5rem; background: var(--z-hover); font-weight: 600; overflow-wrap: anywhere; }
.md-dir-arrow { color: var(--z-brand); font-size: 1.25rem; }
.md-rows { max-height: 75vh; overflow: auto; }
.md-row { display: flex; align-items: center; gap: .75rem; flex-wrap: wrap; }
.md-name { font-weight: 600; overflow-wrap: anywhere; }
.md-thumb { width: 56px; height: 56px; object-fit: cover; border-radius: .4rem; flex: none; background: var(--z-hover); }
.md-review { margin-top: .75rem; padding-top: .75rem; border-top: 1px solid var(--z-border); }
.md-warn { margin: .35rem 0; padding-inline-start: 1.1rem; font-size: .875rem; }
.is-open { background: color-mix(in srgb, var(--z-brand) 4%, transparent); }
</style>
