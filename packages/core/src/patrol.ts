import { authedCall, csrfToken, edit, type Token } from './auth';
import { pageChanged, TtlCache } from './cache';
import { config } from './config';
import { call, chunks, WikiError, type Params } from './http';
import { fullTitle, type SiteInfo } from './sites';

export type RcType = 'edit' | 'new' | 'log';
export type UserLevel = 'unregistered' | 'newcomer' | 'learner' | 'experienced' | 'registered';
export type PatrolState = 'no' | 'yes' | 'auto' | null;

export interface RcFilter {
  namespaces?: number[];
  types?: RcType[];
  hideBots?: boolean;
  hideMinor?: boolean;
  anonOnly?: boolean;
  registeredOnly?: boolean;
  unpatrolledOnly?: boolean;
  newUsersOnly?: boolean;
  tag?: string;
  user?: string;
  excludeUser?: string;
  minSize?: number;
  maxSize?: number;
  limit?: number;
  since?: string;
}

export interface RcItem {
  rcid: number;
  type: string;
  ns: number;
  title: string;
  revid: number;
  oldRevid: number;
  user: string;
  anon: boolean;
  bot: boolean;
  minor: boolean;
  timestamp: string;
  comment: string;
  oldlen: number;
  newlen: number;
  delta: number;
  tags: string[];
  patrolled: PatrolState;
  logtype: string | null;
  logaction: string | null;
  level: UserLevel;
  editcount: number | null;
}

export interface RcResult { items: RcItem[]; canPatrol: boolean; continue: string | null }

const RCPROP = 'title|ids|user|timestamp|comment|sizes|flags|tags|loginfo';
const MAX_LIMIT = 500;

export function rcParams(f: RcFilter): Params {
  const show: string[] = [];
  if (f.hideBots !== false) show.push('!bot');
  if (f.hideMinor) show.push('!minor');
  if (f.anonOnly) show.push('anon');
  else if (f.registeredOnly || f.newUsersOnly) show.push('!anon');
  if (f.unpatrolledOnly) show.push('unpatrolled');
  const types = (f.types?.length ? f.types : ['edit', 'new']).filter((x) => x === 'edit' || x === 'new' || x === 'log');
  const ns = (f.namespaces || []).filter((n) => Number.isInteger(n) && n >= 0 && n < 100000);
  return {
    action: 'query',
    list: 'recentchanges',
    rcprop: RCPROP,
    rclimit: Math.min(MAX_LIMIT, Math.max(1, Math.floor(f.limit || 100))),
    rctype: types.join('|'),
    rcshow: show.length ? show.join('|') : undefined,
    rcnamespace: ns.length ? ns.join('|') : undefined,
    rctag: f.tag?.trim() || undefined,
    rcuser: f.user?.trim() || undefined,
    rcexcludeuser: !f.user?.trim() && f.excludeUser?.trim() ? f.excludeUser.trim() : undefined,
    rcend: f.since && !Number.isNaN(Date.parse(f.since)) ? new Date(f.since).toISOString().replace(/\.\d+Z$/, 'Z') : undefined,
  };
}

export function userLevel(anon: boolean, editcount: number | null, registration: string | null, now = Date.now()): UserLevel {
  if (anon) return 'unregistered';
  if (editcount === null) return 'registered';
  const days = registration ? (now - Date.parse(registration)) / 86400_000 : 9999;
  if (editcount >= 500 && days >= 30) return 'experienced';
  if (editcount >= 10 && days >= 4) return 'learner';
  return 'newcomer';
}

const isTrue = (v: unknown) => v !== undefined && v !== false;

