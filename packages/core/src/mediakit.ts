import { SITE_NAME } from '@wi/shared';
import crypto from 'crypto';
import OAuth from 'oauth-1.0a';
import { config } from './config';
import { call, chunks, WikiError } from './http';
import { authedCall, csrfToken, oauthEnv, type Token } from './auth';
import { pageChanged, pmap } from './cache';
import { readPage } from './pages';
import { NS, splitTitle, type SiteInfo } from './sites';

export const MEDIA_COMMONS = 'commonswiki';
export const MEDIA_CHUNK = 4 * 1024 * 1024;
export const MEDIA_CHUNK_OVER = 5 * 1024 * 1024;

export const isCommons = (site: SiteInfo) => site.dbname === MEDIA_COMMONS;

export interface FreeLicense { key: string; commons: string; self: boolean; pd: boolean }

export const FREE_LICENSES: FreeLicense[] = [
  { key: 'cc-by-sa-4.0', commons: 'Cc-by-sa-4.0', self: true, pd: false },
  { key: 'cc-by-4.0', commons: 'Cc-by-4.0', self: true, pd: false },
  { key: 'cc0', commons: 'Cc-zero', self: true, pd: false },
  { key: 'pd-self', commons: 'PD-self', self: false, pd: true },
  { key: 'pd-old', commons: 'PD-old-70', self: false, pd: true },
  { key: 'pd-us', commons: 'PD-US-expired', self: false, pd: true },
  { key: 'pd-textlogo', commons: 'PD-textlogo', self: false, pd: true },
  { key: 'pd-shape', commons: 'PD-shape', self: false, pd: true },
];

export const licenseByKey = (key: string) => FREE_LICENSES.find((l) => l.key === key) || null;

const WD_TEMPLATES = ['Information', 'NowCommons', ...FREE_LICENSES.map((l) => l.commons)];
const localCache = new Map<string, { at: number; value: Promise<Map<string, string>> }>();

export function commonsTemplatesOn(site: SiteInfo): Promise<Map<string, string>> {
  const hit = localCache.get(site.dbname);
  if (hit && Date.now() - hit.at < 24 * 3600_000) return hit.value;
  const value = (async () => {
    const out = new Map<string, string>();
    if (isCommons(site)) {
      for (const n of WD_TEMPLATES) out.set(n, n);
      return out;
    }
    const d = await call(config.wikidataApi, {
      action: 'wbgetentities', sites: MEDIA_COMMONS, titles: WD_TEMPLATES.map((n) => `Template:${n}`).join('|'), props: 'sitelinks', sitefilter: `${MEDIA_COMMONS}|${site.dbname}`,
    });
    for (const e of Object.values<any>(d.entities || {})) {
      const from = e?.sitelinks?.[MEDIA_COMMONS]?.title;
      const to = e?.sitelinks?.[site.dbname]?.title;
      if (typeof from === 'string' && typeof to === 'string') out.set(from.replace(/^Template:/, ''), splitTitle(site, to).rest);
    }
    return out;
  })();
  localCache.set(site.dbname, { at: Date.now(), value });
  value.catch(() => localCache.delete(site.dbname));
  return value;
}

export interface WikiLicenses { commons: boolean; information: string | null; nowCommons: string | null; licenses: (FreeLicense & { local: string | null })[] }

export async function wikiLicenses(site: SiteInfo): Promise<WikiLicenses> {
  const m = await commonsTemplatesOn(site).catch(() => new Map<string, string>());
  return {
    commons: isCommons(site),
    information: m.get('Information') || null,
    nowCommons: m.get('NowCommons') || null,
    licenses: FREE_LICENSES.map((l) => ({ ...l, local: m.get(l.commons) || null })),
  };
}

export interface MediaAccess {
  username: string | null;
  blocked: boolean;
  can: { upload: boolean; reupload: boolean; reuploadOwn: boolean; movefile: boolean; move: boolean };
  account: { upload: boolean; reupload: boolean; movefile: boolean } | null;
  missingGrant: boolean;
}

