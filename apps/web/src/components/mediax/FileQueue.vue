<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { boot, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { target, targetWiki } from '@/lib/wikis';
import ZEmpty from '@/components/z/ZEmpty.vue';
import ZField from '@/components/z/ZField.vue';
import AccessNote from '@/components/media/AccessNote.vue';
import DetailsForm from '@/components/media/DetailsForm.vue';
import MdStatus, { type StatusKind } from '@/components/media/MdStatus.vue';
import {
  WARNING_TEXT, captionOf, detailFields, fileUrl, mediaConfig, newDetails, prettyBytes, safeTitle, sendUpload, sha1Hex, sleep, stripJpegGps,
  useInfoTemplate, useLicenseMap, useTargetAccess, wikiMedia, type MediaConfig, type UploadWarning, type WikiMedia,
} from '@/components/media/shared';

export interface QueueFile { file: File; thumb?: string; date?: string; origin?: string }

const props = withDefaults(defineProps<{ emptyIcon?: string; emptyText?: string; description?: string; source?: string }>(), { emptyIcon: 'photo-up', emptyText: '', description: '', source: '' });

type State = 'checking' | 'ready' | 'dupe' | 'commons' | 'exists' | 'invalid' | 'uploading' | 'done' | 'warning' | 'failed';
interface Item {
  id: number; bytes: Uint8Array; name: string; sha1: string; size: number; mime: string; gps: boolean; thumb: string | null;
  state: State; include: boolean; dupes: string[]; commonsDupes: string[]; message: string; progress: number; filekey: string | null; warnings: UploadWarning[]; url: string | null;
}

const cfg = ref<MediaConfig | null>(null);
const wm = ref<WikiMedia | null>(null);
const items = ref<Item[]>([]);
const d = reactive(newDetails());
const licenseMap = useLicenseMap(target);
const infoTemplate = useInfoTemplate(target);
const stripGps = ref(true);
const delay = ref(readStore<number>('wi-mediax-delay', 5));
watch(delay, (v) => writeStore('wi-mediax-delay', v));
const error = ref('');
const busy = reactive({ checking: false, uploading: false, paused: false, stop: false });
const { state: access, load: reloadAccess } = useTargetAccess(target, () => !!boot.user);
let nextId = 1;

onMounted(async () => { cfg.value = await mediaConfig().catch(() => null); });
watch(() => props.description, (v) => { if (v && !d.description) d.description = v; }, { immediate: true });
watch(() => props.source, (v) => { if (v) { d.own = false; d.source = v; } }, { immediate: true });
watch(target, async (w) => {
  wm.value = null;
  if (!w) return;
  wm.value = await wikiMedia(w).catch((e) => { error.value = errText(e); return null; });
  if (items.value.length) await check();
}, { immediate: true });
onBeforeUnmount(() => { busy.stop = true; for (const i of items.value) if (i.thumb?.startsWith('blob:')) URL.revokeObjectURL(i.thumb); });

const canUpload = computed(() => !!access.value.access?.can.upload && !access.value.access.blocked);
const todo = computed(() => items.value.filter((i) => i.include && (i.state === 'ready' || i.state === 'commons' || i.state === 'failed')));
const descMissing = computed(() => !!wm.value?.commons && !d.description.trim());

const LOOK: Record<State, StatusKind> = { checking: 'busy', ready: 'ok', dupe: 'bad', commons: 'warn', exists: 'warn', invalid: 'bad', uploading: 'busy', done: 'ok', warning: 'warn', failed: 'bad' };
const WORD: Record<State, string> = { checking: 'Checking', ready: 'Ready', dupe: 'Already on this wiki', commons: 'Already on Commons', exists: 'Name taken', invalid: 'Not allowed', uploading: 'Uploading', done: 'Uploaded', warning: 'Needs a look', failed: 'Failed' };

async function add(list: QueueFile[]): Promise<void> {
  error.value = '';
  const max = cfg.value?.maxBytes || 4 * 1024 ** 3;
  for (const q of list) {
    if (q.file.size > max) { error.value = t('{name} is too large.', { name: q.file.name }); continue; }
    let bytes: Uint8Array = new Uint8Array(await q.file.arrayBuffer());
    let gps = false;
    if (stripGps.value) { const r = stripJpegGps(bytes); bytes = r.data; gps = r.removed; }
    const thumb = q.thumb || (q.file.type.startsWith('image/') ? URL.createObjectURL(q.file) : null);
    items.value.push(reactive<Item>({
      id: nextId++, bytes, name: safeTitle(q.file.name), sha1: await sha1Hex(bytes), size: bytes.length, mime: q.file.type, gps, thumb,
      state: 'checking', include: true, dupes: [], commonsDupes: [], message: '', progress: 0, filekey: null, warnings: [], url: null,
    }) as Item);
    if (q.date && !d.date) d.date = q.date;
  }
  await check();
}

async function check() {
  const list = items.value.filter((i) => !['uploading', 'done'].includes(i.state));
  if (!target.value || !list.length) return;
  busy.checking = true;
  for (const i of list) i.state = 'checking';
  try {
    const r = await post<{ files: { sha1: string; name: string; error: string; exists: boolean; dupes: string[]; commonsDupes: string[] }[] }>('/api/media/check', {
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
  if (i.thumb?.startsWith('blob:')) URL.revokeObjectURL(i.thumb);
  items.value = items.value.filter((x) => x !== i);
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
    if (r.result === 'warning') { i.state = 'warning'; i.filekey = r.filekey || null; i.warnings = r.warnings || []; return; }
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
  busy.paused = false;
  const list = todo.value.slice();
  for (let k = 0; k < list.length; k++) {
    while (busy.paused && !busy.stop) await sleep(300);
    if (busy.stop) break;
    await uploadOne(list[k]);
    if (k < list.length - 1 && !busy.stop) await sleep(Math.max(0, delay.value) * 1000);
  }
  busy.uploading = false;
}

const warnText = (w: UploadWarning) => `${t(WARNING_TEXT[w.code] || w.code)}${w.detail.length ? ` (${w.detail.slice(0, 3).join(', ')})` : ''}`;
const stateText = (i: Item) => (i.state === 'uploading' ? `${t(WORD[i.state])} ${i.progress}%` : t(WORD[i.state]));

defineExpose({ add, count: computed(() => items.value.length) });
</script>

<template>
  <div class="mx-queue">
    <AccessNote :loading="access.loading" :blocked="access.access?.blocked" :missing-grant="access.access?.missingGrant" :no-right="!!access.access && !access.access.missingGrant && !access.access.can.upload" :error="access.error" />
    <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
    <ZEmpty v-if="!items.length" :icon="emptyIcon" :title="t('No files yet')" :text="emptyText" />
    <template v-else>
      <div class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-file-description me-2"></i>{{ t('About the files') }}</h3></div>
        <div class="card-body">
          <DetailsForm v-model:info-template="infoTemplate" :d="d" :wm="wm" :license-map="licenseMap" uid="mxq" />
          <label class="form-check mt-2"><input v-model="stripGps" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Remove location (GPS) from photos') }}</span></label>
          <ZField :label="t('Wait between uploads (seconds)')"><input v-model.number="delay" class="form-control mx-num" type="number" min="0" max="120" /></ZField>
        </div>
      </div>
      <div class="card">
        <div class="card-header">
          <h3 class="card-title wi-grow"><i class="ti ti-list-check me-2"></i>{{ t('{n} files', { n: items.length }) }}</h3>
          <button type="button" class="btn btn-ghost-secondary btn-sm" :disabled="busy.checking || busy.uploading" @click="check"><i class="ti ti-refresh me-1"></i>{{ t('Check again') }}</button>
        </div>
        <ul class="list-group list-group-flush mx-files">
          <li v-for="i in items" :key="i.id" class="list-group-item">
            <div class="mx-file">
              <input v-model="i.include" class="form-check-input" type="checkbox" :aria-label="t('Upload this file')" :disabled="i.state === 'done' || i.state === 'uploading'" />
              <img v-if="i.thumb" :src="i.thumb" alt="" class="mx-thumb" loading="lazy" />
              <span v-else class="mx-thumb mx-thumb-ico"><i class="ti ti-file"></i></span>
              <div class="mx-main">
                <input v-model="i.name" class="form-control form-control-sm" :aria-label="t('File name')" :disabled="i.state === 'done' || i.state === 'uploading'" @change="check()" />
                <div class="wi-row mt-1">
                  <MdStatus :kind="LOOK[i.state]" :text="stateText(i)" />
                  <span class="wi-hint">{{ prettyBytes(i.size) }}</span>
                  <span v-if="i.gps" class="badge bg-green-lt"><i class="ti ti-map-pin-off me-1"></i>{{ t('Location removed') }}</span>
                </div>
                <div v-if="i.state === 'uploading'" class="progress progress-sm mt-1"><div class="progress-bar" :style="{ width: `${i.progress}%` }"></div></div>
                <p v-if="i.message" class="wi-hint wi-bad mt-1">{{ i.message }}</p>
                <p v-if="i.dupes.length" class="wi-hint mt-1">{{ t('Same file:') }} <a v-for="n in i.dupes" :key="n" :href="fileUrl(targetWiki?.url, wm?.fileNs || 'File', n)" target="_blank" rel="noopener" class="me-2">{{ n }}</a></p>
                <p v-if="i.commonsDupes.length" class="wi-hint mt-1">{{ t('On Commons:') }} <a v-for="n in i.commonsDupes" :key="n" :href="fileUrl('https://commons.wikimedia.org', 'File', n)" target="_blank" rel="noopener" class="me-2">{{ n }}</a></p>
                <ul v-if="i.state === 'warning'" class="mx-warn"><li v-for="w in i.warnings" :key="w.code">{{ warnText(w) }}</li></ul>
                <button v-if="i.state === 'warning'" type="button" class="btn btn-sm btn-outline-warning mt-1" @click="uploadOne(i, true)">{{ t('Upload anyway') }}</button>
                <a v-if="i.url" :href="i.url" target="_blank" rel="noopener" class="wi-hint"><i class="ti ti-external-link me-1"></i>{{ t('Open file page') }}</a>
              </div>
              <button type="button" class="btn btn-ghost-secondary btn-icon mx-x" :aria-label="t('Remove')" :disabled="i.state === 'uploading'" @click="remove(i)"><i class="ti ti-x"></i></button>
            </div>
          </li>
        </ul>
        <div class="card-footer wi-row">
          <span class="wi-grow wi-hint">
            <template v-if="!boot.user">{{ t('Log in to upload.') }}</template>
            <template v-else-if="descMissing">{{ t('Write a short description of the file.') }}</template>
            <template v-else>{{ t('{n} files will be uploaded.', { n: todo.length }) }}</template>
          </span>
          <template v-if="busy.uploading">
            <button v-if="!busy.paused" type="button" class="btn" @click="busy.paused = true"><i class="ti ti-player-pause me-1"></i>{{ t('Pause') }}</button>
            <button v-else type="button" class="btn" @click="busy.paused = false"><i class="ti ti-player-play me-1"></i>{{ t('Resume') }}</button>
            <button type="button" class="btn btn-outline-danger" @click="busy.stop = true"><i class="ti ti-player-stop me-1"></i>{{ t('Stop') }}</button>
          </template>
          <button type="button" class="btn btn-primary" :disabled="!todo.length || !canUpload || busy.uploading || busy.checking || descMissing" @click="uploadAll"><i class="ti ti-upload me-1"></i>{{ t('Upload {n} files', { n: todo.length }) }}</button>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.mx-queue { display: flex; flex-direction: column; gap: 1rem; }
.mx-files { max-height: 70vh; overflow: auto; }
.mx-file { display: flex; align-items: flex-start; gap: .75rem; }
.mx-file > .form-check-input { margin-top: .9rem; flex: none; }
.mx-main { flex: 1; min-width: 0; }
.mx-thumb { width: 56px; height: 56px; object-fit: cover; border-radius: .4rem; flex: none; background: var(--z-hover); }
.mx-thumb-ico { display: flex; align-items: center; justify-content: center; font-size: 1.5rem; color: var(--z-fg-muted); }
.mx-x { flex: none; min-width: 40px; min-height: 40px; }
.mx-warn { margin: .35rem 0 0; padding-inline-start: 1.1rem; font-size: .875rem; }
.mx-num { max-width: 8rem; }
</style>