export async function recentChanges(site: SiteInfo, f: RcFilter, token?: Token | null, cont?: string): Promise<RcResult> {
  const params: Params = { ...rcParams(f), rccontinue: cont || undefined };
  let d: any = null;
  let canPatrol = false;
  if (token) {
    try {
      d = await authedCall(site.api, { ...params, rcprop: `${RCPROP}|patrolled` }, token);
      canPatrol = true;
    } catch (e) {
      if (!(e instanceof WikiError) || !/permission|patrol|grant|mwoauth|denied/i.test(`${e.code} ${e.message}`)) throw e;
    }
  }
  if (!d) {
    if (f.unpatrolledOnly) throw new WikiError('patroldenied', 'You need the patrol right on this wiki to see unpatrolled changes.');
    d = await call(site.api, params);
  }
  const rc: any[] = d.query?.recentchanges || [];
  const facts = await userFacts(site, rc.filter((c) => !isTrue(c.anon) && !isTrue(c.temp) && c.user).map((c) => String(c.user)));
  let items: RcItem[] = rc.map((c) => {
    const anon = isTrue(c.anon) || isTrue(c.temp);
    const fact = facts.get(c.user);
    const oldlen = Number(c.oldlen || 0);
    const newlen = Number(c.newlen || 0);
    return {
      rcid: Number(c.rcid || 0),
      type: String(c.type || 'edit'),
      ns: Number(c.ns || 0),
      title: String(c.title || ''),
      revid: Number(c.revid || 0),
      oldRevid: Number(c.old_revid || 0),
      user: String(c.user || ''),
      anon,
      bot: isTrue(c.bot),
      minor: isTrue(c.minor),
      timestamp: String(c.timestamp || ''),
      comment: String(c.comment || ''),
      oldlen,
      newlen,
      delta: newlen - oldlen,
      tags: Array.isArray(c.tags) ? c.tags.map(String) : [],
      patrolled: canPatrol ? (isTrue(c.unpatrolled) ? 'no' : isTrue(c.autopatrolled) ? 'auto' : 'yes') : null,
      logtype: c.logtype || null,
      logaction: c.logaction || null,
      level: userLevel(anon, fact ? fact.editcount : null, fact?.registration || null),
      editcount: fact ? fact.editcount : null,
    };
  });
  items = filterBySize(items, f);
  if (f.newUsersOnly) items = items.filter((i) => i.level === 'newcomer');
  return { items, canPatrol, continue: d.continue?.rccontinue || null };
}

export async function userFacts(site: SiteInfo, names: string[]): Promise<Map<string, { editcount: number; registration: string | null }>> {
  const facts = new Map<string, { editcount: number; registration: string | null }>();
  for (const part of chunks([...new Set(names.filter(Boolean))].slice(0, 500), 50)) {
    const u = await call(site.api, { action: 'query', list: 'users', ususers: part.join('|'), usprop: 'editcount|registration' }).catch(() => null);
    for (const x of u?.query?.users || []) if (x.name && x.missing === undefined && x.invalid === undefined) facts.set(x.name, { editcount: Number(x.editcount || 0), registration: x.registration || null });
  }
  return facts;
}

export async function userLevels(site: SiteInfo, names: string[]): Promise<Record<string, { level: UserLevel; editcount: number | null }>> {
  const facts = await userFacts(site, names);
  const out: Record<string, { level: UserLevel; editcount: number | null }> = {};
  for (const n of names) {
    const f = facts.get(n);
    out[n] = { level: userLevel(false, f ? f.editcount : null, f?.registration || null), editcount: f ? f.editcount : null };
  }
  return out;
}

export function filterBySize<T extends { delta: number }>(items: T[], f: { minSize?: number; maxSize?: number }): T[] {
  const min = Number.isFinite(f.minSize) ? Number(f.minSize) : null;
  const max = Number.isFinite(f.maxSize) ? Number(f.maxSize) : null;
  return items.filter((i) => (min === null || Math.abs(i.delta) >= min) && (max === null || Math.abs(i.delta) <= max));
}

export const LIFTWING_REVERTRISK = 'https://api.wikimedia.org/service/lw/inference/v1/models/revertrisk-language-agnostic:predict';

