<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { boot } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import LoginCard from '@/components/LoginCard.vue';
import FileQueue from '@/components/mediax/FileQueue.vue';
import { googlePhotosToken, mediaxConfig, photosApi, photosBlob, seconds, type MediaxConfig, type PickedItem, type PickerSession } from '@/components/mediax/google';

interface Row { item: PickedItem; thumb: string; include: boolean; state: 'wait' | 'adding' | 'added' | 'failed'; message: string }

const cfg = ref<MediaxConfig | null>(null);
const token = ref('');
const session = ref<PickerSession | null>(null);
const phase = ref<'idle' | 'picking' | 'listing' | 'ready'>('idle');
const error = ref('');
const rows = ref<Row[]>([]);
const adding = ref(false);
const queue = ref<InstanceType<typeof FileQueue> | null>(null);
const urls: string[] = [];
let pollTimer: number | undefined;
let pollUntil = 0;

onMounted(async () => { cfg.value = await mediaxConfig().catch(() => ({ flickr: false, google: null })); });

const chosen = computed(() => rows.value.filter((r) => r.include && r.state !== 'added'));
const nameOf = (i: PickedItem) => i.mediaFile?.filename || `Google Photos ${i.id.slice(0, 8)}.${(i.mediaFile?.mimeType || 'image/jpeg').split('/')[1]}`;

async function signIn(): Promise<boolean> {
  if (!cfg.value?.google) return false;
  try {
    token.value = await googlePhotosToken(cfg.value.google.clientId);
    return true;
  } catch (e) {
    error.value = errText(e);
    return false;
  }
}

async function pick() {
  error.value = '';
  const win = window.open('', 'wi-gphotos-picker', 'width=1000,height=760');
  if (!token.value && !(await signIn())) { win?.close(); return; }
  try {
    await endSession();
    const s = await photosApi<PickerSession>(token.value, '/sessions', { method: 'POST', body: '{}' });
    session.value = s;
    phase.value = 'picking';
    const uri = s.pickerUri.replace(/\/?$/, '/autoclose');
    if (win) win.location.href = uri;
    else error.value = t('The browser blocked the pop-up. Use the link below.');
    pollUntil = Date.now() + seconds(s.pollingConfig?.timeoutIn, 1800) * 1000;
    schedule(seconds(s.pollingConfig?.pollInterval));
  } catch (e) {
    win?.close();
    error.value = errText(e);
    phase.value = 'idle';
    token.value = '';
  }
}

function schedule(s: number) {
  window.clearTimeout(pollTimer);
  pollTimer = window.setTimeout(() => { void poll(); }, Math.max(1, s) * 1000);
}

async function poll() {
  if (!session.value || phase.value !== 'picking') return;
  try {
    const s = await photosApi<PickerSession>(token.value, `/sessions/${encodeURIComponent(session.value.id)}`);
    if (s.mediaItemsSet) { await listItems(); return; }
    if (Date.now() > pollUntil) { error.value = t('The picker timed out. Start again.'); phase.value = 'idle'; return; }
    schedule(seconds(s.pollingConfig?.pollInterval));
  } catch (e) {
    error.value = errText(e);
    phase.value = 'idle';
  }
}

async function listItems() {
  if (!session.value) return;
  phase.value = 'listing';
  const out: PickedItem[] = [];
  let pageToken = '';
  try {
    do {
      const p = new URLSearchParams({ sessionId: session.value.id, pageSize: '100' });
      if (pageToken) p.set('pageToken', pageToken);
      const r = await photosApi<{ mediaItems?: PickedItem[]; nextPageToken?: string }>(token.value, `/mediaItems?${p}`);
      out.push(...(r.mediaItems || []));
      pageToken = r.nextPageToken || '';
    } while (pageToken && out.length < 1000);
    rows.value = out.filter((i) => i.mediaFile?.baseUrl).map((item) => reactive<Row>({ item, thumb: '', include: true, state: 'wait', message: '' }) as Row);
    phase.value = 'ready';
    void thumbs();
  } catch (e) {
    error.value = errText(e);
    phase.value = 'idle';
  }
}

async function thumbs() {
  for (const r of rows.value) {
    if (!token.value) return;
    try {
      r.thumb = URL.createObjectURL(await photosBlob(`${r.item.mediaFile!.baseUrl}=w200-h200-c`, token.value));
      urls.push(r.thumb);
    } catch {
      r.thumb = '';
    }
  }
}

async function addChosen() {
  if (!token.value || adding.value) return;
  adding.value = true;
  for (const r of chosen.value.slice()) {
    const i = r.item;
    r.state = 'adding';
    try {
      const video = i.type === 'VIDEO' || /^video\//.test(i.mediaFile?.mimeType || '');
      const blob = await photosBlob(`${i.mediaFile!.baseUrl}=${video ? 'dv' : 'd'}`, token.value);
      const file = new File([blob], nameOf(i), { type: i.mediaFile?.mimeType || blob.type });
      await queue.value?.add([{ file, thumb: r.thumb || undefined, date: (i.createTime || '').slice(0, 10) }]);
      r.state = 'added';
      r.include = false;
    } catch (e) {
      r.state = 'failed';
      r.message = errText(e);
    }
  }
  adding.value = false;
}