export async function mediaAccess(site: SiteInfo, token: Token): Promise<MediaAccess> {
  const d = await authedCall(site.api, { action: 'query', meta: 'userinfo', uiprop: 'rights|blockinfo' }, token);
  const u = d.query?.userinfo || {};
  const rights = new Set<string>(u.rights || []);
  const can = { upload: rights.has('upload'), reupload: rights.has('reupload'), reuploadOwn: rights.has('reupload-own'), movefile: rights.has('movefile'), move: rights.has('move') };
  const username = u.anon !== undefined || !u.id ? null : String(u.name);
  let account: MediaAccess['account'] = null;
  if (username) {
    const a = await call(site.api, { action: 'query', list: 'users', ususers: username, usprop: 'rights' }).catch(() => null);
    const r = new Set<string>(a?.query?.users?.[0]?.rights || []);
    if (r.size) account = { upload: r.has('upload'), reupload: r.has('reupload'), movefile: r.has('movefile') };
  }
  const missingGrant = !!account && ((account.upload && !can.upload) || (account.movefile && !can.movefile) || (account.reupload && !can.reupload));
  return { username, blocked: !!u.blockid, can, account, missingGrant };
}

const extCache = new Map<string, Promise<Set<string>>>();

export function uploadExtensions(site: SiteInfo): Promise<Set<string>> {
  let p = extCache.get(site.dbname);
  if (!p) {
    p = call(site.api, { action: 'query', meta: 'siteinfo', siprop: 'fileextensions' }).then((d) => new Set<string>((d.query?.fileextensions || []).map((e: any) => String(e.ext).toLowerCase())));
    p.catch(() => extCache.delete(site.dbname));
    extCache.set(site.dbname, p);
  }
  return p;
}

