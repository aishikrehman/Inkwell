import { authedCall, csrfToken, type Token } from './auth';
import { pageChanged } from './cache';
import { call, WikiError } from './http';
import type { SiteInfo } from './sites';

export type BatchOp = 'edit' | 'move' | 'delete' | 'protect';
export interface BatchProtection { type: string; level: string; expiry: string }
export interface PagePrior { title: string; exists: boolean; revid: number | null; protection: BatchProtection[] }

export interface ReversibleItem {
  op: BatchOp;
  title: string;
  target?: string | null;
  baseRevid?: number | null;
  revid?: number | null;
  created?: boolean;
  protection?: BatchProtection[];
  applied?: string[];
}

export type ReverseStatus = 'done' | 'skipped' | 'conflict';
export interface ReverseResult { status: ReverseStatus; note?: string; revid?: number | null }

const protOf = (list: unknown): BatchProtection[] =>
  Array.isArray(list)
    ? list.filter((p) => p && typeof p.type === 'string' && typeof p.level === 'string').map((p) => ({ type: p.type, level: p.level, expiry: typeof p.expiry === 'string' ? p.expiry : 'infinity' }))
    : [];

export async function pagePrior(site: SiteInfo, title: string): Promise<PagePrior> {
  const d = await call(site.api, { action: 'query', prop: 'info', inprop: 'protection', titles: title });
  const p = d.query?.pages?.[0];
  if (!p || p.invalid !== undefined) return { title, exists: false, revid: null, protection: [] };
  const exists = p.missing === undefined;
  return { title: p.title || title, exists, revid: exists ? p.lastrevid ?? null : null, protection: protOf(p.protection) };
}

export async function batchRights(api: string, token: Token): Promise<Set<string>> {
  const d = await authedCall(api, { action: 'query', meta: 'userinfo', uiprop: 'rights' }, token);
  return new Set<string>(d.query?.userinfo?.rights || []);
}

async function post(api: string, token: Token, params: Record<string, string | number | boolean | undefined>): Promise<any> {
  return authedCall(api, { ...params, assert: 'user', token: await csrfToken(api, token) }, token, true);
}

const protectParams = (list: { type: string; level: string; expiry: string }[]) => ({
  protections: list.map((p) => `${p.type}=${p.level || 'all'}`).join('|'),
  expiry: list.map((p) => p.expiry || 'infinite').join('|'),
});

async function reverseEdit(site: SiteInfo, token: Token, item: ReversibleItem, reason: string, rights: Set<string>): Promise<ReverseResult> {
  if (!item.revid) return { status: 'skipped', note: 'nochange' };
  const d = await authedCall(site.api, { action: 'query', prop: 'revisions', titles: item.title, rvprop: 'ids', rvlimit: 1 }, token);
  const page = d.query?.pages?.[0];
  const latest = page?.revisions?.[0];
  if (!page || page.missing !== undefined || !latest) return { status: 'conflict', note: 'gone' };
  if (latest.revid !== item.revid) return { status: 'conflict', note: 'edited' };
  const base = latest.parentid || 0;
  if (!base) {
    if (!rights.has('delete')) return { status: 'conflict', note: 'created' };
    await post(site.api, token, { action: 'delete', title: page.title, reason });
    pageChanged(site.api, page.title);
    return { status: 'done', note: 'deleted' };
  }
  const old = await authedCall(site.api, { action: 'query', prop: 'revisions', revids: base, rvprop: 'content', rvslots: 'main' }, token);
  const content = old.query?.pages?.[0]?.revisions?.[0]?.slots?.main?.content;
  if (typeof content !== 'string') throw new WikiError('norevision', 'The earlier revision could not be read.');
  const r = await post(site.api, token, { action: 'edit', title: page.title, text: content, summary: reason, baserevid: item.revid, nocreate: true });
  const e = r.edit || {};
  if (e.result !== 'Success') throw new WikiError('editfailed', e.info || 'Edit failed');
  pageChanged(site.api, page.title);
  return { status: 'done', revid: e.newrevid ?? null };
}

async function reverseMove(site: SiteInfo, token: Token, item: ReversibleItem, reason: string, rights: Set<string>): Promise<ReverseResult> {
  if (!item.target) return { status: 'skipped', note: 'notarget' };
  try {
    await post(site.api, token, { action: 'move', from: item.target, to: item.title, reason, movetalk: true, noredirect: rights.has('suppressredirect') || undefined });
  } catch (e) {
    if (e instanceof WikiError && ['articleexists', 'missingtitle', 'nonfilenamespace', 'selfmove'].includes(e.code)) return { status: 'conflict', note: e.code === 'articleexists' ? 'taken' : 'gone' };
    throw e;
  }
  pageChanged(site.api, item.title);
  pageChanged(site.api, item.target);
  return { status: 'done' };
}

async function reverseDelete(site: SiteInfo, token: Token, item: ReversibleItem, reason: string): Promise<ReverseResult> {
  const now = await pagePrior(site, item.title);
  if (now.exists) return { status: 'conflict', note: 'recreated' };
  await post(site.api, token, { action: 'undelete', title: item.title, reason });
  const prot = (item.protection || []).filter((p) => p.type !== 'create');
  if (prot.length) await post(site.api, token, { action: 'protect', title: item.title, reason, ...protectParams(prot) });
  pageChanged(site.api, item.title);
  return { status: 'done' };
}

async function reverseProtect(site: SiteInfo, token: Token, item: ReversibleItem, reason: string): Promise<ReverseResult> {
  const prev = new Map((item.protection || []).map((p) => [p.type, p]));
  const types = [...new Set([...prev.keys(), ...(item.applied || [])])];
  if (!types.length) return { status: 'skipped', note: 'noprotection' };
  await post(site.api, token, { action: 'protect', title: item.title, reason, ...protectParams(types.map((type) => prev.get(type) || { type, level: 'all', expiry: 'infinite' })) });
  return { status: 'done' };
}

export async function reverseBatchItem(site: SiteInfo, token: Token, item: ReversibleItem, reason: string, rights: Set<string>): Promise<ReverseResult> {
  switch (item.op) {
    case 'edit': return reverseEdit(site, token, item, reason, rights);
    case 'move': return reverseMove(site, token, item, reason, rights);
    case 'delete': return reverseDelete(site, token, item, reason);
    case 'protect': return reverseProtect(site, token, item, reason);
    default: return { status: 'skipped', note: 'unknown' };
  }
}

const ROLLBACK: Record<string, string> = { en: 'Rollback of batch #{id}', bn: 'ব্যাচ #{id} পূর্বাবস্থায় ফেরত' };

export function rollbackReason(lang: string, id: number, tail: string): string {
  return (ROLLBACK[lang] || ROLLBACK.en).replace('{id}', String(id)) + tail;
}