export function riskLang(site: SiteInfo): string | null {
  const host = site.server.replace(/^(https?:)?\/\//, '');
  const m = /^([a-z0-9-]+)\.wikipedia\.org$/.exec(host);
  return m ? m[1].replace(/-/g, '_') : null;
}

const riskCache = new TtlCache<number | null>(6 * 3600_000);

async function riskOne(lang: string, rev: number): Promise<number | null> {
  const key = `${lang}:${rev}`;
  const hit = riskCache.get(key);
  if (hit !== undefined) return hit;
  try {
    const res = await fetch(LIFTWING_REVERTRISK, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': config.userAgent },
      body: JSON.stringify({ rev_id: rev, lang }),
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status === 429 || res.status >= 500) return null;
    const j = (await res.json().catch(() => null)) as { output?: { probabilities?: { true?: number } } } | null;
    const v = typeof j?.output?.probabilities?.true === 'number' ? j.output.probabilities.true : null;
    riskCache.set(key, v);
    return v;
  } catch {
    return null;
  }
}

export async function revertRisk(site: SiteInfo, revids: number[]): Promise<{ supported: boolean; scores: Record<string, number | null> }> {
  const lang = riskLang(site);
  const ids = [...new Set(revids.filter((n) => Number.isInteger(n) && n > 0))].slice(0, 50);
  if (!lang) return { supported: false, scores: {} };
  const scores: Record<string, number | null> = {};
  for (const part of chunks(ids, 4)) {
    const vals = await Promise.all(part.map((r) => riskOne(lang, r)));
    part.forEach((r, i) => { scores[r] = vals[i]; });
  }
  return { supported: true, scores };
}

export interface ChangeDiff { html: string; text: string | null; title: string; revid: number; oldRevid: number; latest: number | null }

export async function changeDiff(site: SiteInfo, revid: number, oldRevid?: number): Promise<ChangeDiff> {
  const r = await call(site.api, { action: 'query', revids: revid, prop: 'revisions|info', rvprop: 'ids', rvslots: 'main' });
  const p = r.query?.pages?.[0];
  if (!p || p.missing || r.query?.badrevids) throw new WikiError('nosuchrevid', `Revision ${revid} does not exist or was deleted.`);
  const parent = oldRevid || Number(p.revisions?.[0]?.parentid || 0);
  const latest = Number(p.lastrevid || 0) || null;
  if (!parent) {
    const t = await call(site.api, { action: 'query', revids: revid, prop: 'revisions', rvprop: 'content', rvslots: 'main' });
    return { html: '', text: String(t.query?.pages?.[0]?.revisions?.[0]?.slots?.main?.content ?? ''), title: p.title, revid, oldRevid: 0, latest };
  }
  const c = await call(site.api, { action: 'compare', fromrev: parent, torev: revid, prop: 'diff' });
  return { html: String(c.compare?.body || ''), text: null, title: p.title, revid, oldRevid: parent, latest };
}

export interface RevertPlan { title: string; user: string; restoreRevid: number; restoreUser: string; count: number; latest: number; text: string }

export async function revertPlan(site: SiteInfo, title: string, user: string): Promise<RevertPlan> {
  const d = await call(site.api, { action: 'query', titles: title, prop: 'revisions', rvprop: 'ids|user|content', rvslots: 'main', rvlimit: 50 });
  const p = d.query?.pages?.[0];
  if (!p || p.missing) throw new WikiError('missingtitle', `${title} does not exist.`);
  const revs: any[] = p.revisions || [];
  if (!revs.length) throw new WikiError('norevision', `No revisions for ${title}.`);
  if (revs[0].user !== user) throw new WikiError('notlast', `${user} is no longer the last editor of ${title}.`);
  const i = revs.findIndex((r) => r.user !== user);
  if (i < 0) throw new WikiError('onlyauthor', `${user} is the only editor in the last ${revs.length} revisions; nothing to go back to.`);
  return { title: p.title, user, restoreRevid: revs[i].revid, restoreUser: String(revs[i].user || ''), count: i, latest: revs[0].revid, text: String(revs[i].slots?.main?.content ?? '') };
}

export async function rollbackEdits(site: SiteInfo, token: Token, o: { title: string; user: string; summary: string }): Promise<{ method: 'rollback' | 'edit'; revid: number | null; count: number }> {
  try {
    const t = await authedCall(site.api, { action: 'query', meta: 'tokens', type: 'rollback' }, token);
    const d = await authedCall(site.api, { action: 'rollback', title: o.title, user: o.user, summary: o.summary, markbot: false, token: t.query.tokens.rollbacktoken }, token, true);
    pageChanged(site.api, o.title);
    return { method: 'rollback', revid: d.rollback?.revid ?? null, count: 0 };
  } catch (e) {
    if (!(e instanceof WikiError) || !/permission|rollback|grant|mwoauth|denied/i.test(`${e.code} ${e.message}`) || /alreadyrolled|onlyauthor/.test(e.code)) throw e;
  }
  const plan = await revertPlan(site, o.title, o.user);
  const r = await edit(site.api, token, { title: plan.title, text: plan.text, summary: o.summary, baseRevid: plan.latest });
  return { method: 'edit', revid: r.revid, count: plan.count };
}

export async function undoEdit(site: SiteInfo, token: Token, o: { title: string; revid: number; summary: string }) {
  return edit(site.api, token, { title: o.title, summary: o.summary, undo: o.revid });
}

export async function markPatrolled(site: SiteInfo, token: Token, o: { rcid?: number; revid?: number }): Promise<void> {
  const t = await authedCall(site.api, { action: 'query', meta: 'tokens', type: 'patrol' }, token);
  await authedCall(site.api, { action: 'patrol', rcid: o.rcid || undefined, revid: o.rcid ? undefined : o.revid, token: t.query.tokens.patroltoken }, token, true);
}

export async function thankEdit(site: SiteInfo, token: Token, revid: number): Promise<void> {
  const csrf = await csrfToken(site.api, token);
  await authedCall(site.api, { action: 'thank', rev: revid, source: 'diff', token: csrf }, token, true);
}

export async function appendToPage(site: SiteInfo, token: Token, o: { title: string; text: string; summary: string; nocreate?: boolean }): Promise<{ revid: number | null; title: string }> {
  const csrf = await csrfToken(site.api, token);
  const d = await authedCall(site.api, { action: 'edit', title: o.title, appendtext: o.text, summary: o.summary, nocreate: o.nocreate || undefined, assert: 'user', token: csrf }, token, true);
  const e = d.edit || {};
  if (e.result !== 'Success') throw new WikiError(e.captcha ? 'captcha' : 'editfailed', e.info || 'Edit failed');
  pageChanged(site.api, e.title || o.title);
  return { revid: e.newrevid ?? null, title: e.title || o.title };
}

export function monthHeading(lang: string, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat(lang, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(now);
  } catch {
    return new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(now);
  }
}

export function warningText(template: string, vars: { page: string; revid?: number; user?: string }): string {
  const tpl = template.trim();
  if (/\{\{/.test(tpl)) {
    return tpl.replace(/\{(page|revid|user)\}/g, (_m, k: 'page' | 'revid' | 'user') => String(vars[k] ?? ''));
  }
  const name = tpl.replace(/^subst:/i, '').trim();
  return `{{subst:${name}|${vars.page}}} ~~~~`;
}

export function lastSectionHeading(text: string): string | null {
  const all = [...text.matchAll(/^==([^=].*?)==\s*$/gm)];
  return all.length ? all[all.length - 1][1].trim() : null;
}

export function warningLevel(text: string, heading?: string): number {
  let part = text;
  if (heading) {
    const re = new RegExp(`^==\\s*${heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*==\\s*$`, 'gm');
    const all = [...text.matchAll(re)];
    if (!all.length) return 0;
    part = text.slice(all[all.length - 1].index!);
    const next = part.slice(2).search(/^==[^=]/m);
    if (next >= 0) part = part.slice(0, next + 2);
  }
  let max = 0;
  for (const m of part.matchAll(/<!--[^>]*?[^\d\s]([1-4])(?:im)?\s*-->/gi)) max = Math.max(max, Number(m[1]));
  return Math.min(4, max);
}

export interface TalkInfo { title: string; exists: boolean; revid: number | null; heading: string; level: number; sameMonth: boolean }

export async function talkInfo(site: SiteInfo, user: string, now = new Date()): Promise<TalkInfo> {
  const title = fullTitle(site, 3, user);
  const d = await call(site.api, { action: 'query', titles: title, prop: 'revisions', rvprop: 'content|ids', rvslots: 'main' });
  const p = d.query?.pages?.[0];
  const heading = monthHeading(site.lang, now);
  if (!p || p.missing || p.invalid) return { title: p?.title || title, exists: false, revid: null, heading, level: 0, sameMonth: false };
  const text = String(p.revisions?.[0]?.slots?.main?.content ?? '');
  const last = lastSectionHeading(text);
  return { title: p.title, exists: true, revid: p.revisions?.[0]?.revid ?? null, heading, level: warningLevel(text, heading), sameMonth: last === heading };
}

export async function warnUser(site: SiteInfo, token: Token, o: { user: string; text: string; summary: string; heading?: string }, now = new Date()): Promise<{ revid: number | null; title: string; section: 'new' | 'append' }> {
  const info = await talkInfo(site, o.user, now);
  const heading = o.heading?.trim() || info.heading;
  if (info.exists && info.sameMonth && heading === info.heading) {
    const r = await appendToPage(site, token, { title: info.title, text: `\n\n${o.text}`, summary: o.summary });
    return { ...r, section: 'append' };
  }
  const csrf = await csrfToken(site.api, token);
  const d = await authedCall(site.api, { action: 'edit', title: info.title, section: 'new', sectiontitle: heading, text: o.text, summary: o.summary, assert: 'user', token: csrf }, token, true);
  const e = d.edit || {};
  if (e.result !== 'Success') throw new WikiError(e.captcha ? 'captcha' : 'editfailed', e.info || 'Edit failed');
  pageChanged(site.api, e.title || info.title);
  return { revid: e.newrevid ?? null, title: e.title || info.title, section: 'new' };
}

export async function userRights(site: SiteInfo, token: Token): Promise<{ name: string; rights: string[] }> {
  const d = await authedCall(site.api, { action: 'query', meta: 'userinfo', uiprop: 'rights' }, token);
  return { name: String(d.query?.userinfo?.name || ''), rights: (d.query?.userinfo?.rights || []).map(String) };
}

export interface WarningChoice { label: string; template: string }
export interface PatrolConfig { warnings: WarningChoice[]; summaries: string[] }

export function parsePatrolConfig(raw: unknown): { config: PatrolConfig; warnings: string[] } {
  const config: PatrolConfig = { warnings: [], summaries: [] };
  const warnings: string[] = [];
  if (raw === undefined || raw === null) return { config, warnings };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { config, warnings: ['"patrol" must be an object.'] };
  const o = raw as Record<string, unknown>;
  const list = (v: unknown, key: string): unknown[] => {
    if (v === undefined) return [];
    if (!Array.isArray(v)) { warnings.push(`"patrol.${key}" must be a list.`); return []; }
    return v.slice(0, 200);
  };
  for (const w of list(o.warnings, 'warnings')) {
    if (typeof w === 'string' && w.trim()) config.warnings.push({ label: w.trim(), template: w.trim() });
    else if (w && typeof w === 'object' && typeof (w as any).template === 'string' && (w as any).template.trim()) {
      const template = String((w as any).template).trim().slice(0, 500);
      config.warnings.push({ label: typeof (w as any).label === 'string' && (w as any).label.trim() ? String((w as any).label).trim().slice(0, 120) : template, template });
    } else warnings.push('"patrol.warnings" has an item without a template.');
  }
  for (const s of list(o.summaries, 'summaries')) if (typeof s === 'string' && s.trim()) config.summaries.push(s.trim().slice(0, 200));
  return { config, warnings };
}
