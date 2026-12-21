import { ref, watch, type Ref } from 'vue';
import { get, post } from '@/lib/api';
import { readStore, writeStore } from '@/lib/store';

export interface MediaConfig { drive: { clientId: string; apiKey: string; appId: string } | null; chunk: number; chunkOver: number; maxBytes: number }
export interface LicenseRow { key: string; commons: string; self: boolean; pd: boolean; local: string | null }
export interface WikiMedia { commons: boolean; information: string | null; nowCommons: string | null; licenses: LicenseRow[]; lang: string; categoryPrefix: string; fileNs: string; extensions: string[] }
export interface Access {
  username: string | null;
  blocked: boolean;
  can: { upload: boolean; reupload: boolean; reuploadOwn: boolean; movefile: boolean; move: boolean };
  account: { upload: boolean; reupload: boolean; movefile: boolean } | null;
  missingGrant: boolean;
  message: string;
}
export interface UploadWarning { code: string; detail: string[] }
export interface UploadAnswer { result: 'success' | 'warning'; filename: string; filekey?: string | null; warnings?: UploadWarning[]; url?: string | null; descriptionUrl?: string | null }
export interface WdItem { id: string; label: string; description: string }

export const LICENSE_TEXT: Record<string, { label: string; icon: string; help: string }> = {
  'cc-by-sa-4.0': { label: 'CC BY-SA 4.0', icon: 'creative-commons', help: 'Others may reuse it with credit and must share alike' },
  'cc-by-4.0': { label: 'CC BY 4.0', icon: 'creative-commons-by', help: 'Others may reuse it with credit' },
  cc0: { label: 'CC0', icon: 'creative-commons-zero', help: 'No rights reserved' },
  'pd-self': { label: 'Public domain (my work)', icon: 'world', help: 'I release my own work into the public domain' },
  'pd-old': { label: 'Public domain (old)', icon: 'hourglass', help: 'The author died more than 70 years ago' },
  'pd-us': { label: 'Public domain (US, expired)', icon: 'calendar-off', help: 'Published in the US with an expired copyright' },
  'pd-textlogo': { label: 'Public domain (simple logo)', icon: 'typography', help: 'Only simple text and shapes, too simple for copyright' },
  'pd-shape': { label: 'Public domain (simple shape)', icon: 'shape', help: 'Only simple geometric shapes' },
};

export const WARNING_TEXT: Record<string, string> = {
  exists: 'A file with this name already exists.',
  'exists-normalized': 'A file with a very similar name already exists.',
  'page-exists': 'A page with this name already exists.',
  duplicate: 'The same file is already on the wiki under another name.',
  'duplicate-archive': 'The same file was uploaded before and deleted.',
  'was-deleted': 'A file with this name was deleted before.',
  badfilename: 'The file name was changed to a valid one.',
  'filetype-unwanted-type': 'This file type is not preferred on this wiki.',
  'large-file': 'The file is larger than the wiki recommends.',
  nochange: 'This exact file is already the current version.',
  'duplicateversions': 'This version is the same as an older version.',
};

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)));

let configP: Promise<MediaConfig> | null = null;
export function mediaConfig(): Promise<MediaConfig> {
  configP ||= get<MediaConfig>('/api/media/config').catch((e) => { configP = null; throw e; });
  return configP;
}

const wikiCache = new Map<string, Promise<WikiMedia>>();
export function wikiMedia(wiki: string): Promise<WikiMedia> {
  let p = wikiCache.get(wiki);
  if (!p) {
    p = get<WikiMedia>(`/api/media/licenses?wiki=${encodeURIComponent(wiki)}`);
    p.catch(() => wikiCache.delete(wiki));
    wikiCache.set(wiki, p);
  }
  return p;
}

const accessCache = new Map<string, Promise<Access>>();
export function wikiAccess(wiki: string, again = false): Promise<Access> {
  let p = again ? undefined : accessCache.get(wiki);
  if (!p) {
    p = get<Access>(`/api/media/access?wiki=${encodeURIComponent(wiki)}`);
    p.catch(() => accessCache.delete(wiki));
    accessCache.set(wiki, p);
  }
  return p;
}

