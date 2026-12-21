import crypto from 'crypto';
import { pageChanged } from './cache';
import OAuth from 'oauth-1.0a';
import { config } from './config';
import { call, WikiError, type Params } from './http';

export interface OAuth1Token { v: 1; key: string; secret: string }
export interface OAuth2Token { v: 2; accessToken: string; refreshToken: string | null; expiresAt: number }
export type Token = OAuth1Token | OAuth2Token;
export interface Identity { wikimediaId: number; username: string }

const placeholder = (v: string | undefined) => !v || /^(your_|change|replace)/.test(v);

export const oauthEnv = {
  base: process.env.WIKIMEDIA_OAUTH_BASE_URL || 'https://meta.wikimedia.org/w/index.php',
  key: process.env.WIKIMEDIA_CONSUMER_KEY || '',
  secret: process.env.WIKIMEDIA_CONSUMER_SECRET || '',
  clientId: process.env.WIKIMEDIA_OAUTH2_CLIENT_ID || '',
  clientSecret: process.env.WIKIMEDIA_OAUTH2_CLIENT_SECRET || '',
  callback: process.env.WIKIMEDIA_OAUTH2_CALLBACK_URL || process.env.WIKIMEDIA_CALLBACK_URL || '',
};

export const oauthVersion = (): 0 | 1 | 2 =>
  !placeholder(oauthEnv.clientId) && !placeholder(oauthEnv.clientSecret) ? 2 : !placeholder(oauthEnv.key) && !placeholder(oauthEnv.secret) ? 1 : 0;

const signer = () =>
  new OAuth({
    consumer: { key: oauthEnv.key, secret: oauthEnv.secret },
    signature_method: 'HMAC-SHA1',
    hash_function: (base, key) => crypto.createHmac('sha1', key).update(base).digest('base64'),
  });

const restUrl = (path: string) => oauthEnv.base.replace(/index\.php$/, 'rest.php') + path;

