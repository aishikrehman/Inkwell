<script lang="ts">
export type FileKind = 'thumb' | 'frameless' | 'frame' | 'none';
export type FileAlign = 'none' | 'left' | 'right' | 'center';
export type GalleryMode = 'traditional' | 'packed' | 'packed-hover' | 'nolines';
export interface FileLinkOpts { ns: string; name: string; kind: FileKind; width: number | null; align: FileAlign; alt: string; link: string; caption: string }

const safe = (s: string) => s.replace(/\|/g, '&#124;').replace(/\n+/g, ' ').trim();
export const bareName = (s: string) => s.replace(/_/g, ' ').replace(/^[^:|[\]]{1,40}:/, '').trim();

export function fileLink(o: FileLinkOpts): string {
  const parts = [`${o.ns || 'File'}:${bareName(o.name)}`];
  if (o.kind !== 'none') parts.push(o.kind);
  if (o.align !== 'none') parts.push(o.align);
  if (o.width && o.width > 0) parts.push(`${Math.round(o.width)}px`);
  if (o.alt.trim()) parts.push(`alt=${safe(o.alt)}`);
  if (o.link.trim()) parts.push(`link=${safe(o.link)}`);
  if (o.caption.trim()) parts.push(safe(o.caption));
  return `[[${parts.join('|')}]]`;
}

export function galleryBlock(items: { name: string; caption: string }[], mode: GalleryMode, ns: string, heights: number | null): string {
  const attrs = [mode !== 'traditional' ? `mode="${mode}"` : '', heights && heights > 0 ? `heights="${Math.round(heights)}"` : ''].filter(Boolean).join(' ');
  const lines = items.map((i) => `${ns || 'File'}:${bareName(i.name)}${i.caption.trim() ? `|${i.caption.replace(/\n+/g, ' ').trim()}` : ''}`);
  return `<gallery${attrs ? ' ' + attrs : ''}>\n${lines.join('\n')}\n</gallery>`;
}

