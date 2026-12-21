import { authedCall, csrfToken, type Token } from './auth';
import { pageChanged } from './cache';
import { call, chunks, WikiError } from './http';
import { fullTitle, splitTitle, type SiteInfo } from './sites';

export const MM_MAX_TARGETS = 1000;
export const MM_NS_USER = 2;
export const MM_NS_USER_TALK = 3;
export const MM_NS_PROJECT = 4;

export type MmStatus = 'ok' | 'nouser' | 'missing' | 'blocked' | 'optedout' | 'notalk' | 'invalid' | 'otherwiki' | 'duplicate';

export interface MmEntry { input: string; kind: 'user' | 'title'; value: string; site: string | null }

export interface MmTarget {
  input: string;
  title: string;
  user: string | null;
  status: MmStatus;
  isNew: boolean;
  redirectFrom?: string;
  site?: string;
  reason?: string;
}

export interface MmList { title: string; model: string; description: string; revid: number; entries: MmEntry[] }

export interface MmResolveOptions { skipBlocked?: boolean; optOutCategories?: string[]; optOutUsers?: string[] }

const BAD_NAME = /[#<>[\]|{}\n]/;
const norm = (s: string) => {
  const t = s.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const hostOf = (s: string) => s.replace(/^https?:\/\//, '').replace(/^\/\//, '').replace(/\/.*$/, '').toLowerCase();
export const mmHost = (site: SiteInfo) => hostOf(site.server);

export function mmParseList(content: string, model: string): MmEntry[] {
  if (model === 'MassMessageListContent') {
    let json: { targets?: { title?: unknown; site?: unknown }[] };
    try { json = JSON.parse(content); } catch { throw new WikiError('badlist', 'The delivery list is not valid JSON.'); }
    return (json.targets || [])
      .filter((t) => typeof t.title === 'string' && t.title.trim())
      .map((t) => {
        const title = String(t.title).trim();
        const site = typeof t.site === 'string' && t.site.trim() ? t.site.trim() : null;
        return { input: site ? `${title}@${site}` : title, kind: 'title' as const, value: title, site };
      });
  }
  const out: MmEntry[] = [];
  for (const m of content.matchAll(/\{\{\s*#target\s*:\s*([^|}]+?)\s*(?:\|\s*([^|}]*?)\s*)?\}\}/gi)) {
    out.push({ input: m[0], kind: 'title', value: m[1], site: m[2] ? m[2] : null });
  }
  if (!out.length) throw new WikiError('badlist', 'This page is not a delivery list: no targets found.');
  return out;
}

export function mmParsePasted(site: SiteInfo, lines: string[]): MmEntry[] {
  const seen = new Set<string>();
  const out: MmEntry[] = [];
  for (const raw of lines) {
    const s = raw.replace(/^[*#:\s]+/, '').replace(/^\[\[:?|\]\]$/g, '').split('|')[0].trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    const { ns } = splitTitle(site, s);
    out.push(ns === 0 && !s.includes(':') ? { input: raw.trim(), kind: 'user', value: s, site: null } : { input: raw.trim(), kind: 'title', value: s, site: null });
    if (out.length >= MM_MAX_TARGETS) break;
  }
  return out;
}

export async function mmReadList(site: SiteInfo, title: string): Promise<MmList> {
  const d = await call(site.api, { action: 'query', titles: title, prop: 'revisions', rvslots: 'main', rvprop: 'content|contentmodel|ids', redirects: true });
  const p = d.query?.pages?.[0];
  if (!p || p.missing || p.invalid) throw new WikiError('missingtitle', `"${title}" does not exist.`);
  const slot = p.revisions?.[0]?.slots?.main || {};
  const model = String(slot.contentmodel || 'wikitext');
  const content = String(slot.content || '');
  let description = '';
  if (model === 'MassMessageListContent') { try { description = String(JSON.parse(content).description || ''); } catch {} }
  return { title: p.title, model, description, revid: p.revisions?.[0]?.revid || 0, entries: mmParseList(content, model).slice(0, MM_MAX_TARGETS) };
}

export async function mmOptOutDefaults(site: SiteInfo): Promise<string[]> {
  const d = await call(site.api, { action: 'query', meta: 'allmessages', ammessages: 'massmessage-optout-category', amlang: site.lang });
  const m = d.query?.allmessages?.[0];
  const c = m && !m.missing && typeof m.content === 'string' ? m.content.trim() : '';
  return c && !c.startsWith('⧼') ? [c] : [];
}

export function mmOptOutNames(site: SiteInfo, text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\[\[\s*:?\s*([^|\]#\n]+)/g)) {
    const { ns, rest } = splitTitle(site, m[1]);
    if (ns === MM_NS_USER || ns === MM_NS_USER_TALK) out.add(norm(rest.split('/')[0]));
  }
  for (const line of text.split('\n')) {
    const m = /^\s*[*#]\s*([^[\]{}|<>\n]+?)\s*$/.exec(line);
    if (m) {
      const { ns, rest } = splitTitle(site, m[1]);
      if (ns === 0 || ns === MM_NS_USER || ns === MM_NS_USER_TALK) out.add(norm(rest.split('/')[0]));
    }
  }
  return [...out].filter(Boolean);
}

export async function mmOptOutPage(site: SiteInfo, title: string): Promise<string[]> {
  const d = await call(site.api, { action: 'query', titles: title, prop: 'revisions', rvslots: 'main', rvprop: 'content', redirects: true });
  const p = d.query?.pages?.[0];
  if (!p || p.missing || p.invalid) throw new WikiError('missingtitle', `"${title}" does not exist.`);
  return mmOptOutNames(site, String(p.revisions?.[0]?.slots?.main?.content || ''));
}

const catName = (site: SiteInfo, c: string) => {
  const { ns, rest } = splitTitle(site, c);
  return fullTitle(site, 14, norm(ns === 14 ? rest : c));
};

interface PageState { title: string; ns: number; missing: boolean; invalid: boolean; cats: number; redirectFrom?: string }

async function pageStates(site: SiteInfo, titles: string[], cats: string[], follow: boolean): Promise<Map<string, PageState>> {
  const out = new Map<string, PageState>();
  for (const part of chunks([...new Set(titles)], 50)) {
    const d = await call(site.api, {
      action: 'query', titles: part.join('|'), prop: cats.length ? 'info|categories' : 'info', redirects: follow || undefined,
      clcategories: cats.length ? cats.join('|') : undefined, cllimit: cats.length ? 'max' : undefined,
    });
    const hop = new Map<string, string>();
    for (const n of d.query?.normalized || []) hop.set(n.from, n.to);
    const redirect = new Map<string, string>();
    for (const r of d.query?.redirects || []) redirect.set(r.from, r.to);
    const pages = new Map<string, any>();
    for (const p of d.query?.pages || []) pages.set(p.title, p);
    for (const raw of part) {
      const n = hop.get(raw) || raw;
      const to = redirect.get(n);
      const p = pages.get(to || n);
      out.set(raw, {
        title: p?.title || to || n, ns: p?.ns ?? -1, missing: !p || p.missing !== undefined && p.missing !== false, invalid: !p || !!p.invalid,
        cats: (p?.categories || []).length, ...(to && { redirectFrom: n }),
      });
    }
  }
  return out;
}

const talkish = (ns: number) => ns === MM_NS_USER_TALK || ns === MM_NS_PROJECT || (ns > 0 && ns % 2 === 1);

export async function mmResolve(site: SiteInfo, entries: MmEntry[], o: MmResolveOptions = {}): Promise<MmTarget[]> {
  const here = mmHost(site);
  const cats = (o.optOutCategories || []).map((c) => c.trim()).filter(Boolean).map((c) => catName(site, c));
  const optUsers = new Set((o.optOutUsers || []).map(norm));
  const out: MmTarget[] = [];
  const pending: { t: MmTarget; title: string }[] = [];
  const titled = entries.filter((e) => e.kind === 'title' && (!e.site || hostOf(e.site) === here)).map((e) => e.value);
  const first = await pageStates(site, titled, [], false);
  for (const e of entries.slice(0, MM_MAX_TARGETS)) {
    if (e.site && hostOf(e.site) !== here) {
      out.push({ input: e.input, title: e.value, user: null, status: 'otherwiki', isNew: false, site: hostOf(e.site) });
      continue;
    }
    if (e.kind === 'user') {
      const name = norm(e.value);
      if (!name || BAD_NAME.test(name) || name.length > 85) { out.push({ input: e.input, title: name, user: null, status: 'invalid', isNew: false }); continue; }
      const t: MmTarget = { input: e.input, title: '', user: name, status: 'ok', isNew: false };
      out.push(t);
      pending.push({ t, title: fullTitle(site, MM_NS_USER_TALK, name) });
      continue;
    }
    const s = first.get(e.value);
    if (!s || s.invalid) { out.push({ input: e.input, title: e.value, user: null, status: 'invalid', isNew: false }); continue; }
    const { rest } = splitTitle(site, s.title);
    let title = s.title;
    let user: string | null = null;
    if (s.ns === MM_NS_USER && !rest.includes('/')) { title = fullTitle(site, MM_NS_USER_TALK, rest); user = rest; }
    else if (s.ns === MM_NS_USER_TALK) user = rest.split('/')[0];
    else if (!(talkish(s.ns) || s.ns === MM_NS_USER)) { out.push({ input: e.input, title: s.title, user: null, status: 'notalk', isNew: false }); continue; }
    const t: MmTarget = { input: e.input, title, user, status: 'ok', isNew: false };
    out.push(t);
    pending.push({ t, title });
  }

  const states = await pageStates(site, pending.map((p) => p.title), cats, true);
  const userPages = cats.length ? await pageStates(site, pending.filter((p) => p.t.user).map((p) => fullTitle(site, MM_NS_USER, p.t.user!)), cats, false) : new Map<string, PageState>();
  const seen = new Set<string>();
  for (const { t, title } of pending) {
    const s = states.get(title)!;
    t.title = s.title;
    if (s.redirectFrom) {
      t.redirectFrom = s.redirectFrom;
      const r = splitTitle(site, s.title);
      if (r.ns === MM_NS_USER_TALK) t.user = r.rest.split('/')[0];
      else if (!talkish(r.ns)) { t.status = 'notalk'; continue; }
    }
    if (s.invalid && !s.missing) { t.status = 'invalid'; continue; }
    if (seen.has(s.title)) { t.status = 'duplicate'; continue; }
    seen.add(s.title);
    if (s.cats || (t.user && userPages.get(fullTitle(site, MM_NS_USER, t.user))?.cats) || (t.user && optUsers.has(norm(t.user)))) { t.status = 'optedout'; continue; }
    if (s.missing) {
      if (!t.user) { t.status = 'missing'; continue; }
      t.isNew = true;
    }
  }

  const users = [...new Set(out.filter((t) => t.status === 'ok' && t.user).map((t) => t.user!))];
  const info = new Map<string, { missing: boolean; blocked: boolean }>();
  for (const part of chunks(users, 50)) {
    const d = await call(site.api, { action: 'query', list: 'users', ususers: part.join('|'), usprop: 'blockinfo' });
    for (const u of d.query?.users || []) info.set(u.name, { missing: u.missing !== undefined || u.invalid !== undefined, blocked: u.blockid !== undefined && !u.blockpartial });
  }
  for (const t of out) {
    if (t.status !== 'ok' || !t.user) continue;
    const u = info.get(t.user);
    if (!u) continue;
    if (u.missing && !/^\d{1,3}(\.\d{1,3}){3}$|:/.test(t.user)) t.status = 'nouser';
    else if (o.skipBlocked && u.blocked) t.status = 'blocked';
  }
  return out;
}

export function mmCounts(targets: MmTarget[]): Record<MmStatus, number> {
  const c = { ok: 0, nouser: 0, missing: 0, blocked: 0, optedout: 0, notalk: 0, invalid: 0, otherwiki: 0, duplicate: 0 } as Record<MmStatus, number>;
  for (const t of targets) c[t.status]++;
  return c;
}

export function mmBody(body: string, t: { user: string | null; title: string }, sign = true): string {
  const who = t.user || t.title.slice(t.title.indexOf(':') + 1).split('/')[0];
  const filled = body.replace(/\r\n?/g, '\n').replace(/\$user\b/gi, () => who).replace(/\s+$/, '');
  return !sign || /~~~~\s*$/.test(filled) ? filled : `${filled} ~~~~`;
}

export function mmSubject(v: string): string {
  const s = v.replace(/\s+/g, ' ').trim();
  if (!s) throw new WikiError('badinput', 'Write a subject.');
  if (s.length > 240 || /^=|=$/.test(s)) throw new WikiError('badinput', 'The subject must be one short line and must not start or end with "=".');
  return s;
}

export interface MmCapability { extension: boolean; right: boolean | null }

export async function mmCapability(site: SiteInfo, token: Token | null): Promise<MmCapability> {
  const d = await call(site.api, { action: 'query', meta: 'siteinfo', siprop: 'extensions' });
  const extension = (d.query?.extensions || []).some((e: { name?: string }) => e.name === 'MassMessage');
  let right: boolean | null = null;
  if (token && extension) {
    try {
      const u = await authedCall(site.api, { action: 'query', meta: 'userinfo', uiprop: 'rights' }, token);
      right = (u.query?.userinfo?.rights || []).includes('massmessage');
    } catch { right = null; }
  }
  return { extension, right };
}

export interface MmSendInput { title: string; subject: string; text: string; summary: string }
export interface MmSendResult { title: string; revid: number | null; nochange: boolean }

export async function mmSendOne(site: SiteInfo, token: Token, m: MmSendInput): Promise<MmSendResult> {
  const csrf = await csrfToken(site.api, token);
  const d = await authedCall(site.api, {
    action: 'edit', title: m.title, section: 'new', sectiontitle: m.subject, text: m.text, summary: m.summary, assert: 'user', token: csrf,
  }, token, true);
  const e = d.edit || {};
  if (e.result !== 'Success') throw new WikiError(e.captcha ? 'captcha' : 'editfailed', e.info || 'Edit failed');
  pageChanged(site.api, e.title || m.title);
  return { title: e.title || m.title, revid: e.newrevid ?? null, nochange: e.nochange !== undefined };
}

export async function mmDeliver(site: SiteInfo, token: Token, m: { spamlist: string; subject: string; message: string }): Promise<{ count: number | null }> {
  const csrf = await csrfToken(site.api, token);
  const d = await authedCall(site.api, { action: 'massmessage', spamlist: m.spamlist, subject: m.subject, message: m.message, token: csrf }, token, true);
  const r = d.massmessage || {};
  if (r.result && r.result !== 'success' && r.result !== 'Success') throw new WikiError('massmessagefailed', String(r.info || r.result));
  return { count: typeof r.count === 'number' ? r.count : null };
}