export function useWikiStore<T>(wiki: Ref<string>, prefix: string, fallback: T): Ref<T> {
  const value = ref(fallback) as Ref<T>;
  const key = () => `${prefix}:${wiki.value}`;
  watch(wiki, () => { value.value = wiki.value ? readStore<T>(key(), fallback) : fallback; }, { immediate: true });
  watch(value, (v) => { if (wiki.value) writeStore(key(), v); }, { deep: true });
  return value;
}

export const useLicenseMap = (wiki: Ref<string>) => useWikiStore<Record<string, string>>(wiki, 'wi-media-licmap', {});
export const useInfoTemplate = (wiki: Ref<string>) => useWikiStore<string>(wiki, 'wi-media-info', '');
export const useSourceLicenseMap = (wiki: Ref<string>) => useWikiStore<Record<string, string>>(wiki, 'wi-media-srcmap', {});

export async function sha1Hex(data: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest('SHA-1', data as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function toBase64(data: Uint8Array): string {
  let s = '';
  const step = 0x8000;
  for (let i = 0; i < data.length; i += step) s += String.fromCharCode(...data.subarray(i, i + step));
  return btoa(s);
}

function ascii(b: Uint8Array, at: number, n: number): string {
  let s = '';
  for (let i = 0; i < n && at + i < b.length; i++) s += String.fromCharCode(b[at + i]);
  return s;
}

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

function clearGps(b: Uint8Array, tiff: number, end: number): boolean {
  if (tiff + 8 > end) return false;
  const order = ascii(b, tiff, 2);
  if (order !== 'II' && order !== 'MM') return false;
  const le = order === 'II';
  const u16 = (at: number) => (le ? b[at] | (b[at + 1] << 8) : (b[at] << 8) | b[at + 1]);
  const u32 = (at: number) => (le ? (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16)) + b[at + 3] * 0x1000000 : b[at] * 0x1000000 + ((b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]));
  const inside = (at: number, n: number) => at >= tiff && at + n <= end;
  const ifd0 = tiff + u32(tiff + 4);
  if (!inside(ifd0, 2)) return false;
  const count = u16(ifd0);
  let done = false;
  for (let i = 0; i < count; i++) {
    const e = ifd0 + 2 + i * 12;
    if (!inside(e, 12)) break;
    if (u16(e) !== 0x8825) continue;
    const gps = tiff + u32(e + 8);
    if (!inside(gps, 2)) continue;
    const n = u16(gps);
    for (let j = 0; j < n; j++) {
      const g = gps + 2 + j * 12;
      if (!inside(g, 12)) break;
      const size = (TYPE_SIZE[u16(g + 2)] || 1) * u32(g + 4);
      if (size > 4) {
        const at = tiff + u32(g + 8);
        if (inside(at, size)) b.fill(0, at, at + size);
      }
      b.fill(0, g, g + 12);
    }
    if (inside(gps + 2 + n * 12, 4)) b.fill(0, gps + 2 + n * 12, gps + 6 + n * 12);
    b[gps] = 0;
    b[gps + 1] = 0;
    done = true;
  }
  return done;
}

export function stripJpegGps(src: Uint8Array): { data: Uint8Array; removed: boolean } {
  if (src.length < 4 || src[0] !== 0xff || src[1] !== 0xd8) return { data: src, removed: false };
  const out = src.slice();
  const drop: [number, number][] = [];
  let removed = false;
  let p = 2;
  while (p + 4 <= out.length && out[p] === 0xff) {
    const marker = out[p + 1];
    if (marker === 0xd9 || marker === 0xda) break;
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01 || marker === 0xff) { p += marker === 0xff ? 1 : 2; continue; }
    const len = (out[p + 2] << 8) | out[p + 3];
    const end = p + 2 + len;
    if (len < 2 || end > out.length) break;
    if (marker === 0xe1) {
      if (ascii(out, p + 4, 6) === 'Exif\0\0') {
        if (clearGps(out, p + 10, end)) removed = true;
      } else if (ascii(out, p + 4, 28) === 'http://ns.adobe.com/xap/1.0/' && /GPS(Latitude|Longitude|Altitude)/.test(ascii(out, p + 4, len - 2))) {
        drop.push([p, end]);
        removed = true;
      }
    }
    p = end;
  }
  if (!drop.length) return { data: out, removed };
  const parts: Uint8Array[] = [];
  let at = 0;
  for (const [a, b] of drop) { parts.push(out.subarray(at, a)); at = b; }
  parts.push(out.subarray(at));
  const total = parts.reduce((n, x) => n + x.length, 0);
  const merged = new Uint8Array(total);
  let o = 0;
  for (const x of parts) { merged.set(x, o); o += x.length; }
  return { data: merged, removed };
}