export function splitName(file: string): { base: string; ext: string } {
  const dot = file.lastIndexOf('.');
  return dot > 0 ? { base: file.slice(0, dot), ext: file.slice(dot + 1).toLowerCase() } : { base: file, ext: '' };
}
</script>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { boot, get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import ZModal from '@/components/z/ZModal.vue';
import LoginCard from '@/components/LoginCard.vue';
import type { Ctx, Cursor, TextEdit } from './types';

const props = defineProps<{ open: boolean; ctx: Ctx; cursor: Cursor; mode: 'upload' | 'insert' | 'gallery' }>();
const emit = defineEmits<{ 'update:open': [open: boolean]; edit: [e: TextEdit] }>();

interface Hit { title: string; name: string; thumb: string | null; url: string | null; mime: string; size: number; width: number; height: number; wiki: string }
interface Warn { code: string; message: string; detail: string[] }

const MAX = 25 * 1024 * 1024;
const COMMONS = 'commonswiki';
const LICENSES = ['cc-by-sa-4.0', 'cc-by-4.0', 'cc-zero', 'PD-self'];

const step = ref<'upload' | 'search' | 'options' | 'gallery'>('search');
const error = ref('');
const busy = ref(false);
const fileNs = ref('File');

const up = reactive({ target: COMMONS, name: '', description: '', date: '', source: '', author: '', license: 'cc-by-sa-4.0', lang: '' });
const file = ref<File | null>(null);
const preview = ref('');
const dragging = ref(false);
const rights = ref<{ canUpload: boolean; reason: string } | null>(null);
const warnings = ref<Warn[]>([]);
const onCommons = computed(() => up.target === COMMONS);

const q = ref('');
const hits = ref<Hit[]>([]);
const searched = ref(false);
const picked = ref<Hit | null>(null);
const opts = reactive({ kind: 'thumb' as FileKind, width: null as number | null, align: 'none' as FileAlign, alt: '', link: '', caption: '' });

const gallery = ref<{ name: string; caption: string; thumb: string | null }[]>([]);
const gmode = ref<GalleryMode>('packed');
const gheights = ref<number | null>(null);

function reset() {
  error.value = '';
  warnings.value = [];
  busy.value = false;
  step.value = props.mode === 'upload' ? 'upload' : props.mode === 'gallery' ? 'gallery' : 'search';
  opts.caption = props.cursor.text.trim();
  up.lang = props.ctx.lang;
  up.author = boot.user ? `[[User:${boot.user.username}|${boot.user.username}]]` : '';
  up.source = '{{own}}';
  if (props.mode === 'gallery') gallery.value = [];
}

watch(() => props.open, (o) => {
  if (!o) return;
  reset();
  get<{ fileNs: string }>(`/api/wikiedit/extensions?wiki=${encodeURIComponent(props.ctx.wiki)}`).then((r) => (fileNs.value = r.fileNs || 'File')).catch(() => {});
  if (step.value === 'upload') checkRights();
}, { immediate: true });

watch(() => up.target, () => { rights.value = null; warnings.value = []; checkRights(); if (!onCommons.value && up.source === '{{own}}') up.source = ''; if (onCommons.value && !up.source) up.source = '{{own}}'; });
watch(() => up.name, () => { warnings.value = []; });

async function checkRights() {
  if (!boot.user || step.value !== 'upload') return;
  try {
    rights.value = await get<{ canUpload: boolean; reason: string }>(`/api/wikiedit/upload/check?wiki=${encodeURIComponent(up.target)}`);
  } catch (e) {
    rights.value = { canUpload: false, reason: errText(e) };
  }
}

function choose(f: File | null | undefined) {
  if (!f) return;
  error.value = '';
  warnings.value = [];
  if (f.size > MAX) { error.value = t('The file is larger than {n} MB.', { n: 25 }); return; }
  file.value = f;
  if (preview.value) URL.revokeObjectURL(preview.value);
  preview.value = f.type.startsWith('image/') ? URL.createObjectURL(f) : '';
  const { base, ext } = splitName(f.name);
  up.name = `${base.replace(/[_#<>[\]|{}/:\\]+/g, ' ').replace(/\s+/g, ' ').trim()}.${ext}`;
}

function onDrop(e: DragEvent) {
  dragging.value = false;
  choose(e.dataTransfer?.files?.[0]);
}

const asBase64 = (f: File) => new Promise<string>((ok, fail) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result));
  r.onerror = () => fail(r.error);
  r.readAsDataURL(f);
});

