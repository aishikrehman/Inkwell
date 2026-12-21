<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { boot, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import LoginCard from '@/components/LoginCard.vue';
import ZEmpty from '@/components/z/ZEmpty.vue';
import ZField from '@/components/z/ZField.vue';
import AccessNote from '@/components/media/AccessNote.vue';
import MdStatus, { type StatusKind } from '@/components/media/MdStatus.vue';
import { WARNING_TEXT, fileUrl, sleep, useTargetAccess, type UploadWarning } from '@/components/media/shared';
import { mediaxConfig } from '@/components/mediax/google';

const COMMONS = 'commonswiki';
const COMMONS_URL = 'https://commons.wikimedia.org';

interface License { id: string; name: string; free: boolean; template: string; note?: string }
interface Photo {
  id: string; title: string; text: string; filename: string; taken: string; ownerId: string; ownerName: string; pageUrl: string; thumb: string; source: string;
  width: number | null; height: number | null; license: License;
}
interface ListAnswer { kind: string; title: string; photos: Photo[]; page: number; pages: number }
type State = 'checking' | 'ready' | 'nonfree' | 'nosource' | 'onCommons' | 'exists' | 'badname' | 'uploading' | 'done' | 'warning' | 'duplicate' | 'failed';
interface Row { p: Photo; include: boolean; name: string; desc: string; state: State; message: string; found: string[]; warnings: UploadWarning[]; url: string; preview: string | null; open: boolean }

interface Settings { lang: string; categories: string; review: boolean; delay: number; freeOnly: boolean }
const KEY = 'wi-flickr:settings';
const s = reactive<Settings>({ lang: 'en', categories: '', review: true, delay: 5, freeOnly: true, ...readStore<Partial<Settings>>(KEY, {}) });
watch(s, (v) => writeStore(KEY, v), { deep: true });

const route = useRoute();
const enabled = ref<boolean | null>(null);
const input = ref(typeof route.query.url === 'string' ? route.query.url : '');
const loading = ref(false);
const error = ref('');
const list = ref<ListAnswer | null>(null);
const rows = ref<Row[]>([]);
const run = reactive({ running: false, paused: false, stop: false, done: 0, total: 0 });
const commons = ref(COMMONS);
const { state: access, load: reloadAccess } = useTargetAccess(commons, () => !!boot.user);

onMounted(async () => {
  enabled.value = (await mediaxConfig().catch(() => null))?.flickr ?? false;
  if (enabled.value && input.value) void load();
});
onBeforeUnmount(() => { run.stop = true; });

const LOOK: Record<State, StatusKind> = {
  checking: 'busy', ready: 'ok', nonfree: 'bad', nosource: 'bad', onCommons: 'warn', exists: 'warn', badname: 'bad', uploading: 'busy', done: 'ok', warning: 'warn', duplicate: 'warn', failed: 'bad',
};
const WORD: Record<State, string> = {
  checking: 'Checking', ready: 'Ready', nonfree: 'Not a free license', nosource: 'No file to copy', onCommons: 'Already on Commons', exists: 'Name taken', badname: 'Bad name',
  uploading: 'Uploading', done: 'Uploaded', warning: 'Needs a look', duplicate: 'Same file on Commons', failed: 'Failed',
};

const cats = computed(() => s.categories.split('\n').map((c) => c.trim().replace(/^\[\[|\]\]$/g, '').replace(/^Category:/i, '').split('|')[0].trim()).filter(Boolean));
const todo = computed(() => rows.value.filter((r) => r.include && (r.state === 'ready' || r.state === 'failed')));
const freeCount = computed(() => rows.value.filter((r) => r.p.license.free).length);
const canUpload = computed(() => !!access.value.access?.can.upload && !access.value.access.blocked);

async function load(page = 1) {
  const v = input.value.trim();
  if (!v || loading.value) return;
  loading.value = true;
  error.value = '';
  try {
    const r = await post<ListAnswer>('/api/mediax/flickr/list', { input: v, page, freeOnly: s.freeOnly });
    list.value = r;
    rows.value = r.photos.map((p) => reactive<Row>({
      p, include: p.license.free && !!p.source, name: p.filename, desc: p.text || p.title, state: !p.license.free ? 'nonfree' : !p.source ? 'nosource' : 'checking',
      message: '', found: [], warnings: [], url: '', preview: null, open: false,
    }) as Row);
    await check();
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.value = false;
  }
}

async function check(only?: Row[]) {
  const items = (only || rows.value).filter((r) => r.p.license.free && r.p.source && !['uploading', 'done'].includes(r.state));
  if (!items.length) return;
  for (const r of items) r.state = 'checking';
  try {
    const a = await post<{ names: { name: string; clean: string; valid: boolean; exists: boolean }[]; onCommons: Record<string, string[]> }>('/api/mediax/flickr/check', {
      names: items.map((r) => r.name), ids: items.map((r) => r.p.id),
    });
    items.forEach((r, k) => {
      const n = a.names[k];
      r.found = a.onCommons[r.p.id] || [];
      if (n?.clean) r.name = n.clean;
      r.state = !n?.valid ? 'badname' : r.found.length ? 'onCommons' : n.exists ? 'exists' : 'ready';
      r.include = r.state === 'ready';
    });
  } catch (e) {
    error.value = errText(e);
    for (const r of items) r.state = 'failed';
  }
}

const textBody = (r: Row) => ({ id: r.p.id, description: r.desc, lang: s.lang, categories: cats.value, review: s.review });

async function showText(r: Row) {
  if (r.preview !== null) { r.preview = null; return; }
  try {
    r.preview = (await post<{ text: string }>('/api/mediax/flickr/text', textBody(r))).text;
  } catch (e) {
    r.message = errText(e);
  }
}

async function uploadOne(r: Row, ignoreWarnings = false) {
  r.state = 'uploading';
  r.message = '';
  try {
    const a = await post<{ result: 'success' | 'warning' | 'duplicate'; filename: string; descriptionUrl?: string | null; warnings?: UploadWarning[]; files?: string[] }>(
      '/api/mediax/flickr/upload', { ...textBody(r), filename: r.name, ignoreWarnings },
    );
    if (a.result === 'duplicate') { r.state = 'duplicate'; r.found = a.files || []; return; }
    if (a.result === 'warning') { r.state = 'warning'; r.warnings = a.warnings || []; return; }
    r.state = 'done';
    r.name = a.filename;
    r.url = a.descriptionUrl || fileUrl(COMMONS_URL, 'File', a.filename);
  } catch (e) {
    r.state = 'failed';
    r.message = errText(e);
    if ((e as { code?: string }).code === 'nogrant') { reloadAccess(true); run.stop = true; }
  }
}

async function uploadAll() {
  if (run.running) return;
  const queue = todo.value.slice();
  Object.assign(run, { running: true, paused: false, stop: false, done: 0, total: queue.length });
  for (let k = 0; k < queue.length; k++) {
    while (run.paused && !run.stop) await sleep(300);
    if (run.stop) break;
    await uploadOne(queue[k]);
    run.done++;
    if (k < queue.length - 1 && !run.stop) await sleep(Math.max(0, s.delay) * 1000);
  }
  run.running = false;
}

let nameTimer: number | undefined;
function nameChanged(r: Row) {
  window.clearTimeout(nameTimer);
  nameTimer = window.setTimeout(() => { void check([r]); }, 500);
}

const setAll = (v: boolean) => rows.value.forEach((r) => { if (r.state === 'ready') r.include = v; });
const warnText = (w: UploadWarning) => `${t(WARNING_TEXT[w.code] || w.code)}${w.detail.length ? ` (${w.detail.slice(0, 3).join(', ')})` : ''}`;
</script>

<template>
  <div class="wi-tool wi-flickr" data-wm="red">
    <LoginCard v-if="!boot.user" :what="t('Log in to upload to Wikimedia Commons.')" />
    <p v-if="enabled === false" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Flickr is not set up on this site.') }}</span></p>
    <div v-else class="row g-3">
      <div class="col-12 col-xl-5 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-brand-flickr me-2"></i>{{ t('Flickr photos') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Link or search words')" for-id="fl-in" :help="t('A photo, album or photostream link, or words to search free photos.')">
              <div class="input-group">
                <input id="fl-in" v-model="input" class="form-control" placeholder="https://www.flickr.com/photos/…" @keydown.enter.prevent="load()" />
                <button type="button" class="btn btn-primary" :disabled="!input.trim() || loading || !enabled" @click="load()"><i class="ti ti-search me-1"></i>{{ loading ? t('Loading…') : t('Find') }}</button>
              </div>
            </ZField>
            <label class="form-check"><input v-model="s.freeOnly" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Free licenses only (photostreams)') }}</span></label>
            <p v-if="error" class="wi-msg is-error mt-2"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
          </div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-file-description me-2"></i>{{ t('File pages') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Description language')" for-id="fl-lang" :help="t('Language code of the descriptions.')"><input id="fl-lang" v-model="s.lang" class="form-control fl-short" autocomplete="off" /></ZField>
            <ZField :label="t('Categories')" for-id="fl-cats" :help="t('One per line, added to every file.')"><textarea id="fl-cats" v-model="s.categories" class="form-control" rows="3"></textarea></ZField>
            <label class="form-check"><input v-model="s.review" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Ask for a Flickr licence review') }}</span></label>
            <ZField :label="t('Wait between uploads (seconds)')"><input v-model.number="s.delay" class="form-control fl-short" type="number" min="0" max="120" /></ZField>
          </div>
        </div>
      </div>

      <div class="col-12 col-xl-7 wi-col">
        <AccessNote v-if="boot.user" :loading="access.loading" :blocked="access.access?.blocked" :missing-grant="access.access?.missingGrant" :no-right="!!access.access && !access.access.missingGrant && !access.access.can.upload" :error="access.error" />
        <ZEmpty v-if="!rows.length" icon="brand-flickr" :title="t('No photos yet')" :text="t('Paste a Flickr link or search for photos.')" />
        <div v-else class="card">
          <div class="card-header">
            <h3 class="card-title wi-grow"><i class="ti ti-photo me-2"></i>{{ list?.title || t('Photos') }}</h3>
            <span class="badge bg-green-lt me-2"><i class="ti ti-license me-1"></i>{{ t('{n} free', { n: freeCount }) }}</span>
            <button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="run.running" @click="setAll(true)">{{ t('All') }}</button>
            <button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="run.running" @click="setAll(false)">{{ t('None') }}</button>
          </div>
          <ul class="list-group list-group-flush fl-list">
            <li v-for="r in rows" :key="r.p.id" class="list-group-item">
              <div class="fl-row">
                <input v-model="r.include" class="form-check-input" type="checkbox" :disabled="r.state !== 'ready' && r.state !== 'failed'" :aria-label="t('Upload this file')" />
                <a :href="r.p.pageUrl" target="_blank" rel="noopener" class="fl-thumb-link"><img v-if="r.p.thumb" :src="r.p.thumb" alt="" class="fl-thumb" loading="lazy" /></a>
                <div class="fl-main">
                  <input v-model="r.name" class="form-control form-control-sm" :aria-label="t('File name')" :disabled="!r.p.license.free || r.state === 'done' || r.state === 'uploading'" @input="nameChanged(r)" />
                  <div class="wi-row mt-1">
                    <MdStatus :kind="LOOK[r.state]" :text="t(WORD[r.state])" />
                    <span class="badge" :class="r.p.license.free ? 'bg-green-lt' : 'bg-red-lt'"><i :class="['ti', r.p.license.free ? 'ti-circle-check' : 'ti-ban', 'me-1']"></i>{{ r.p.license.name }}</span>
                    <span class="wi-hint">{{ r.p.ownerName }}<template v-if="r.p.width"> · {{ r.p.width }}×{{ r.p.height }}</template></span>
                  </div>
                  <p v-if="r.p.license.note === 'pdm'" class="wi-hint mt-1"><i class="ti ti-alert-triangle me-1"></i>{{ t('Public Domain Mark: add the real reason on the file page.') }}</p>
                  <p v-if="r.found.length" class="wi-hint mt-1">{{ t('On Commons:') }} <a v-for="n in r.found" :key="n" :href="fileUrl(COMMONS_URL, 'File', n)" target="_blank" rel="noopener" class="me-2">{{ n }}</a></p>
                  <p v-if="r.message" class="wi-hint wi-bad mt-1">{{ r.message }}</p>
                  <ul v-if="r.state === 'warning'" class="fl-warn"><li v-for="w in r.warnings" :key="w.code">{{ warnText(w) }}</li></ul>
                  <div class="wi-row mt-1">
                    <button v-if="r.p.license.free" type="button" class="btn btn-sm btn-ghost-secondary" @click="r.open = !r.open"><i class="ti ti-pencil me-1"></i>{{ t('Description') }}</button>
                    <button v-if="r.p.license.free" type="button" class="btn btn-sm btn-ghost-secondary" @click="showText(r)"><i class="ti ti-code me-1"></i>{{ r.preview === null ? t('Show page text') : t('Hide page text') }}</button>
                    <button v-if="r.state === 'warning' || r.state === 'duplicate'" type="button" class="btn btn-sm btn-outline-warning" @click="uploadOne(r, true)">{{ t('Upload anyway') }}</button>
                    <a v-if="r.url" :href="r.url" target="_blank" rel="noopener" class="btn btn-sm btn-ghost-secondary"><i class="ti ti-external-link me-1"></i>{{ t('Open file page') }}</a>
                  </div>
                  <textarea v-if="r.open" v-model="r.desc" class="form-control mt-1" rows="3" :aria-label="t('Description')"></textarea>
                  <pre v-if="r.preview !== null" class="fl-pre wi-mono">{{ r.preview }}</pre>
                </div>
              </div>
            </li>
          </ul>
          <div v-if="list && list.pages > 1" class="card-body wi-row fl-pages">
            <button type="button" class="btn btn-sm" :disabled="list.page <= 1 || loading || run.running" @click="load(list.page - 1)"><i class="ti ti-chevron-left"></i></button>
            <span class="wi-hint">{{ t('Page {a} of {b}', { a: list.page, b: list.pages }) }}</span>
            <button type="button" class="btn btn-sm" :disabled="list.page >= list.pages || loading || run.running" @click="load(list.page + 1)"><i class="ti ti-chevron-right"></i></button>
          </div>
          <div class="card-footer wi-row">
            <span class="wi-grow wi-hint">
              <template v-if="run.running">{{ run.done }} / {{ run.total }}</template>
              <template v-else-if="!boot.user">{{ t('Log in to upload.') }}</template>
              <template v-else>{{ t('{n} files will be uploaded.', { n: todo.length }) }}</template>
            </span>
            <template v-if="run.running">
              <button v-if="!run.paused" type="button" class="btn" @click="run.paused = true"><i class="ti ti-player-pause me-1"></i>{{ t('Pause') }}</button>
              <button v-else type="button" class="btn" @click="run.paused = false"><i class="ti ti-player-play me-1"></i>{{ t('Resume') }}</button>
              <button type="button" class="btn btn-outline-danger" @click="run.stop = true"><i class="ti ti-player-stop me-1"></i>{{ t('Stop') }}</button>
            </template>
            <button type="button" class="btn btn-primary" :disabled="!todo.length || !canUpload || run.running" @click="uploadAll"><i class="ti ti-upload me-1"></i>{{ t('Upload {n} files', { n: todo.length }) }}</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.fl-short { max-width: 9rem; }
.fl-list { max-height: 75vh; overflow: auto; }
.fl-row { display: flex; align-items: flex-start; gap: .75rem; }
.fl-row > .form-check-input { margin-top: .9rem; flex: none; }
.fl-thumb-link { flex: none; }
.fl-thumb { width: 64px; height: 64px; object-fit: cover; border-radius: .4rem; background: var(--z-hover); }
.fl-main { flex: 1; min-width: 0; }
.fl-warn { margin: .35rem 0 0; padding-inline-start: 1.1rem; font-size: .875rem; }
.fl-pre { max-height: 16rem; overflow: auto; padding: .75rem; background: var(--z-hover); border-radius: .5rem; white-space: pre-wrap; margin: .5rem 0 0; }
.fl-pages { justify-content: center; }
</style>