export function safeTitle(name: string): string {
  return name.replace(/[#<>[\]|{}/:\\\u0000-\u001f\u007f]+/g, '-').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
}

export interface SendInput { wiki: string; filename: string; bytes: Uint8Array | null; mime: string; filekey?: string | null; fields: Record<string, unknown>; ignoreWarnings?: boolean; mode?: 'new' | 'reupload' }

export async function sendUpload(cfg: MediaConfig, input: SendInput, onProgress: (share: number) => void, shouldStop: () => boolean = () => false): Promise<UploadAnswer> {
  let filekey = input.filekey || undefined;
  const base = { ...input.fields, wiki: input.wiki, filename: input.filename, mime: input.mime, mode: input.mode || 'new', ignoreWarnings: !!input.ignoreWarnings };
  if (!filekey && input.bytes && input.bytes.length > cfg.chunkOver) {
    const total = input.bytes.length;
    let offset = 0;
    while (offset < total) {
      if (shouldStop()) throw new Error('Stopped.');
      const chunk = input.bytes.subarray(offset, offset + cfg.chunk);
      const r = await post<{ result: 'Continue' | 'Success'; filekey: string; offset: number }>('/api/media/chunk', { wiki: input.wiki, filename: input.filename, filesize: total, offset, filekey, data: toBase64(chunk) });
      filekey = r.filekey;
      offset = r.result === 'Success' ? total : Math.max(r.offset, offset + chunk.length);
      onProgress(offset / total);
    }
  }
  if (filekey) return post<UploadAnswer>('/api/media/upload', { ...base, filekey });
  if (!input.bytes) throw new Error('The file is missing.');
  const r = await post<UploadAnswer>('/api/media/upload', { ...base, data: toBase64(input.bytes) });
  onProgress(1);
  return r;
}

const scripts = new Map<string, Promise<void>>();
function loadScript(src: string): Promise<void> {
  let p = scripts.get(src);
  if (!p) {
    p = new Promise<void>((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { scripts.delete(src); reject(new Error('Could not load Google Drive.')); };
      document.head.appendChild(s);
    });
    scripts.set(src, p);
  }
  return p;
}

const DRIVE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/svg+xml', 'image/webp', 'image/tiff', 'application/pdf', 'audio/ogg', 'audio/mpeg', 'audio/wav', 'audio/flac', 'video/webm', 'video/ogg'];
let driveToken: { value: string; until: number } | null = null;

async function googleToken(clientId: string): Promise<string> {
  if (driveToken && driveToken.until > Date.now() + 60_000) return driveToken.value;
  const g = (window as any).google;
  return new Promise<string>((resolve, reject) => {
    const client = g.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: 'https://www.googleapis.com/auth/drive.file',
      callback: (r: any) => {
        if (r?.error || !r?.access_token) { reject(new Error('Google sign-in was cancelled.')); return; }
        driveToken = { value: r.access_token, until: Date.now() + (Number(r.expires_in) || 3000) * 1000 };
        resolve(r.access_token);
      },
      error_callback: () => reject(new Error('Google sign-in was cancelled.')),
    });
    client.requestAccessToken({ prompt: '' });
  });
}

export interface DriveDoc { id: string; name: string; mimeType: string; sizeBytes?: number }