async function upload(ignore: boolean) {
  if (!file.value) { error.value = t('Choose a file.'); return; }
  if (onCommons.value && !up.description.trim()) { error.value = t('Write a short description of the file.'); return; }
  if (onCommons.value && !up.license.trim()) { error.value = t('Choose a license.'); return; }
  busy.value = true;
  error.value = '';
  try {
    const data = await asBase64(file.value);
    const r = await post<{ result: 'success' | 'warning'; filename: string; warnings?: Warn[] }>('/api/wikiedit/upload', {
      wiki: up.target, filename: up.name, data, description: up.description, date: up.date, source: up.source, author: up.author, license: up.license, lang: up.lang, ignoreWarnings: ignore,
    });
    if (r.result === 'warning') { warnings.value = r.warnings || []; return; }
    warnings.value = [];
    picked.value = { title: `File:${r.filename}`, name: r.filename, thumb: preview.value || null, url: null, mime: file.value.type, size: file.value.size, width: 0, height: 0, wiki: up.target };
    step.value = 'options';
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

async function search() {
  const s = q.value.trim();
  if (!s) return;
  busy.value = true;
  error.value = '';
  try {
    const wikis = props.ctx.wiki === COMMONS ? [COMMONS] : [props.ctx.wiki, COMMONS];
    const res = await Promise.allSettled(wikis.map((w) => get<{ files: Omit<Hit, 'wiki'>[] }>(`/api/wikiedit/files?wiki=${encodeURIComponent(w)}&q=${encodeURIComponent(s)}`)));
    const seen = new Set<string>();
    const out: Hit[] = [];
    res.forEach((r, i) => {
      if (r.status !== 'fulfilled') return;
      for (const f of r.value.files) if (!seen.has(f.name)) { seen.add(f.name); out.push({ ...f, wiki: wikis[i] }); }
    });
    if (res.every((r) => r.status === 'rejected')) error.value = errText((res[0] as PromiseRejectedResult).reason);
    hits.value = out;
    searched.value = true;
  } finally {
    busy.value = false;
  }
}

function pickByName() {
  const name = bareName(q.value);
  if (!/\.[a-z0-9]{2,5}$/i.test(name)) return;
  pick({ title: `File:${name}`, name, thumb: null, url: null, mime: '', size: 0, width: 0, height: 0, wiki: props.ctx.wiki });
}

function pick(h: Hit) {
  if (step.value === 'gallery') {
    const i = gallery.value.findIndex((g) => g.name === h.name);
    if (i >= 0) gallery.value.splice(i, 1);
    else gallery.value.push({ name: h.name, caption: '', thumb: h.thumb });
    return;
  }
  picked.value = h;
  step.value = 'options';
}

function move(i: number, d: number) {
  const j = i + d;
  if (j < 0 || j >= gallery.value.length) return;
  const g = gallery.value;
  [g[i], g[j]] = [g[j], g[i]];
}

const linkText = computed(() => (picked.value ? fileLink({ ns: fileNs.value, name: picked.value.name, ...opts }) : ''));
const galleryText = computed(() => galleryBlock(gallery.value, gmode.value, fileNs.value, gheights.value));
const inGallery = (name: string) => gallery.value.some((g) => g.name === name);

function insert(text: string) {
  emit('edit', { from: props.cursor.from, to: props.cursor.to, insert: text });
  emit('update:open', false);
}

const primary = computed(() => {
  if (step.value === 'upload') return busy.value ? t('Uploading…') : warnings.value.length ? t('Upload anyway') : t('Upload');
  if (step.value === 'gallery') return t('Insert gallery');
  if (step.value === 'options') return t('Insert');
  return busy.value ? t('Searching…') : t('Search');
});

function onPrimary() {
  if (busy.value) return;
  if (step.value === 'upload') {
    if (!boot.user || (rights.value && !rights.value.canUpload)) return;
    upload(warnings.value.length > 0);
  } else if (step.value === 'options') { if (linkText.value) insert(linkText.value); }
  else if (step.value === 'gallery') { if (gallery.value.length) insert(galleryText.value); else search(); }
  else search();
}

const title = computed(() => (step.value === 'upload' ? t('Upload a file') : step.value === 'gallery' ? t('Gallery') : t('Insert a file')));
const kb = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
</script>

<template>
  <ZModal class="we-media" :open="open" :title="title" icon="photo" :primary="primary" @update:open="(v: boolean) => emit('update:open', v)" @primary="onPrimary">
    <div class="we-m-tabs" role="tablist">
      <button type="button" role="tab" class="we-m-tab" :class="{ on: step === 'upload' }" :aria-selected="step === 'upload'" @click="step = 'upload'; checkRights()"><i class="ti ti-upload"></i>{{ t('Upload') }}</button>
      <button type="button" role="tab" class="we-m-tab" :class="{ on: step === 'search' || step === 'options' }" :aria-selected="step === 'search' || step === 'options'" @click="step = 'search'"><i class="ti ti-photo-search"></i>{{ t('Insert') }}</button>
      <button type="button" role="tab" class="we-m-tab" :class="{ on: step === 'gallery' }" :aria-selected="step === 'gallery'" @click="step = 'gallery'"><i class="ti ti-layout-grid"></i>{{ t('Gallery') }}</button>
    </div>

    <template v-if="step === 'upload'">
      <LoginCard v-if="!boot.user" :what="t('Log in to upload files.')" />
      <template v-else>
        <div class="we-m-row">
          <label class="we-m-l">{{ t('Upload to') }}</label>
          <div class="btn-group btn-group-sm" role="group">
            <button type="button" class="btn" :class="onCommons ? 'btn-primary' : 'btn-outline-secondary'" @click="up.target = COMMONS"><i class="ti ti-world me-1"></i>Commons</button>
            <button v-if="ctx.wiki !== COMMONS" type="button" class="btn" :class="!onCommons ? 'btn-primary' : 'btn-outline-secondary'" @click="up.target = ctx.wiki"><i class="ti ti-home me-1"></i>{{ ctx.wiki }}</button>
          </div>
        </div>
        <p v-if="rights && !rights.canUpload" class="wi-msg is-warning"><i class="ti ti-lock"></i><span>{{ t(rights.reason) }}</span></p>

        <label class="we-m-drop" :class="{ on: dragging, has: file }" @dragover.prevent="dragging = true" @dragleave="dragging = false" @drop.prevent="onDrop">
          <input type="file" class="visually-hidden" @change="choose(($event.target as HTMLInputElement).files?.[0])" />
          <img v-if="preview" :src="preview" alt="" />
          <i v-else class="ti" :class="file ? 'ti-file' : 'ti-cloud-upload'"></i>
          <span v-if="file">{{ file.name }} · {{ kb(file.size) }}</span>
          <span v-else>{{ t('Drop a file or choose one') }}</span>
        </label>

        <template v-if="file">
          <input v-model="up.name" class="form-control form-control-sm" :aria-label="t('File name')" :placeholder="t('File name')" />
          <textarea v-model="up.description" class="form-control form-control-sm" rows="2" :aria-label="t('Description')" :placeholder="t('Description')"></textarea>
          <div class="we-m-grid2">
            <input v-model="up.date" class="form-control form-control-sm" type="date" :aria-label="t('Date')" :title="t('Date')" />
            <input v-model="up.source" class="form-control form-control-sm" :aria-label="t('Source')" :placeholder="t('Source')" />
            <input v-model="up.author" class="form-control form-control-sm" :aria-label="t('Author')" :placeholder="t('Author')" />
            <input v-model="up.license" class="form-control form-control-sm" list="we-m-lic" :aria-label="t('License')" :placeholder="t('License')" :title="t('License')" />
            <datalist id="we-m-lic"><option v-for="l in LICENSES" :key="l" :value="l" /></datalist>
          </div>
        </template>

        <div v-if="warnings.length" class="we-m-warn">
          <p v-for="w in warnings" :key="w.code" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t(w.message) }}<template v-if="w.detail.length"> · <code>{{ w.detail.join(', ') }}</code></template></span></p>
        </div>
      </template>
    </template>

    <template v-else-if="step === 'search' || step === 'gallery'">
      <div class="we-m-search">
        <input v-model="q" class="form-control form-control-sm" type="search" :placeholder="t('Search files')" :aria-label="t('Search files')" @keydown.enter.prevent.stop="search" />
        <button type="button" class="btn btn-sm btn-outline-secondary" :disabled="busy" :title="t('Search')" @click="search"><i class="ti ti-search"></i></button>
        <button v-if="step === 'search' && /\.[a-z0-9]{2,5}$/i.test(q.trim())" type="button" class="btn btn-sm btn-outline-secondary" :title="t('Use this name')" @click="pickByName"><i class="ti ti-arrow-right"></i></button>
      </div>
      <div v-if="hits.length" class="we-m-hits">
        <button v-for="h in hits" :key="h.wiki + h.name" type="button" class="we-m-hit" :class="{ on: step === 'gallery' && inGallery(h.name) }" :title="h.name" @click="pick(h)">
          <img v-if="h.thumb" :src="h.thumb" alt="" loading="lazy" />
          <i v-else class="ti ti-file"></i>
          <span class="we-m-name">{{ h.name }}</span>
          <span class="we-m-badge">{{ h.wiki === COMMONS ? 'Commons' : t('This wiki') }}</span>
          <i v-if="step === 'gallery' && inGallery(h.name)" class="ti ti-circle-check-filled we-m-tick"></i>
        </button>
      </div>
      <p v-else-if="searched && !busy" class="wi-hint">{{ t('No files found.') }}</p>

      <template v-if="step === 'gallery' && gallery.length">
        <ol class="we-m-gal">
          <li v-for="(g, i) in gallery" :key="g.name">
            <img v-if="g.thumb" :src="g.thumb" alt="" />
            <i v-else class="ti ti-file"></i>
            <div class="wi-grow">
              <div class="we-m-name">{{ g.name }}</div>
              <input v-model="g.caption" class="form-control form-control-sm" :placeholder="t('Caption')" :aria-label="t('Caption')" />
            </div>
            <div class="we-m-ord">
              <button type="button" class="btn btn-sm btn-link" :title="t('Move up')" :disabled="i === 0" @click="move(i, -1)"><i class="ti ti-chevron-up"></i></button>
              <button type="button" class="btn btn-sm btn-link" :title="t('Move down')" :disabled="i === gallery.length - 1" @click="move(i, 1)"><i class="ti ti-chevron-down"></i></button>
              <button type="button" class="btn btn-sm btn-link" :title="t('Remove')" @click="gallery.splice(i, 1)"><i class="ti ti-x"></i></button>
            </div>
          </li>
        </ol>
        <div class="we-m-grid2">
          <select v-model="gmode" class="form-select form-select-sm" :aria-label="t('Layout')">
            <option value="traditional">{{ t('Traditional') }}</option>
            <option value="packed">{{ t('Packed') }}</option>
            <option value="packed-hover">{{ t('Packed, captions on hover') }}</option>
            <option value="nolines">{{ t('No lines') }}</option>
          </select>
          <input v-model.number="gheights" class="form-control form-control-sm" type="number" min="40" max="600" :placeholder="t('Height (px)')" :aria-label="t('Height (px)')" />
        </div>
        <pre class="we-m-code">{{ galleryText }}</pre>
      </template>
    </template>

    <template v-else-if="step === 'options' && picked">
      <div class="we-m-pick">
        <img v-if="picked.thumb" :src="picked.thumb" alt="" />
        <i v-else class="ti ti-file"></i>
        <div class="wi-grow">
          <div class="we-m-name">{{ picked.name }}</div>
          <button type="button" class="btn btn-sm btn-link p-0" @click="step = 'search'">{{ t('Change') }}</button>
        </div>
      </div>
      <input v-model="opts.caption" class="form-control form-control-sm" :placeholder="t('Caption')" :aria-label="t('Caption')" />
      <div class="we-m-grid2">
        <select v-model="opts.kind" class="form-select form-select-sm" :aria-label="t('Type')">
          <option value="thumb">{{ t('Thumbnail') }}</option>
          <option value="frameless">{{ t('Frameless') }}</option>
          <option value="frame">{{ t('Frame') }}</option>
          <option value="none">{{ t('Basic') }}</option>
        </select>
        <select v-model="opts.align" class="form-select form-select-sm" :aria-label="t('Alignment')">
          <option value="none">{{ t('Default alignment') }}</option>
          <option value="left">{{ t('Left') }}</option>
          <option value="right">{{ t('Right') }}</option>
          <option value="center">{{ t('Centre') }}</option>
        </select>
        <input v-model.number="opts.width" class="form-control form-control-sm" type="number" min="20" max="2000" :placeholder="t('Width (px)')" :aria-label="t('Width (px)')" />
        <input v-model="opts.alt" class="form-control form-control-sm" :placeholder="t('Alt text')" :aria-label="t('Alt text')" />
        <input v-model="opts.link" class="form-control form-control-sm we-m-wide" :placeholder="t('Link (page or URL)')" :aria-label="t('Link (page or URL)')" />
      </div>
      <pre class="we-m-code">{{ linkText }}</pre>
    </template>

    <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
  </ZModal>