function special(page: string, params: Record<string, string> = {}): string {
  const url = new URL(oauthEnv.base);
  url.searchParams.set('title', `Special:OAuth/${page}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url.toString();
}

async function signedPost(url: string, token?: { key: string; secret: string }): Promise<string> {
  const s = signer();
  const data = s.authorize({ url, method: 'POST' }, token);
  const res = await fetch(url, { method: 'POST', headers: { ...s.toHeader(data), 'User-Agent': config.userAgent }, signal: AbortSignal.timeout(15000) });
  return (await res.text()).trim();
}

function credentials(text: string, step: string): { key: string; secret: string } {
  let params: URLSearchParams;
  try {
    const json = JSON.parse(text);
    if (json.error) throw new WikiError('oauth', `OAuth ${step}: ${json.message || json.error}`);
    params = new URLSearchParams(Object.entries(json).map(([k, v]) => [k, String(v)]));
  } catch (err) {
    if (err instanceof WikiError) throw err;
    params = new URLSearchParams(text);
  }
  const key = params.get('oauth_token');
  const secret = params.get('oauth_token_secret');
  if (!key || !secret) throw new WikiError('oauth', `OAuth ${step} failed.`);
  return { key, secret };
}

export interface LoginStart { url: string; state: Record<string, unknown> }

export async function loginStart(): Promise<LoginStart> {
  const v = oauthVersion();
  if (v === 2) {
    const state = crypto.randomBytes(16).toString('hex');
    const url = new URL(restUrl('/oauth2/authorize'));
    url.search = new URLSearchParams({ response_type: 'code', client_id: oauthEnv.clientId, state, ...(oauthEnv.callback && { redirect_uri: oauthEnv.callback }) }).toString();
    return { url: url.toString(), state: { oauthState: state } };
  }
  if (v === 1) {
    const req = credentials(await signedPost(special('initiate', { format: 'json', oauth_callback: 'oob' })), 'initiate');
    const url = new URL(oauthEnv.base);
    url.pathname = '/wiki/Special:OAuth/authorize';
    url.search = new URLSearchParams({ oauth_token: req.key, oauth_consumer_key: oauthEnv.key }).toString();
    return { url: url.toString(), state: { oauthRequest: req } };
  }
  throw new WikiError('oauth', 'Wikimedia login is not configured.');
}

async function tokenRequest(form: Record<string, string>): Promise<OAuth2Token> {
  const res = await fetch(restUrl('/oauth2/access_token'), {
    method: 'POST',
    headers: { 'User-Agent': config.userAgent, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: oauthEnv.clientId, client_secret: oauthEnv.clientSecret, ...form }).toString(),
    signal: AbortSignal.timeout(15000),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof data.access_token !== 'string') throw new WikiError('oauth', `OAuth token: ${String(data.message || data.error || res.status)}`);
  const exp = Number(data.expires_in);
  return { v: 2, accessToken: data.access_token, refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : null, expiresAt: Number.isFinite(exp) ? Date.now() + exp * 1000 : 0 };
}

export async function loginFinish(state: Record<string, any>, query: Record<string, string | undefined>): Promise<{ identity: Identity; token: Token } | null> {
  if (query.code !== undefined) {
    if (!state.oauthState || query.state !== state.oauthState || !query.code) return null;
    const token = await tokenRequest({ grant_type: 'authorization_code', code: query.code, ...(oauthEnv.callback && { redirect_uri: oauthEnv.callback }) });
    const res = await fetch(restUrl('/oauth2/resource/profile'), { headers: { 'User-Agent': config.userAgent, Authorization: `Bearer ${token.accessToken}` } });
    const p = (await res.json()) as any;
    const id = Number.parseInt(String(p.sub), 10);
    if (!Number.isInteger(id) || !p.username) throw new WikiError('oauth', 'OAuth profile has no user.');
    return { identity: { wikimediaId: id, username: p.username }, token };
  }
  const req = state.oauthRequest as { key: string; secret: string } | undefined;
  if (!req || !query.oauth_verifier || query.oauth_token !== req.key) return null;
  const acc = credentials(await signedPost(special('token', { format: 'json', oauth_verifier: query.oauth_verifier }), req), 'token');
  const token: OAuth1Token = { v: 1, ...acc };
  const who = await authedCall('https://meta.wikimedia.org/w/api.php', { action: 'query', meta: 'userinfo' }, token);
  const u = who.query?.userinfo;
  if (!u || u.anon !== undefined || !u.id) throw new WikiError('oauth', 'OAuth identify failed.');
  return { identity: { wikimediaId: u.id, username: u.name }, token };
}

export async function fresh(token: Token): Promise<Token> {
  if (token.v !== 2 || !token.expiresAt || token.expiresAt - Date.now() > 60_000 || !token.refreshToken) return token;
  return tokenRequest({ grant_type: 'refresh_token', refresh_token: token.refreshToken });
}

export async function authedCall(apiUrl: string, params: Params, token: Token, post = false): Promise<any> {
  if (token.v === 2) return call(apiUrl, params, { post, bearer: token.accessToken });
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries({ format: 'json', formatversion: 2, ...params } as Params)) {
    if (v === undefined || v === false) continue;
    clean[k] = v === true ? '1' : String(v);
  }
  const s = signer();
  const usePost = post || new URLSearchParams(clean).toString().length > 1800;
  const signed = s.authorize({ url: apiUrl, method: usePost ? 'POST' : 'GET', data: clean }, { key: token.key, secret: token.secret });
  const headers = { ...s.toHeader(signed), 'User-Agent': config.userAgent } as Record<string, string>;
  const body = new URLSearchParams(clean);
  const res = usePost
    ? await fetch(apiUrl, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(60_000) })
    : await fetch(`${apiUrl}?${body}`, { headers, signal: AbortSignal.timeout(30_000) });
  const data = (await res.json().catch(() => null)) as any;
  if (!data) throw new WikiError('http', `${new URL(apiUrl).host}: HTTP ${res.status}`);
  if (data.error) throw new WikiError(data.error.code, data.error.info || data.error.code);
  return data;
}

export async function csrfToken(apiUrl: string, token: Token): Promise<string> {
  const d = await authedCall(apiUrl, { action: 'query', meta: 'tokens', type: 'csrf' }, token);
  return d.query.tokens.csrftoken;
}

export interface EditInput { title: string; text?: string; summary: string; baseRevid?: number; createOnly?: boolean; minor?: boolean; undo?: number; undoAfter?: number }

export async function edit(apiUrl: string, token: Token, input: EditInput): Promise<{ revid: number | null; nochange: boolean; title: string }> {
  const csrf = await csrfToken(apiUrl, token);
  const d = await authedCall(apiUrl, {
    action: 'edit',
    title: input.title,
    text: input.undo ? undefined : input.text ?? '',
    undo: input.undo,
    undoafter: input.undo ? input.undoAfter : undefined,
    summary: input.summary,
    minor: input.minor,
    createonly: input.createOnly,
    baserevid: input.baseRevid,
    nocreate: input.baseRevid || input.undo ? true : undefined,
    assert: 'user',
    token: csrf,
  }, token, true);
  const e = d.edit || {};
  if (e.result !== 'Success') throw new WikiError(e.captcha ? 'captcha' : 'editfailed', e.info || 'Edit failed');
  pageChanged(apiUrl, e.title || input.title);
  return { revid: e.newrevid ?? null, nochange: e.nochange !== undefined, title: e.title };
}

export async function setSitelink(token: Token, qid: string, dbname: string, title: string): Promise<void> {
  const api = config.wikidataApi;
  const csrf = await csrfToken(api, token);
  await authedCall(api, { action: 'wbsetsitelink', id: qid, linksite: dbname, linktitle: title, assert: 'user', token: csrf }, token, true);
  pageChanged(api, qid);
}

const KEY = () => crypto.createHash('sha256').update('wi-token:' + (process.env.SESSION_SECRET || '')).digest();

export function seal(value: unknown): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', KEY(), iv);
  const body = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}

export function unseal<T>(sealed: string | null | undefined): T | null {
  if (!sealed) return null;
  try {
    const b = Buffer.from(sealed, 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', KEY(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')) as T;
  } catch {
    return null;
  }
}
