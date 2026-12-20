import { authedCall, csrfToken, type Token } from './auth';
import { pageChanged } from './cache';
import { call, chunks, WikiError } from './http';
import { fullTitle, splitTitle, type SiteInfo } from './sites';

export const NS_USER = 2;
export const NS_USER_TALK = 3;
export const MAX_USERS = 500;

export type UserSource = 'log' | 'recent';

export interface NewUser { name: string; timestamp: string; action: string }

export interface UserInfo {
  name: string;
  registration: string | null;
  editcount: number;
  blocked: boolean;
  missing: boolean;
  talkExists: boolean;
  talkTitle: string;
}

export interface UserFilter {
  minEdits?: number;
  skipBlocked?: boolean;
  skipTalk?: boolean;
  badWords?: string[];
  includeAuto?: boolean;
  days?: number;
}

export type SkipReason = 'missing' | 'edits' | 'blocked' | 'talk' | 'badword' | 'old' | null;

export interface WelcomeCandidate extends UserInfo { timestamp: string; action: string; skip: SkipReason; word?: string }

const userName = (site: SiteInfo, title: string) => {
  const { ns, rest } = splitTitle(site, title);
  return (ns === NS_USER ? rest : title).replace(/_/g, ' ').trim();
};

const since = (days: number | undefined) => (days && days > 0 ? new Date(Date.now() - days * 86400_000).toISOString().replace(/\.\d+Z$/, 'Z') : undefined);

export async function newUsers(site: SiteInfo, o: { limit?: number; days?: number; includeAuto?: boolean } = {}): Promise<NewUser[]> {
  const limit = Math.min(MAX_USERS, Math.max(1, o.limit || 100));
  const out: NewUser[] = [];
  const seen = new Set<string>();
  let cont: Record<string, string> = {};
  for (let page = 0; page < 20 && out.length < limit; page++) {
    const d = await call(site.api, {
      action: 'query', list: 'logevents', letype: 'newusers', leprop: 'title|user|timestamp|type', lelimit: Math.min(500, limit * 2), leend: since(o.days), ...cont,
    });
    for (const e of d.query?.logevents || []) {
      if (!o.includeAuto && e.action === 'autocreate') continue;
      const name = userName(site, e.title || `User:${e.user}`);
      if (!name || seen.has(name)) continue;
      seen.add(name);
      out.push({ name, timestamp: e.timestamp || '', action: e.action || 'create' });
      if (out.length >= limit) break;
    }
    if (!d.continue) break;
    cont = d.continue;
  }
  return out;
}

export async function recentEditors(site: SiteInfo, o: { limit?: number; days?: number } = {}): Promise<NewUser[]> {
  const limit = Math.min(MAX_USERS, Math.max(1, o.limit || 100));
  const out: NewUser[] = [];
  const seen = new Set<string>();
  let cont: Record<string, string> = {};
  for (let page = 0; page < 20 && out.length < limit; page++) {
    const d = await call(site.api, {
      action: 'query', list: 'recentchanges', rcprop: 'user|timestamp', rcshow: '!bot|!anon', rctype: 'edit|new', rclimit: 500, rcend: since(o.days), ...cont,
    });
    for (const e of d.query?.recentchanges || []) {
      const name = String(e.user || '').trim();
      if (!name || seen.has(name) || e.temp) continue;
      seen.add(name);
      out.push({ name, timestamp: e.timestamp || '', action: 'edit' });
      if (out.length >= limit) break;
    }
    if (!d.continue) break;
    cont = d.continue;
  }
  return out;
}

export async function userInfo(site: SiteInfo, names: string[]): Promise<UserInfo[]> {
  const found = new Map<string, UserInfo>();
  for (const part of chunks(names, 50)) {
    const d = await call(site.api, { action: 'query', list: 'users', ususers: part.join('|'), usprop: 'editcount|blockinfo|registration' });
    const users = new Map<string, any>();
    for (const u of d.query?.users || []) users.set(u.name, u);
    const talks = part.map((n) => fullTitle(site, NS_USER_TALK, users.get(n)?.name || n));
    const t = await call(site.api, { action: 'query', prop: 'info', titles: talks.join('|') });
    const rename = new Map<string, string>();
    for (const n of t.query?.normalized || []) rename.set(n.from, n.to);
    const exists = new Map<string, boolean>();
    for (const p of t.query?.pages || []) exists.set(p.title, !p.missing && !p.invalid);
    part.forEach((n, i) => {
      const u = users.get(n);
      const talk = rename.get(talks[i]) || talks[i];
      found.set(n, {
        name: u?.name || n,
        registration: u?.registration || null,
        editcount: Number(u?.editcount || 0),
        blocked: !!u && (u.blockid !== undefined || u.blockedby !== undefined),
        missing: !u || u.missing !== undefined || u.invalid !== undefined,
        talkExists: exists.get(talk) ?? false,
        talkTitle: talk,
      });
    });
  }
  return names.map((n) => found.get(n)!);
}