export function cleanMediaName(site: SiteInfo, input: string): string {
  let name = input.replace(/_/g, ' ').trim();
  const sp = splitTitle(site, name);
  if (sp.ns === NS.file) name = sp.rest;
  name = name.replace(/\s+/g, ' ').trim();
  if (!name) throw new WikiError('badfilename', 'Give a file name.');
  if (/[#<>[\]|{}/:\\\u0000-\u001f\u007f]/.test(name)) throw new WikiError('badfilename', 'The file name has characters that are not allowed: # < > [ ] | { } / : \\');
  if (Buffer.byteLength(name) > 240) throw new WikiError('badfilename', 'The file name is too long.');
  if (!/\.[a-z0-9]{2,5}$/i.test(name)) throw new WikiError('badfilename', 'The file name needs an extension like .jpg.');
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export const extOf = (name: string) => (name.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();

export interface NameStatus { name: string; exists: boolean; shared: boolean; url: string | null }

export async function nameStatus(site: SiteInfo, names: string[]): Promise<NameStatus[]> {
  const out = new Map<string, NameStatus>();
  for (const part of chunks(names, 50)) {
    const d = await call(site.api, { action: 'query', titles: part.map((n) => `File:${n}`).join('|'), prop: 'imageinfo', iiprop: 'url' });
    const norm = new Map<string, string>((d.query?.normalized || []).map((x: any) => [x.to, x.from]));
    for (const p of d.query?.pages || []) {
      const t = String(p.title);
      const orig = (norm.get(t) || t).replace(/^File:/, '');
      const exists = !p.missing || !!p.known;
      out.set(orig, { name: splitTitle(site, t).rest, exists, shared: p.imagerepository === 'shared', url: p.imageinfo?.[0]?.descriptionurl || null });
    }
  }
  return names.map((n) => out.get(n) || { name: n, exists: false, shared: false, url: null });
}

export async function findBySha1(site: SiteInfo, sha1s: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  await pmap([...new Set(sha1s.filter((s) => /^[0-9a-f]{40}$/.test(s)))], 4, async (sha1) => {
    const d = await call(site.api, { action: 'query', list: 'allimages', aisha1: sha1, ailimit: 10 });
    const found = (d.query?.allimages || []).map((x: any) => String(x.name).replace(/_/g, ' '));
    if (found.length) out.set(sha1, found);
  });
  return out;
}

function oauth1Header(url: string, token: { key: string; secret: string }): Record<string, string> {
  const s = new OAuth({
    consumer: { key: oauthEnv.key, secret: oauthEnv.secret },
    signature_method: 'HMAC-SHA1',
    hash_function: (base, key) => crypto.createHmac('sha1', key).update(base).digest('base64'),
  });
  return s.toHeader(s.authorize({ url, method: 'POST' }, token)) as unknown as Record<string, string>;
}

export interface MediaBlob { data: Uint8Array; name: string; mime: string; field: 'file' | 'chunk' }

export async function multipartCall(apiUrl: string, token: Token, fields: Record<string, string | number | boolean | undefined>, blob?: MediaBlob): Promise<any> {
  const form = new FormData();
  for (const [k, v] of Object.entries({ format: 'json', formatversion: 2, ...fields } as Record<string, string | number | boolean | undefined>)) {
    if (v === undefined || v === false) continue;
    form.append(k, v === true ? '1' : String(v));
  }
  if (blob) form.append(blob.field, new Blob([blob.data as Uint8Array<ArrayBuffer>], { type: blob.mime || 'application/octet-stream' }), blob.name);
  const headers: Record<string, string> = { 'User-Agent': config.userAgent, 'Api-User-Agent': config.userAgent };
  if (token.v === 2) headers.Authorization = `Bearer ${token.accessToken}`;
  else Object.assign(headers, oauth1Header(apiUrl, token));
  const res = await fetch(apiUrl, { method: 'POST', headers, body: form, signal: AbortSignal.timeout(600_000) });
  const data = (await res.json().catch(() => null)) as any;
  if (!data) throw new WikiError('http', `${new URL(apiUrl).host}: HTTP ${res.status}`);
  if (data.error) throw new WikiError(data.error.code, data.error.info || data.error.code);
  return data;
}

export interface ChunkInput { filename: string; filesize: number; offset: number; chunk: Uint8Array; filekey?: string; csrf?: string }
export interface ChunkResult { result: 'Continue' | 'Success'; filekey: string; offset: number }

export async function uploadChunk(apiUrl: string, token: Token, input: ChunkInput): Promise<ChunkResult> {
  const csrf = input.csrf || (await csrfToken(apiUrl, token));
  const d = await multipartCall(apiUrl, token, {
    action: 'upload', stash: true, filename: input.filename, filesize: input.filesize, offset: input.offset, filekey: input.filekey, ignorewarnings: true, token: csrf,
  }, { data: input.chunk, name: input.filename, mime: 'application/octet-stream', field: 'chunk' });
  const up = d.upload || {};
  if (up.result !== 'Continue' && up.result !== 'Success') throw new WikiError('chunkfailed', up.result ? `Chunk result: ${up.result}` : 'The chunk was not accepted.');
  if (!up.filekey) throw new WikiError('chunkfailed', 'The wiki did not return a file key.');
  return { result: up.result, filekey: String(up.filekey), offset: Number(up.offset) || input.offset + input.chunk.length };
}

export interface CommitInput { filename: string; text: string; comment: string; filekey?: string; data?: Uint8Array; mime?: string; ignorewarnings?: boolean }
export interface UploadWarning { code: string; detail: string[] }
export interface CommitResult { result: 'Success' | 'Warning'; filename: string; warnings: UploadWarning[]; filekey: string | null; url: string | null; descriptionUrl: string | null }

const detailOf = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).slice(0, 10) : typeof v === 'string' ? [v] : v && typeof v === 'object' ? [JSON.stringify(v).slice(0, 300)] : []);

export async function commitUpload(apiUrl: string, token: Token, input: CommitInput): Promise<CommitResult> {
  if (!input.filekey && !input.data) throw new WikiError('nofile', 'Send the file.');
  const csrf = await csrfToken(apiUrl, token);
  const d = await multipartCall(apiUrl, token, {
    action: 'upload', filename: input.filename, text: input.text, comment: input.comment, filekey: input.filekey, ignorewarnings: !!input.ignorewarnings, assert: 'user', token: csrf,
  }, input.filekey ? undefined : { data: input.data!, name: input.filename, mime: input.mime || 'application/octet-stream', field: 'file' });
  const up = d.upload || {};
  const filename = String(up.filename || input.filename);
  if (up.result === 'Success') {
    pageChanged(apiUrl, `File:${filename}`);
    return { result: 'Success', filename, warnings: [], filekey: null, url: up.imageinfo?.url || null, descriptionUrl: up.imageinfo?.descriptionurl || null };
  }
  if (up.result === 'Warning') {
    const warnings = Object.entries(up.warnings || {}).map(([code, v]) => ({ code, detail: detailOf(v) }));
    return { result: 'Warning', filename, warnings, filekey: up.filekey ? String(up.filekey) : input.filekey || null, url: null, descriptionUrl: null };
  }
  throw new WikiError('uploadfailed', up.result ? `Upload result: ${up.result}` : 'The upload failed.');
}

export async function uploadBytes(apiUrl: string, token: Token, input: { filename: string; data: Uint8Array; mime: string; text: string; comment: string; ignorewarnings?: boolean }): Promise<CommitResult> {
  if (input.data.length <= MEDIA_CHUNK_OVER) return commitUpload(apiUrl, token, input);
  const csrf = await csrfToken(apiUrl, token);
  let filekey: string | undefined;
  let offset = 0;
  while (offset < input.data.length) {
    const chunk = input.data.subarray(offset, offset + MEDIA_CHUNK);
    const r = await uploadChunk(apiUrl, token, { filename: input.filename, filesize: input.data.length, offset, chunk, filekey, csrf });
    filekey = r.filekey;
    offset = r.result === 'Success' ? input.data.length : r.offset;
  }
  return commitUpload(apiUrl, token, { filename: input.filename, text: input.text, comment: input.comment, filekey, ignorewarnings: input.ignorewarnings });
}

const field = (v: string) => splitPipes(v).join('{{!}}').trim();
const SAFE_LANG = /^[a-z]{2,3}(-[a-z0-9]+)*$/;

export interface InfoInput {
  commons: boolean;
  template: string | null;
  descriptions: { lang: string; text: string }[];
  date: string;
  source: string;
  author: string;
  permission?: string;
  licenses: string[];
  categories: string[];
  categoryPrefix: string;
  extra?: string;
}

export function informationText(p: InfoInput): string {
  const descs = p.descriptions.filter((d) => d.text.trim());
  const desc = p.commons
    ? descs.map((d) => (SAFE_LANG.test(d.lang) ? `{{${d.lang}|1=${field(d.text)}}}` : field(d.text))).join('\n')
    : descs.map((d) => field(d.text)).join('\n\n');
  const lines: string[] = ['== {{int:filedesc}} =='];
  if (p.template) {
    lines.push(`{{${p.template}`, ` |description = ${desc}`, ` |date = ${field(p.date)}`, ` |source = ${field(p.source)}`, ` |author = ${field(p.author)}`);
    if (p.permission) lines.push(` |permission = ${field(p.permission)}`);
    lines.push('}}');
  } else {
    if (desc) lines.push(desc, '');
    if (p.date) lines.push(`* {{int:filehist-datetime}}: ${p.date}`);
    if (p.source) lines.push(`* {{int:wm-license-information-source}}: ${p.source}`);
    if (p.author) lines.push(`* {{int:wm-license-information-author}}: ${p.author}`);
    if (p.permission) lines.push(`* {{int:wm-license-information-permission}}: ${p.permission}`);
  }
  const lic = p.licenses.map((l) => l.trim()).filter(Boolean);
  if (lic.length) lines.push('', '== {{int:license-header}} ==', ...lic.map((l) => (l.startsWith('{{') ? l : `{{${l}}}`)));
  if (p.extra?.trim()) lines.push('', p.extra.trim());
  const cats = [...new Set(p.categories.map((c) => c.replace(/_/g, ' ').trim()).filter(Boolean))];
  if (cats.length) lines.push('', ...cats.map((c) => `[[${p.categoryPrefix}:${c.replace(new RegExp(`^(${p.categoryPrefix}|Category)\\s*:`, 'i'), '')}]]`));
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

export function licenseFor(site: SiteInfo, key: string, own: boolean, local: Map<string, string>, userMap: Record<string, string> = {}): string {
  const l = licenseByKey(key);
  if (!l) throw new WikiError('badlicense', 'Choose a free license.');
  if (isCommons(site)) return own && l.self ? `{{self|${l.commons.toLowerCase()}}}` : `{{${l.commons}}}`;
  const name = userMap[l.key]?.trim() || local.get(l.commons);
  if (!name) throw new WikiError('nolocallicense', `This wiki has no template for ${l.commons}. Map it to a local template first.`);
  if (/[{}[\]<>|]/.test(name)) throw new WikiError('badlicense', 'A license template name has characters that are not allowed.');
  return `{{${name}}}`;
}

export interface SdcInput { captions: Record<string, string>; depicts: string[] }

export async function setStructuredData(site: SiteInfo, token: Token, fileTitle: string, input: SdcInput): Promise<{ mid: string }> {
  const d = await call(site.api, { action: 'query', titles: fileTitle, prop: 'info' });
  const page = d.query?.pages?.[0];
  if (!page || page.missing || !page.pageid) throw new WikiError('missingtitle', `${fileTitle} does not exist.`);
  const mid = `M${page.pageid}`;
  const labels: Record<string, { language: string; value: string }> = {};
  for (const [lang, v] of Object.entries(input.captions)) {
    const value = v.replace(/\s+/g, ' ').trim().slice(0, 250);
    if (value && SAFE_LANG.test(lang)) labels[lang] = { language: lang, value };
  }
  const claims = [...new Set(input.depicts.filter((q) => /^Q[1-9]\d*$/.test(q)))].map((q) => ({
    type: 'statement', rank: 'normal',
    mainsnak: { snaktype: 'value', property: 'P180', datavalue: { type: 'wikibase-entityid', value: { 'entity-type': 'item', 'numeric-id': Number(q.slice(1)), id: q } } },
  }));
  if (!Object.keys(labels).length && !claims.length) return { mid };
  const csrf = await csrfToken(site.api, token);
  await authedCall(site.api, { action: 'wbeditentity', id: mid, data: JSON.stringify({ labels, claims }), summary: `Captions and depicts · ${SITE_NAME}`, token: csrf, assert: 'user' }, token, true);
  return { mid };
}

export interface WdHit { id: string; label: string; description: string }

export async function searchItems(q: string, lang: string): Promise<WdHit[]> {
  const query = q.trim();
  if (!query) return [];
  const l = SAFE_LANG.test(lang) ? lang : 'en';
  const d = await call(config.wikidataApi, { action: 'wbsearchentities', search: query, language: l, uselang: l, type: 'item', limit: 10 });
  return (d.search || []).map((x: any) => ({ id: String(x.id), label: String(x.label || x.id), description: String(x.description || '') }));
}

export interface SourceFileVersion { timestamp: string; user: string; comment: string; url: string; size: number; width: number; height: number; sha1: string; mime: string }
export interface LicenseVerdict { ok: boolean; template: string | null; reason: 'free' | 'mapped' | 'nonfree' | 'unknown' | 'pd-unclear'; detected: string }
export interface SourceFile {
  title: string;
  name: string;
  exists: boolean;
  local: boolean;
  thumb: string | null;
  descriptionUrl: string | null;
  versions: SourceFileVersion[];
  text: string;
  revid: number | null;
  templates: string[];
  fields: { description: string; date: string; source: string; author: string; permission: string };
  license: LicenseVerdict;
}

interface TplCall { name: string; params: Record<string, string>; start: number; end: number }

export function topTemplates(text: string): TplCall[] {
  const out: TplCall[] = [];
  let i = 0;
  while ((i = text.indexOf('{{', i)) !== -1) {
    if (text[i + 2] === '{') { i += 3; continue; }
    const end = matchClose(text, i);
    if (end === -1) break;
    const inner = text.slice(i + 2, end - 2);
    const parts = splitPipes(inner);
    const name = (parts.shift() || '').trim();
    const params: Record<string, string> = {};
    let n = 1;
    for (const p of parts) {
      const eq = p.indexOf('=');
      if (eq > 0 && !/[{[]/.test(p.slice(0, eq))) params[p.slice(0, eq).trim().toLowerCase()] = p.slice(eq + 1).trim();
      else params[String(n++)] = p.trim();
    }
    out.push({ name, params, start: i, end });
    i = end;
  }
  return out;
}

function matchClose(text: string, start: number): number {
  let depth = 0;
  for (let i = start; i < text.length - 1; i++) {
    if (text[i] === '{' && text[i + 1] === '{') { depth++; i++; }
    else if (text[i] === '}' && text[i + 1] === '}') { depth--; i++; if (!depth) return i + 1; }
  }
  return -1;
}

function splitPipes(s: string): string[] {
  const out: string[] = [];
  let cur = '';
  let curly = 0;
  let square = 0;
  for (let i = 0; i < s.length; i++) {
    const two = s.slice(i, i + 2);
    if (two === '{{') { curly++; cur += two; i++; continue; }
    if (two === '}}' && curly) { curly--; cur += two; i++; continue; }
    if (two === '[[') { square++; cur += two; i++; continue; }
    if (two === ']]' && square) { square--; cur += two; i++; continue; }
    if (s[i] === '|' && !curly && !square) { out.push(cur); cur = ''; continue; }
    cur += s[i];
  }
  out.push(cur);
  return out;
}

const stripHtml = (s: string) => s.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, ' ').trim();

export function infoFields(text: string): SourceFile['fields'] {
  const blank = { description: '', date: '', source: '', author: '', permission: '' };
  const tpl = topTemplates(text).find((t) => 'description' in t.params && ('author' in t.params || 'source' in t.params || 'date' in t.params));
  if (tpl) {
    const p = tpl.params;
    return { description: p.description || '', date: p.date || '', source: p.source || '', author: p.author || '', permission: p.permission || '' };
  }
  const body = text.replace(/\{\{[\s\S]*?\}\}/g, '').replace(/\[\[[^\]]*:[^\]]*\]\]/g, '').replace(/^=+.*=+\s*$/gm, '').trim();
  return { ...blank, description: body.split(/\n\s*\n/)[0]?.trim() || '' };
}

export function commonsLicenseOf(code: string): string | null {
  const c = code.trim().toLowerCase();
  const cc = c.match(/^cc-(by(?:-sa)?)-(\d\.\d)((?:-[a-z]{2,3})?)$/);
  if (cc) return `Cc-${cc[1]}-${cc[2]}${cc[3]}`;
  if (c === 'cc0' || c === 'cc-zero' || c === 'cc0-1.0') return 'Cc-zero';
  if (c === 'gfdl' || c === 'gfdl-1.2' || c === 'gfdl-1.3') return 'GFDL';
  return null;
}

export function licenseVerdict(meta: Record<string, string>, templates: string[], userMap: Record<string, string>): LicenseVerdict {
  const nonFree = /^(true|1)$/i.test(meta.NonFree || '');
  const detected = meta.LicenseShortName || meta.License || '';
  if (nonFree) return { ok: false, template: null, reason: 'nonfree', detected };
  const norm = (s: string) => s.replace(/_/g, ' ').trim().toLowerCase();
  const map = new Map(Object.entries(userMap).map(([k, v]) => [norm(k), v.trim()]));
  for (const t of templates) {
    const m = map.get(norm(t));
    if (m && !/[{}[\]<>|]/.test(m)) return { ok: true, template: m, reason: 'mapped', detected: detected || t };
  }
  const code = (meta.License || '').trim();
  if (!code) return { ok: false, template: null, reason: 'unknown', detected };
  if (/^pd/i.test(code)) return { ok: false, template: null, reason: 'pd-unclear', detected };
  const tpl = commonsLicenseOf(code);
  return tpl ? { ok: true, template: tpl, reason: 'free', detected } : { ok: false, template: null, reason: 'unknown', detected };
}

const metaValue = (v: any): string => (v && typeof v.value === 'string' ? v.value : '');

export async function sourceFiles(site: SiteInfo, titles: string[], userMap: Record<string, string> = {}): Promise<SourceFile[]> {
  const out: SourceFile[] = [];
  for (const title of titles.slice(0, 50)) {
    const d = await call(site.api, {
      action: 'query', titles: title, prop: 'imageinfo|templates|revisions', iiprop: 'timestamp|user|comment|url|size|sha1|mime|extmetadata', iilimit: 50, iiurlwidth: 160,
      iiextmetadatafilter: 'License|LicenseShortName|NonFree|ImageDescription|Artist|DateTimeOriginal|Credit', tlnamespace: NS.template, tllimit: 'max', rvprop: 'content|ids', rvslots: 'main',
    });
    const p = d.query?.pages?.[0] || {};
    const ii: any[] = p.imageinfo || [];
    const name = splitTitle(site, String(p.title || title)).rest;
    const text = p.revisions?.[0]?.slots?.main?.content || '';
    const templates = (p.templates || []).map((t: any) => splitTitle(site, String(t.title)).rest);
    const meta: Record<string, string> = {};
    for (const [k, v] of Object.entries(ii[0]?.extmetadata || {})) meta[k] = metaValue(v);
    const fields = infoFields(text);
    if (!fields.description && meta.ImageDescription) fields.description = stripHtml(meta.ImageDescription);
    if (!fields.author && meta.Artist) fields.author = stripHtml(meta.Artist);
    if (!fields.date && meta.DateTimeOriginal) fields.date = stripHtml(meta.DateTimeOriginal);
    const versions: SourceFileVersion[] = ii.map((v) => ({
      timestamp: String(v.timestamp || ''), user: String(v.user || ''), comment: String(v.comment || ''), url: String(v.url || ''),
      size: Number(v.size) || 0, width: Number(v.width) || 0, height: Number(v.height) || 0, sha1: String(v.sha1 || ''), mime: String(v.mime || ''),
    })).filter((v) => v.url).reverse();
    out.push({
      title: String(p.title || title), name, exists: !p.missing || !!p.known, local: p.imagerepository === 'local',
      thumb: ii[0]?.thumburl || null, descriptionUrl: ii[0]?.descriptionurl || null,
      versions, text, revid: p.revisions?.[0]?.revid ?? null, templates, fields,
      license: p.imagerepository === 'local' ? licenseVerdict(meta, templates, userMap) : { ok: false, template: null, reason: 'unknown', detected: '' },
    });
  }
  return out;
}

export async function listSourceFiles(site: SiteInfo, mode: 'file' | 'category' | 'page', value: string, limit = 200): Promise<string[]> {
  const v = value.replace(/_/g, ' ').trim();
  if (!v) return [];
  if (mode === 'file') {
    const sp = splitTitle(site, v);
    return [sp.ns === NS.file ? v : `File:${v}`];
  }
  if (mode === 'category') {
    const sp = splitTitle(site, v);
    const cat = sp.ns === NS.category ? v : `Category:${v}`;
    const d = await call(site.api, { action: 'query', list: 'categorymembers', cmtitle: cat, cmtype: 'file', cmlimit: Math.min(500, limit) });
    return (d.query?.categorymembers || []).map((m: any) => String(m.title)).slice(0, limit);
  }
  const d = await call(site.api, { action: 'query', titles: v, prop: 'images', imlimit: 'max' });
  return (d.query?.pages?.[0]?.images || []).map((m: any) => String(m.title)).slice(0, limit);
}

const hostOf = (site: SiteInfo) => site.server.replace(/^(https?:)?\/\//, '');
const nowiki = (s: string) => (s ? `<nowiki>${s.replace(/<\/?nowiki>/gi, '')}</nowiki>` : '');
const prettySize = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function uploadLog(source: SiteInfo, target: SiteInfo, file: SourceFile): string {
  const host = hostOf(source);
  const user = (u: string) => (u ? `[https://${host}/wiki/User:${encodeURIComponent(u.replace(/ /g, '_'))} ${u}]` : '');
  const rows = [...file.versions].reverse().map((v) => `|-\n| ${v.timestamp.replace('T', ' ').replace('Z', '')} || ${v.width && v.height ? `${v.width} × ${v.height} ` : ''}(${prettySize(v.size)}) || ${user(v.user)} || ${nowiki(v.comment)}`);
  const head = isCommons(target) ? '== {{Original upload log}} ==' : '== {{int:filehist}} ==';
  return [head, `[https://${host}/wiki/${encodeURIComponent(file.title.replace(/ /g, '_')).replace(/%3A/gi, ':')} ${file.title}]`, '{| class="wikitable"', '! {{int:filehist-datetime}} !! {{int:filehist-dimensions}} !! {{int:filehist-user}} !! {{int:filehist-comment}}', ...rows, '|}'].join('\n');
}

export interface TransferTextInput {
  source: SiteInfo;
  target: SiteInfo;
  file: SourceFile;
  information: string | null;
  translated?: { lang: string; text: string } | null;
  categories: string[];
  categoryPrefix: string;
}

export function transferText(p: TransferTextInput): string {
  const f = p.file;
  const own = unwrapLang(f.fields.description);
  const descs = [{ lang: own.lang || p.source.lang, text: own.text }];
  if (p.translated?.text.trim() && p.translated.lang !== p.source.lang) descs.push(p.translated);
  const host = hostOf(p.source);
  const original = f.fields.source.trim();
  const transferred = isCommons(p.target) ? `{{Transferred from|${host.replace(/\.org$/, '')}}}` : `[https://${host}/wiki/${encodeURIComponent(f.title.replace(/ /g, '_')).replace(/%3A/gi, ':')} ${host}]`;
  const firstUser = f.versions[0]?.user || '';
  const author = f.fields.author.trim() || (firstUser ? `[https://${host}/wiki/User:${encodeURIComponent(firstUser.replace(/ /g, '_'))} ${firstUser}]` : '');
  const date = f.fields.date.trim() || (f.versions[0]?.timestamp || '').slice(0, 10);
  return informationText({
    commons: isCommons(p.target),
    template: isCommons(p.target) ? 'Information' : p.information,
    descriptions: descs,
    date,
    source: original ? `${original}\n${transferred}` : transferred,
    author,
    permission: f.fields.permission,
    licenses: f.license.template ? [f.license.template] : [],
    categories: p.categories,
    categoryPrefix: p.categoryPrefix,
    extra: uploadLog(p.source, p.target, f),
  });
}

export async function downloadFile(url: string, maxBytes = 1024 * 1024 * 1024): Promise<Uint8Array> {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !/(^|\.)(wikimedia|wikipedia|wiktionary|wikisource|wikibooks|wikiquote|wikinews|wikiversity|wikivoyage|wikidata|mediawiki)\.org$/.test(u.hostname)) {
    throw new WikiError('badurl', 'Files can only be copied from Wikimedia servers.');
  }
  const res = await fetch(url, { headers: { 'User-Agent': config.userAgent }, signal: AbortSignal.timeout(600_000) });
  if (!res.ok) throw new WikiError('http', `${u.host}: HTTP ${res.status}`);
  const len = Number(res.headers.get('content-length')) || 0;
  if (len > maxBytes) throw new WikiError('toolarge', 'The file is too large to copy.');
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.length > maxBytes) throw new WikiError('toolarge', 'The file is too large to copy.');
  return buf;
}

export interface TransferStep { timestamp: string; result: 'uploaded' | 'warning'; warnings: UploadWarning[] }

export async function transferVersions(target: SiteInfo, token: Token, file: SourceFile, filename: string, text: string, comment: (v: SourceFileVersion, first: boolean) => string, ignoreFirstWarnings = false, fetchBytes = downloadFile): Promise<{ filename: string; steps: TransferStep[]; url: string | null }> {
  if (!file.versions.length) throw new WikiError('noversions', 'The file has no versions to copy.');
  const steps: TransferStep[] = [];
  let name = filename;
  let url: string | null = null;
  for (let i = 0; i < file.versions.length; i++) {
    const v = file.versions[i];
    const data = await fetchBytes(v.url);
    const r = await uploadBytes(target.api, token, { filename: name, data, mime: v.mime, text, comment: comment(v, i === 0), ignorewarnings: i > 0 || ignoreFirstWarnings });
    if (r.result === 'Warning') {
      steps.push({ timestamp: v.timestamp, result: 'warning', warnings: r.warnings });
      return { filename: name, steps, url };
    }
    name = r.filename;
    url = r.descriptionUrl;
    steps.push({ timestamp: v.timestamp, result: 'uploaded', warnings: [] });
  }
  return { filename: name, steps, url };
}

export interface NowCommonsPlan { template: string | null; title: string; revid: number; oldText: string; text: string; already: boolean }

export async function planNowCommons(source: SiteInfo, title: string, commonsName: string, templateOverride?: string): Promise<NowCommonsPlan> {
  const page = await readPage(source, title);
  if (!page) throw new WikiError('missingtitle', `${title} does not exist.`);
  const tpl = templateOverride?.trim() || (await commonsTemplatesOn(source).catch(() => new Map<string, string>())).get('NowCommons') || null;
  if (!tpl) return { template: null, title: page.title, revid: page.revid, oldText: page.text, text: page.text, already: false };
  if (/[{}[\]<>|]/.test(tpl)) throw new WikiError('badtemplate', 'The template name has characters that are not allowed.');
  const esc = tpl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '[ _]');
  const already = new RegExp(`\\{\\{\\s*(${esc}|NowCommons)\\s*[|}]`, 'i').test(page.text);
  const text = already ? page.text : `{{${tpl}|File:${commonsName}}}\n${page.text}`;
  return { template: tpl, title: page.title, revid: page.revid, oldText: page.text, text, already };
}