async function endSession() {
  const s = session.value;
  session.value = null;
  if (s && token.value) await photosApi(token.value, `/sessions/${encodeURIComponent(s.id)}`, { method: 'DELETE' }).catch(() => undefined);
}

function reset() {
  window.clearTimeout(pollTimer);
  void endSession();
  phase.value = 'idle';
  rows.value = [];
}

onBeforeUnmount(() => {
  window.clearTimeout(pollTimer);
  void endSession();
  urls.forEach((u) => URL.revokeObjectURL(u));
});
</script>

<template>
  <div class="wi-tool wi-gphotos" data-wm="red">
    <LoginCard v-if="!boot.user" :what="t('Log in to upload.')" />
    <div class="row g-3">
      <div class="col-12 col-xl-5 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-brand-google-photos me-2"></i>{{ t('Choose photos') }}</h3></div>
          <div class="card-body">
            <p v-if="cfg && !cfg.google" class="wi-msg is-notice m-0"><i class="ti ti-info-circle"></i><span>{{ t('Google Photos is not set up on this site.') }}</span></p>
            <template v-else>
              <div class="wi-row">
                <button type="button" class="btn btn-primary" :disabled="!cfg || phase === 'picking' || phase === 'listing'" @click="pick">
                  <i class="ti ti-photo-search me-1"></i>{{ phase === 'picking' ? t('Waiting for your choice…') : t('Open Google Photos') }}
                </button>
                <button v-if="phase !== 'idle'" type="button" class="btn btn-ghost-secondary" @click="reset"><i class="ti ti-x me-1"></i>{{ t('Start again') }}</button>
              </div>
              <p v-if="phase === 'picking' && session" class="wi-hint mt-2"><a :href="session.pickerUri" target="_blank" rel="noopener"><i class="ti ti-external-link me-1"></i>{{ t('Open the picker in a new tab') }}</a></p>
              <p class="wi-hint mt-2"><i class="ti ti-shield-lock me-1"></i>{{ t('Photos go from Google to your browser, then to the wiki. Nothing is kept on this site.') }}</p>
            </template>
            <p v-if="error" class="wi-msg is-error mt-2"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
          </div>
        </div>
        <div v-if="rows.length" class="card">
          <div class="card-header">
            <h3 class="card-title wi-grow"><i class="ti ti-photo me-2"></i>{{ t('{n} chosen', { n: rows.length }) }}</h3>
          </div>
          <div class="card-body">
            <div class="gp-grid">
              <label v-for="r in rows" :key="r.item.id" class="gp-cell" :class="{ 'is-off': !r.include }">
                <img v-if="r.thumb" :src="r.thumb" alt="" loading="lazy" />
                <span v-else class="gp-ph"><i class="ti ti-photo"></i></span>
                <input v-model="r.include" class="form-check-input gp-check" type="checkbox" :disabled="r.state === 'added' || r.state === 'adding'" :aria-label="nameOf(r.item)" />
                <span v-if="r.state === 'added'" class="badge bg-green-lt gp-badge"><i class="ti ti-check me-1"></i>{{ t('Added') }}</span>
                <span v-else-if="r.state === 'failed'" class="badge bg-red-lt gp-badge" :title="r.message"><i class="ti ti-x me-1"></i>{{ t('Failed') }}</span>
              </label>
            </div>
          </div>
          <div class="card-footer wi-row">
            <span class="wi-grow wi-hint">{{ t('{n} files will be added.', { n: chosen.length }) }}</span>
            <button type="button" class="btn btn-primary" :disabled="!chosen.length || adding" @click="addChosen"><i class="ti ti-arrow-right me-1"></i>{{ adding ? t('Adding…') : t('Add to upload list') }}</button>
          </div>
        </div>
      </div>
      <div class="col-12 col-xl-7 wi-col">
        <FileQueue ref="queue" empty-icon="brand-google-photos" :empty-text="t('Choose photos in Google Photos, then add them here.')" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.gp-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); gap: .5rem; max-height: 50vh; overflow: auto; }
.gp-cell { position: relative; aspect-ratio: 1; border-radius: .5rem; overflow: hidden; background: var(--z-hover); cursor: pointer; }
.gp-cell img { width: 100%; height: 100%; object-fit: cover; }
.gp-cell.is-off img { opacity: .45; }
.gp-ph { display: flex; width: 100%; height: 100%; align-items: center; justify-content: center; font-size: 1.5rem; color: var(--z-fg-muted); }
.gp-check { position: absolute; top: .4rem; inset-inline-start: .4rem; width: 1.25rem; height: 1.25rem; margin: 0; }
.gp-badge { position: absolute; bottom: .3rem; inset-inline-start: .3rem; }
</style>