export function badWordMatcher(words: string[]): (name: string) => string | null {
  const tests: { word: string; re: RegExp }[] = [];
  for (const raw of words) {
    const w = raw.trim();
    if (!w || w.startsWith('#')) continue;
    const rx = w.match(/^\/(.+)\/([a-z]*)$/);
    try {
      const flags = rx ? [...new Set(('i' + rx[2]).replace(/[^imsu]/g, '').split(''))].join('') : 'iu';
      tests.push({ word: w, re: rx ? new RegExp(rx[1], flags) : new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags) });
    } catch {}
  }
  return (name) => tests.find((x) => x.re.test(name))?.word ?? null;
}

export function judge(list: (UserInfo & { timestamp: string; action: string })[], f: UserFilter): WelcomeCandidate[] {
  const bad = badWordMatcher(f.badWords || []);
  const cutoff = f.days && f.days > 0 ? Date.now() - f.days * 86400_000 : 0;
  return list.map((u) => {
    let skip: SkipReason = null;
    let word: string | undefined;
    const w = bad(u.name);
    if (u.missing) skip = 'missing';
    else if (w) { skip = 'badword'; word = w; }
    else if (f.skipBlocked !== false && u.blocked) skip = 'blocked';
    else if (f.skipTalk !== false && u.talkExists) skip = 'talk';
    else if (u.editcount < (f.minEdits || 0)) skip = 'edits';
    else if (cutoff && u.registration && Date.parse(u.registration) < cutoff) skip = 'old';
    return { ...u, skip, ...(word && { word }) };
  });
}

export async function findCandidates(site: SiteInfo, source: UserSource, o: UserFilter & { limit?: number }): Promise<WelcomeCandidate[]> {
  const base = source === 'recent' ? await recentEditors(site, o) : await newUsers(site, o);
  const info = await userInfo(site, base.map((b) => b.name));
  return judge(info.map((u, i) => ({ ...u, timestamp: base[i].timestamp, action: base[i].action })), source === 'recent' ? o : { ...o, days: undefined });
}

export function welcomeText(template: string, user: string, o: { signature?: boolean } = {}): string {
  let text = String(template || '').replace(/\r\n?/g, '\n').replace(/\$username\b/gi, () => user).trim();
  if (o.signature && !/~~~~/.test(text)) text += ' ~~~~';
  return text;
}

export interface WelcomeInput { user: string; text: string; summary: string; mode: 'create' | 'append'; heading?: string }
export interface WelcomeResult { title: string; revid: number | null; skipped: boolean; nochange: boolean }

export async function postWelcome(site: SiteInfo, token: Token, w: WelcomeInput): Promise<WelcomeResult> {
  const title = fullTitle(site, NS_USER_TALK, w.user.replace(/_/g, ' ').trim());
  const csrf = await csrfToken(site.api, token);
  const heading = (w.heading || '').replace(/[\r\n]+/g, ' ').trim();
  const params: Record<string, string | number | boolean | undefined> = { action: 'edit', title, summary: w.summary, assert: 'user', token: csrf };
  if (w.mode === 'create') {
    params.text = heading ? `== ${heading} ==\n${w.text}` : w.text;
    params.createonly = true;
  } else if (heading) {
    params.section = 'new';
    params.sectiontitle = heading;
    params.text = w.text;
  } else {
    params.appendtext = `\n\n${w.text}`;
  }
  let d;
  try {
    d = await authedCall(site.api, params, token, true);
  } catch (e) {
    if (e instanceof WikiError && e.code === 'articleexists') return { title, revid: null, skipped: true, nochange: true };
    throw e;
  }
  const e = d.edit || {};
  if (e.result !== 'Success') throw new WikiError(e.captcha ? 'captcha' : 'editfailed', e.info || 'Edit failed');
  pageChanged(site.api, e.title || title);
  return { title: e.title || title, revid: e.newrevid ?? null, skipped: false, nochange: e.nochange !== undefined };
}
