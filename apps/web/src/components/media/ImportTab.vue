<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { boot, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { target, targetWiki } from '@/lib/wikis';
import ZEmpty from '@/components/z/ZEmpty.vue';
import AccessNote from './AccessNote.vue';
import DetailsForm from './DetailsForm.vue';
import MdStatus, { type StatusKind } from './MdStatus.vue';
import {
  WARNING_TEXT, captionOf, detailFields, downloadDrive, fileUrl, mediaConfig, newDetails, pickFromDrive, prettyBytes, safeTitle, sendUpload, sha1Hex, stripJpegGps,
  useInfoTemplate, useLicenseMap, useTargetAccess, wikiMedia, type MediaConfig, type UploadWarning, type WikiMedia,
} from './shared';

type State = 'reading' | 'checking' | 'ready' | 'dupe' | 'commons' | 'exists' | 'invalid' | 'uploading' | 'done' | 'warning' | 'failed';
interface Item {
  id: number; file: File; bytes: Uint8Array | null; name: string; sha1: string; size: number; mime: string; gps: boolean; thumb: string | null;
  state: State; include: boolean; dupes: string[]; commonsDupes: string[]; message: string; progress: number; filekey: string | null; warnings: UploadWarning[]; url: string | null;
}

const cfg = ref<MediaConfig | null>(null);
const wm = ref<WikiMedia | null>(null);
const items = ref<Item[]>([]);
const d = reactive(newDetails());
const licenseMap = useLicenseMap(target);
const infoTemplate = useInfoTemplate(target);
const stripGps = ref(true);
const error = ref('');
const busy = reactive({ drive: false, checking: false, uploading: false, stop: false });
const dragging = ref(false);
const preview = ref<string | null>(null);
const picker = ref<HTMLInputElement | null>(null);
const { state: access, load: reloadAccess } = useTargetAccess(target, () => !!boot.user);
let nextId = 1;

onMounted(async () => { cfg.value = await mediaConfig().catch(() => null); });
watch(target, async (w) => {
  wm.value = null;
  if (!w) return;
  wm.value = await wikiMedia(w).catch((e) => { error.value = errText(e); return null; });
  if (items.value.length) await check();
}, { immediate: true });

const canUpload = computed(() => !!access.value.access?.can.upload && !access.value.access.blocked);
const todo = computed(() => items.value.filter((i) => i.include && (i.state === 'ready' || i.state === 'commons' || i.state === 'failed')));
const descMissing = computed(() => !!wm.value?.commons && !d.description.trim());

const LOOK: Record<State, StatusKind> = { reading: 'busy', checking: 'busy', ready: 'ok', dupe: 'bad', commons: 'warn', exists: 'warn', invalid: 'bad', uploading: 'busy', done: 'ok', warning: 'warn', failed: 'bad' };
const WORD: Record<State, string> = { reading: 'Reading', checking: 'Checking', ready: 'Ready', dupe: 'Already on this wiki', commons: 'Already on Commons', exists: 'Name taken', invalid: 'Not allowed', uploading: 'Uploading', done: 'Uploaded', warning: 'Needs a look', failed: 'Failed' };

async function addFiles(list: File[]) {
  error.value = '';
  const max = cfg.value?.maxBytes || 4 * 1024 ** 3;
  for (const file of list) {
    if (file.size > max) { error.value = t('{name} is too large.', { name: file.name }); continue; }
    const item = reactive<Item>({
      id: nextId++, file, bytes: null, name: safeTitle(file.name), sha1: '', size: file.size, mime: file.type, gps: false, thumb: file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
      state: 'reading', include: true, dupes: [], commonsDupes: [], message: '', progress: 0, filekey: null, warnings: [], url: null,
    });
    items.value.push(item);
    let bytes: Uint8Array = new Uint8Array(await file.arrayBuffer());
    if (stripGps.value) {
      const r = stripJpegGps(bytes);
      bytes = r.data;
      item.gps = r.removed;
    }
    item.bytes = bytes;
    item.size = bytes.length;
    item.sha1 = await sha1Hex(bytes);
    item.state = 'checking';
  }
  await check();
}

function onPick(e: Event) {
  const input = e.target as HTMLInputElement;
  addFiles([...(input.files || [])]);
  input.value = '';
}

function onDrop(e: DragEvent) {
  dragging.value = false;
  addFiles([...(e.dataTransfer?.files || [])]);
}

async function fromDrive() {
  const drive = cfg.value?.drive;
  if (!drive || busy.drive) return;
  busy.drive = true;
  error.value = '';
  try {
    const { docs, token } = await pickFromDrive(drive);
    const files: File[] = [];
    for (const doc of docs) files.push(await downloadDrive(doc, token));
    if (files.length) await addFiles(files);
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.drive = false;
  }
}

async function check() {
  const list = items.value.filter((i) => i.sha1 && !['uploading', 'done'].includes(i.state));
  if (!target.value || !list.length) return;
  busy.checking = true;
  for (const i of list) i.state = 'checking';
  try {
    const r = await post<{ files: { sha1: string; name: string; error: string; exists: boolean; shared: boolean; dupes: string[]; commonsDupes: string[] }[] }>('/api/media/check', {
      wiki: target.value, files: list.map((i) => ({ sha1: i.sha1, name: i.name })),
    });
    r.files.forEach((f, k) => {
      const i = list[k];
      if (f.name) i.name = f.name;
      i.dupes = f.dupes;
      i.commonsDupes = f.commonsDupes;
      i.message = f.error === 'badfiletype' ? t('Files of this type cannot be uploaded here.') : f.error ? t(f.error) : '';
      i.state = f.error ? 'invalid' : f.dupes.length ? 'dupe' : f.exists ? 'exists' : f.commonsDupes.length ? 'commons' : 'ready';
      i.include = i.state === 'ready';
    });
  } catch (e) {
    error.value = errText(e);
    for (const i of list) i.state = 'failed';
  } finally {
    busy.checking = false;
  }
}

function remove(i: Item) {
  if (i.thumb) URL.revokeObjectURL(i.thumb);
  items.value = items.value.filter((x) => x !== i);
}

async function showText() {
  error.value = '';
  try {
    const r = await post<{ text: string }>('/api/media/text', { wiki: target.value, ...detailFields(d, wm.value, licenseMap.value, infoTemplate.value) });
    preview.value = r.text;
  } catch (e) {
    error.value = errText(e);
  }
}

async function uploadOne(i: Item, ignoreWarnings = false) {
  if (!cfg.value) return;
  i.state = 'uploading';
  i.progress = 0;
  i.message = '';
  try {
    const r = await sendUpload(cfg.value, {
      wiki: target.value, filename: i.name, bytes: i.filekey ? null : i.bytes, mime: i.mime, filekey: i.filekey, ignoreWarnings,
      fields: detailFields(d, wm.value, licenseMap.value, infoTemplate.value),
    }, (p) => { i.progress = Math.round(p * 100); }, () => busy.stop);
    if (r.result === 'warning') {
      i.state = 'warning';
      i.filekey = r.filekey || null;
      i.warnings = r.warnings || [];
      return;
    }
    i.state = 'done';
    i.name = r.filename;
    i.url = r.descriptionUrl || fileUrl(targetWiki.value?.url, wm.value?.fileNs || 'File', r.filename);
    const captions = captionOf(d, wm.value);
    if (Object.keys(captions).length) await post('/api/media/sdc', { wiki: target.value, filename: r.filename, captions }).catch(() => undefined);
  } catch (e) {
    i.state = 'failed';
    i.message = errText(e);
    if ((e as { code?: string }).code === 'nogrant') reloadAccess(true);
  }
}

async function uploadAll() {
  if (busy.uploading || descMissing.value) return;
  busy.uploading = true;
  busy.stop = false;
  for (const i of todo.value.slice()) {
    if (busy.stop) break;
    await uploadOne(i);
  }
  busy.uploading = false;
}

const warnText = (w: UploadWarning) => `${t(WARNING_TEXT[w.code] || w.code)}${w.detail.length ? ` (${w.detail.slice(0, 3).join(', ')})` : ''}`;
const stateText = (i: Item) => (i.state === 'uploading' ? `${t(WORD[i.state])} ${i.progress}%` : t(WORD[i.state]));
</script>

<template>
  <div class="row g-3">
    <div class="col-xl-5 wi-col">
      <AccessNote :loading="access.loading" :blocked="access.access?.blocked" :missing-grant="access.access?.missingGrant" :no-right="!!access.access && !access.access.missingGrant && !access.access.can.upload" :error="access.error" />
      <div class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-files me-2"></i>{{ t('Add files') }}</h3></div>
        <div class="card-body">
          <div class="md-drop" :class="{ 'is-over': dragging }" @dragover.prevent="dragging = true" @dragleave="dragging = false" @drop.prevent="onDrop">
            <i class="ti ti-cloud-upload" aria-hidden="true"></i>
            <span>{{ t('Drop files here') }}</span>
            <div class="wi-row justify-content-center">
              <button type="button" class="btn btn-outline-primary" @click="picker?.click()"><i class="ti ti-device-desktop me-1"></i>{{ t('From this computer') }}</button>
              <button v-if="cfg?.drive" type="button" class="btn btn-outline-primary" :disabled="busy.drive" @click="fromDrive"><i class="ti ti-brand-google-drive me-1"></i>{{ busy.drive ? t('Opening…') : t('From Google Drive') }}</button>
            </div>
            <input ref="picker" type="file" multiple class="wi-visually-hidden" :accept="wm?.extensions.length ? wm.extensions.map((x) => `.${x}`).join(',') : undefined" @change="onPick" />
          </div>
          <p v-if="cfg && !cfg.drive" class="wi-hint mt-2"><i class="ti ti-info-circle me-1"></i>{{ t('Google Drive is not set up on this site.') }}</p>
          <label class="form-check mt-3"><input v-model="stripGps" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Remove location (GPS) from photos') }}</span></label>
        </div>
      </div>
      <div class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-file-description me-2"></i>{{ t('About the files') }}</h3></div>
        <div class="card-body">
          <DetailsForm v-model:info-template="infoTemplate" :d="d" :wm="wm" :license-map="licenseMap" uid="mdi" />
          <div class="wi-actions"><button type="button" class="btn btn-ghost-secondary" :disabled="!target" @click="showText"><i class="ti ti-code me-1"></i>{{ t('Show page text') }}</button></div>
          <pre v-if="preview !== null" class="md-pre wi-mono">{{ preview }}</pre>
        </div>
      </div>
    </div>
    <div class="col-xl-7 wi-col">
      <div v-if="error" class="alert alert-danger wi-alert m-0"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>
      <ZEmpty v-if="!items.length" icon="photo-up" :title="t('No files yet')" :text="t('Add files from your computer or Google Drive.')" />
      <div v-else class="card">
        <div class="card-header">
          <h3 class="card-title wi-grow"><i class="ti ti-list-check me-2"></i>{{ t('{n} files', { n: items.length }) }}</h3>
          <button type="button" class="btn btn-ghost-secondary btn-sm" :disabled="busy.checking || busy.uploading" @click="check"><i class="ti ti-refresh me-1"></i>{{ t('Check again') }}</button>
        </div>
        <ul class="list-group list-group-flush md-files">
          <li v-for="i in items" :key="i.id" class="list-group-item">
            <div class="md-file">
              <input v-model="i.include" class="form-check-input" type="checkbox" :aria-label="t('Upload this file')" :disabled="i.state === 'done' || i.state === 'uploading'" />
              <img v-if="i.thumb" :src="i.thumb" alt="" class="md-thumb" loading="lazy" />
              <span v-else class="md-thumb md-thumb-ico"><i class="ti ti-file"></i></span>
              <div class="md-file-main">
                <input v-model="i.name" class="form-control form-control-sm" :aria-label="t('File name')" :disabled="i.state === 'done' || i.state === 'uploading'" @change="i.state = 'checking'; check()" />
                <div class="wi-row mt-1">
                  <MdStatus :kind="LOOK[i.state]" :text="stateText(i)" />
                  <span class="wi-hint">{{ prettyBytes(i.size) }}</span>
                  <span v-if="i.gps" class="badge bg-green-lt"><i class="ti ti-map-pin-off me-1"></i>{{ t('Location removed') }}</span>
                </div>
                <div v-if="i.state === 'uploading'" class="progress progress-sm mt-1"><div class="progress-bar" :style="{ width: `${i.progress}%` }"></div></div>
                <p v-if="i.message" class="wi-hint wi-bad mt-1">{{ i.message }}</p>
                <p v-if="i.dupes.length" class="wi-hint mt-1">{{ t('Same file:') }} <a v-for="n in i.dupes" :key="n" :href="fileUrl(targetWiki?.url, wm?.fileNs || 'File', n)" target="_blank" rel="noopener" class="me-2">{{ n }}</a></p>
                <p v-if="i.commonsDupes.length" class="wi-hint mt-1">{{ t('On Commons:') }} <a v-for="n in i.commonsDupes" :key="n" :href="fileUrl('https://commons.wikimedia.org', 'File', n)" target="_blank" rel="noopener" class="me-2">{{ n }}</a></p>
                <ul v-if="i.state === 'warning'" class="md-warn">
                  <li v-for="w in i.warnings" :key="w.code">{{ warnText(w) }}</li>
                </ul>
                <div v-if="i.state === 'warning'" class="wi-row mt-1">
                  <button type="button" class="btn btn-sm btn-outline-warning" @click="uploadOne(i, true)">{{ t('Upload anyway') }}</button>
                </div>
                <a v-if="i.url" :href="i.url" target="_blank" rel="noopener" class="wi-hint"><i class="ti ti-external-link me-1"></i>{{ t('Open file page') }}</a>
              </div>
              <button type="button" class="btn btn-ghost-secondary btn-icon md-x" :aria-label="t('Remove')" :disabled="i.state === 'uploading'" @click="remove(i)"><i class="ti ti-x"></i></button>
            </div>
          </li>
        </ul>
        <div class="card-footer wi-row">
          <span class="wi-grow wi-hint">
            <template v-if="!boot.user">{{ t('Log in to upload.') }}</template>
            <template v-else-if="descMissing">{{ t('Write a short description of the file.') }}</template>
            <template v-else>{{ t('{n} files will be uploaded.', { n: todo.length }) }}</template>
          </span>
          <button v-if="busy.uploading" type="button" class="btn btn-outline-danger" @click="busy.stop = true"><i class="ti ti-player-stop me-1"></i>{{ t('Stop') }}</button>
          <button type="button" class="btn btn-primary" :disabled="!todo.length || !canUpload || busy.uploading || busy.checking || descMissing" @click="uploadAll"><i class="ti ti-upload me-1"></i>{{ t('Upload {n} files', { n: todo.length }) }}</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.md-drop { display: flex; flex-direction: column; align-items: center; gap: .6rem; padding: 1.5rem 1rem; border: 2px dashed var(--z-border); border-radius: .75rem; text-align: center; color: var(--z-fg-muted); }
.md-drop > .ti { font-size: 2rem; color: var(--z-brand); }
.md-drop.is-over { border-color: var(--z-brand); background: color-mix(in srgb, var(--z-brand) 6%, transparent); }
.md-files { max-height: 70vh; overflow: auto; }
.md-file { display: flex; align-items: flex-start; gap: .75rem; }
.md-file > .form-check-input { margin-top: .9rem; flex: none; }
.md-file-main { flex: 1; min-width: 0; }
.md-thumb { width: 56px; height: 56px; object-fit: cover; border-radius: .4rem; flex: none; background: var(--z-hover); }
.md-thumb-ico { display: flex; align-items: center; justify-content: center; font-size: 1.5rem; color: var(--z-fg-muted); }
.md-x { flex: none; min-width: 40px; min-height: 40px; }
.md-warn { margin: .35rem 0 0; padding-inline-start: 1.1rem; font-size: .875rem; }
.md-pre { max-height: 16rem; overflow: auto; padding: .75rem; background: var(--z-hover); border-radius: .5rem; white-space: pre-wrap; margin: 0; }
</style>