</template>

<style scoped>
.we-media { width: min(46rem, calc(100vw - 1rem)); max-height: calc(100vh - 2rem); }
.we-media :deep(.z-dlg-text) { white-space: normal; flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: .6rem; }
.we-media :deep(.z-dlg-text > strong) { margin-bottom: 0 !important; }
@media (max-width: 575.98px) { .we-media :deep(.z-dlg-ico) { display: none; } }
.we-m-tabs { display: flex; gap: .25rem; border-bottom: 1px solid var(--z-border); }
.we-m-tab { display: inline-flex; align-items: center; gap: .35rem; border: 0; background: none; padding: .4rem .7rem; border-bottom: 2px solid transparent; color: var(--z-fg-muted); font-size: .875rem; }
.we-m-tab.on { color: var(--z-brand); border-bottom-color: var(--z-brand); font-weight: 500; }
.we-m-row { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.we-m-l { font-size: .875rem; color: var(--z-fg-muted); }
.we-m-drop { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: .35rem; min-height: 7rem; padding: .75rem; border: 2px dashed var(--z-border); border-radius: 12px; cursor: pointer; text-align: center; color: var(--z-fg-muted); font-size: .875rem; overflow-wrap: anywhere; }
.we-m-drop.on, .we-m-drop:hover { border-color: var(--z-brand); color: var(--z-brand); }
.we-m-drop > .ti { font-size: 2rem; }
.we-m-drop img { max-height: 8rem; max-width: 100%; border-radius: 8px; object-fit: contain; }
.we-m-grid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); gap: .5rem; }
.we-m-wide { grid-column: 1 / -1; }
.we-m-search { display: flex; gap: .35rem; }
.we-m-hits { display: grid; grid-template-columns: repeat(auto-fill, minmax(7.5rem, 1fr)); gap: .5rem; max-height: 22rem; overflow: auto; padding: 2px; }
.we-m-hit { position: relative; display: flex; flex-direction: column; align-items: stretch; gap: .25rem; padding: .35rem; border: 1px solid var(--z-border); border-radius: 10px; background: var(--z-surface); text-align: left; min-width: 0; }
.we-m-hit:hover, .we-m-hit:focus-visible { border-color: var(--z-brand); }
.we-m-hit.on { border-color: var(--z-brand); box-shadow: 0 0 0 2px color-mix(in srgb, var(--z-brand) 30%, transparent); }
.we-m-hit img, .we-m-hit > .ti-file { width: 100%; height: 6rem; object-fit: contain; background: var(--z-surface-2); border-radius: 6px; }
.we-m-hit > .ti-file { display: grid; place-items: center; font-size: 2rem; color: var(--z-fg-muted); }
.we-m-name { font-size: .75rem; line-height: 1.25; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.we-m-badge { font-size: .6875rem; color: var(--z-fg-muted); }
.we-m-tick { position: absolute; top: .35rem; right: .35rem; color: var(--z-brand); font-size: 1.25rem; }
.we-m-gal { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: .4rem; max-height: 16rem; overflow: auto; }
.we-m-gal li, .we-m-pick { display: flex; align-items: center; gap: .5rem; min-width: 0; }
.we-m-gal img, .we-m-gal li > .ti, .we-m-pick img, .we-m-pick > .ti { flex: none; width: 3.5rem; height: 3.5rem; object-fit: contain; border-radius: 6px; background: var(--z-surface-2); display: grid; place-items: center; font-size: 1.5rem; color: var(--z-fg-muted); }
.we-m-ord { display: flex; flex: none; }
.we-m-code { margin: 0; padding: .5rem .65rem; background: var(--z-surface-2); border: 1px solid var(--z-border); border-radius: 8px; font-size: .75rem; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 8rem; overflow: auto; }
</style>