export async function pickFromDrive(cfg: NonNullable<MediaConfig['drive']>): Promise<{ docs: DriveDoc[]; token: string }> {
  await Promise.all([loadScript('https://accounts.google.com/gsi/client'), loadScript('https://apis.google.com/js/api.js')]);
  const token = await googleToken(cfg.clientId);
  const gapi = (window as any).gapi;
  await new Promise<void>((resolve) => gapi.load('picker', { callback: () => resolve() }));
  const P = (window as any).google.picker;
  const docs = await new Promise<DriveDoc[]>((resolve) => {
    const view = new P.DocsView(P.ViewId.DOCS).setMimeTypes(DRIVE_TYPES.join(',')).setIncludeFolders(true).setSelectFolderEnabled(false);
    const picker = new P.PickerBuilder()
      .addView(view)
      .enableFeature(P.Feature.MULTISELECT_ENABLED)
      .setOAuthToken(token)
      .setDeveloperKey(cfg.apiKey)
      .setAppId(cfg.appId)
      .setCallback((d: any) => {
        if (d.action === P.Action.PICKED) resolve((d.docs || []).map((x: any) => ({ id: String(x.id), name: String(x.name), mimeType: String(x.mimeType || ''), sizeBytes: Number(x.sizeBytes) || undefined })));
        else if (d.action === P.Action.CANCEL) resolve([]);
      })
      .build();
    picker.setVisible(true);
  });
  return { docs, token };
}

export async function downloadDrive(doc: DriveDoc, token: string): Promise<File> {
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(doc.id)}?alt=media`, { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error(`Google Drive: HTTP ${r.status}`);
  return new File([await r.blob()], doc.name, { type: doc.mimeType || 'application/octet-stream' });
}

export function fileUrl(base: string | undefined, fileNs: string, name: string): string {
  return `${base || ''}/wiki/${encodeURIComponent(`${fileNs}:${name}`.replace(/ /g, '_')).replace(/%3A/gi, ':')}`;
}

export const prettyBytes = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export interface Details { description: string; descLang: string; date: string; own: boolean; source: string; author: string; license: string; categories: string; caption: boolean }

export function newDetails(): Details {
  const saved = readStore<Partial<Details>>('wi-media-details', {});
  return { description: '', descLang: '', date: '', own: true, source: '', author: '', license: saved.license || 'cc-by-sa-4.0', categories: '', caption: saved.caption ?? true };
}

export function keepDetails(d: Details): void {
  writeStore('wi-media-details', { license: d.license, caption: d.caption });
}

export function detailFields(d: Details, wm: WikiMedia | null, licenseMap: Record<string, string>, infoTemplate: string): Record<string, unknown> {
  const lang = d.descLang.trim() || (wm?.commons ? 'en' : wm?.lang || 'en');
  return {
    descriptions: d.description.trim() ? [{ lang, text: d.description.trim() }] : [],
    date: d.date.trim(),
    own: d.own,
    source: d.own ? '' : d.source.trim(),
    author: d.own ? '' : d.author.trim(),
    license: d.license,
    categories: d.categories.split('\n').map((c) => c.trim().replace(/^\[\[|\]\]$/g, '').split('|')[0].trim()).filter(Boolean),
    licenseMap,
    infoTemplate: infoTemplate.trim(),
  };
}

export function captionOf(d: Details, wm: WikiMedia | null): Record<string, string> {
  if (!wm?.commons || !d.caption) return {};
  const text = d.description.trim().replace(/\s+/g, ' ');
  if (!text) return {};
  const lang = d.descLang.trim() || 'en';
  return { [lang]: text.length > 250 ? `${text.slice(0, 247)}…` : text };
}

export function useTargetAccess(wiki: Ref<string>, loggedIn: () => boolean) {
  const state = ref<{ loading: boolean; access: Access | null; error: string }>({ loading: false, access: null, error: '' });
  const load = async (again = false) => {
    if (!wiki.value || !loggedIn()) { state.value = { loading: false, access: null, error: '' }; return; }
    state.value = { ...state.value, loading: true, error: '' };
    try {
      state.value = { loading: false, access: await wikiAccess(wiki.value, again), error: '' };
    } catch (e) {
      state.value = { loading: false, access: null, error: e instanceof Error ? e.message : String(e) };
    }
  };
  watch([wiki, loggedIn], () => load(), { immediate: true });
  return { state, load };
}
