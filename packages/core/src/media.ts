import crypto from 'crypto';
import OAuth from 'oauth-1.0a';
import { config } from './config';
import { call, WikiError } from './http';
import { authedCall, csrfToken, oauthEnv, type Token } from './auth';
import { pageChanged } from './cache';
import type { SiteInfo } from './sites';

export interface FileHit { title: string; name: string; thumb: string | null; url: string | null; descriptionUrl: string | null; mime: string; size: number; width: number; height: number }

export async function searchFiles(site: SiteInfo, q: string, limit = 24): Promise<FileHit[]> {
  const query = q.trim();
  if (!query) return [];
  const n = Math.max(1, Math.min(50, Math.floor(limit) || 24));
  const d = await call(site.api, {
    action: 'query', generator: 'search', gsrsearch: query, gsrnamespace: 6, gsrlimit: n, gsrwhat: 'text',
    prop: 'imageinfo', iiprop: 'url|mime|size', iiurlwidth: 120,
  });
  const pages: any[] = d.query?.pages || [];
  return pages
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .map((p) => {
      const ii = p.imageinfo?.[0] || {};
      const title = String(p.title);
      return {
        title,
        name: title.slice(title.indexOf(':') + 1),
        thumb: ii.thumburl || null,
        url: ii.url || null,
        descriptionUrl: ii.descriptionurl || null,
        mime: ii.mime || '',
        size: Number(ii.size) || 0,
        width: Number(ii.width) || 0,
        height: Number(ii.height) || 0,
      };
    });
}

const extCache = new Map<string, { at: number; names: Promise<Set<string>> }>();

export function siteExtensions(site: SiteInfo): Promise<Set<string>> {
  const hit = extCache.get(site.api);
  if (hit && Date.now() - hit.at < 24 * 3600_000) return hit.names;
  const names = call(site.api, { action: 'query', meta: 'siteinfo', siprop: 'extensions' }).then(
    (d) => new Set<string>((d.query?.extensions || []).map((e: any) => String(e.name || '').toLowerCase())),
  );
  extCache.set(site.api, { at: Date.now(), names });
  names.catch(() => extCache.delete(site.api));
  return names;
}

export async function hasExtension(site: SiteInfo, name: string | string[]): Promise<boolean> {
  const set = await siteExtensions(site);
  return (Array.isArray(name) ? name : [name]).some((n) => set.has(n.toLowerCase()));
}

export interface UploadRights { canUpload: boolean; reason: 'ok' | 'anon' | 'blocked' | 'noright'; username: string | null }

export async function uploadRights(apiUrl: string, token: Token): Promise<UploadRights> {
  const d = await authedCall(apiUrl, { action: 'query', meta: 'userinfo', uiprop: 'rights|blockinfo' }, token);
  const u = d.query?.userinfo || {};
  if (u.anon !== undefined || !u.id) return { canUpload: false, reason: 'anon', username: null };
  if (u.blockid) return { canUpload: false, reason: 'blocked', username: u.name };
  const rights: string[] = u.rights || [];
  return rights.includes('upload') ? { canUpload: true, reason: 'ok', username: u.name } : { canUpload: false, reason: 'noright', username: u.name };
}

export interface UploadInput { filename: string; data: Uint8Array; mime: string; text: string; comment: string; ignorewarnings?: boolean }
export interface UploadResult { result: 'Success' | 'Warning'; filename: string; warnings: Record<string, unknown>; url: string | null; descriptionUrl: string | null }

function oauth1Header(url: string, token: { key: string; secret: string }): Record<string, string> {
  const s = new OAuth({
    consumer: { key: oauthEnv.key, secret: oauthEnv.secret },
    signature_method: 'HMAC-SHA1',
    hash_function: (base, key) => crypto.createHmac('sha1', key).update(base).digest('base64'),
  });
  return s.toHeader(s.authorize({ url, method: 'POST' }, token)) as unknown as Record<string, string>;
}

export async function uploadFile(apiUrl: string, token: Token, input: UploadInput): Promise<UploadResult> {
  const csrf = await csrfToken(apiUrl, token);
  const form = new FormData();
  const fields: Record<string, string> = {
    action: 'upload', format: 'json', formatversion: '2', filename: input.filename, text: input.text, comment: input.comment, assert: 'user', token: csrf,
  };
  if (input.ignorewarnings) fields.ignorewarnings = '1';
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append('file', new Blob([input.data as Uint8Array<ArrayBuffer>], { type: input.mime || 'application/octet-stream' }), input.filename);
  const headers: Record<string, string> = { 'User-Agent': config.userAgent, 'Api-User-Agent': config.userAgent };
  if (token.v === 2) headers.Authorization = `Bearer ${token.accessToken}`;
  else Object.assign(headers, oauth1Header(apiUrl, token));
  const res = await fetch(apiUrl, { method: 'POST', headers, body: form, signal: AbortSignal.timeout(300_000) });
  const data = (await res.json().catch(() => null)) as any;
  if (!data) throw new WikiError('http', `${new URL(apiUrl).host}: HTTP ${res.status}`);
  if (data.error) throw new WikiError(data.error.code, data.error.info || data.error.code);
  const up = data.upload || {};
  if (up.result === 'Success') {
    pageChanged(apiUrl, `File:${up.filename || input.filename}`);
    return { result: 'Success', filename: up.filename || input.filename, warnings: up.warnings || {}, url: up.imageinfo?.url || null, descriptionUrl: up.imageinfo?.descriptionurl || null };
  }
  if (up.result === 'Warning') return { result: 'Warning', filename: up.filename || input.filename, warnings: up.warnings || {}, url: null, descriptionUrl: null };
  throw new WikiError('uploadfailed', up.result ? `Upload result: ${up.result}` : 'The upload failed.');
}