export interface FileMoveCheck { from: NameStatus; to: NameStatus; sameExt: boolean; problems: string[] }

export async function checkMove(site: SiteInfo, from: string, to: string): Promise<FileMoveCheck> {
  const a = cleanMediaName(site, from);
  const b = cleanMediaName(site, to);
  const [fs, ts] = await nameStatus(site, [a, b]);
  const sameExt = extOf(a) === extOf(b) || (['jpg', 'jpeg'].includes(extOf(a)) && ['jpg', 'jpeg'].includes(extOf(b)));
  const problems: string[] = [];
  if (!fs.exists) problems.push('missing');
  else if (fs.shared) problems.push('shared');
  if (ts.exists) problems.push(ts.shared ? 'target-shared' : 'target-exists');
  if (!sameExt) problems.push('extension');
  if (a === b) problems.push('same');
  return { from: fs, to: ts, sameExt, problems };
}

export async function moveFile(site: SiteInfo, token: Token, input: { from: string; to: string; reason: string; redirect: boolean; moveTalk: boolean }): Promise<{ from: string; to: string; redirect: boolean }> {
  const csrf = await csrfToken(site.api, token);
  const d = await authedCall(site.api, {
    action: 'move', from: `File:${input.from}`, to: `File:${input.to}`, reason: input.reason, noredirect: !input.redirect, movetalk: input.moveTalk, assert: 'user', token: csrf,
  }, token, true);
  const m = d.move || {};
  pageChanged(site.api, `File:${input.from}`);
  pageChanged(site.api, `File:${input.to}`);
  return { from: String(m.from || input.from), to: String(m.to || input.to), redirect: m.redirectcreated !== undefined ? !!m.redirectcreated : input.redirect };
}

export function unwrapLang(text: string): { lang: string | null; text: string } {
  const s = text.trim();
  const tpls = topTemplates(s);
  if (tpls.length === 1 && tpls[0].start === 0 && tpls[0].end === s.length && SAFE_LANG.test(tpls[0].name.trim()) && tpls[0].params['1'] !== undefined) {
    return { lang: tpls[0].name.trim(), text: tpls[0].params['1'] };
  }
  return { lang: null, text: s };
}
