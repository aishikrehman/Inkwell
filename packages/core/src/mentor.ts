import { authedCall, csrfToken, type Token } from './auth';
import { pageChanged, pmap, TtlCache } from './cache';
import { call, WikiError } from './http';
import { fullTitle, type SiteInfo } from './sites';
import { newUsers, recentEditors, userInfo, NS_USER_TALK, MAX_USERS } from './welcome';

export interface MentorFeatures { growth: boolean; thanks: boolean; echo: boolean; discussionTools: boolean }

export interface MentorEdit { revid: number; parentid: number; title: string; ns: number; timestamp: string; comment: string; sizediff: number; isNew: boolean; reverted: boolean; tags: string[] }

export interface MentorNewcomer {
  name: string;
  registration: string | null;
  editcount: number;
  blocked: boolean;
  missing: boolean;
  talkExists: boolean;
  talkTitle: string;
  lastActive: string | null;
  edits: MentorEdit[];
  reverted: number;
}

export type MentorQuestionKind = 'topic' | 'reply' | 'mention';

export interface MentorQuestion {
  kind: MentorQuestionKind;
  page: string;
  section: string;
  user: string;
  timestamp: string;
  revid: number;
  parentid: number;
  comment: string;
  newcomer: boolean;
}

export const MENTOR_MAX_EDITS = 20;

const featureCache = new TtlCache<Promise<MentorFeatures>>(6 * 3600_000);

export function mentorFeatures(site: SiteInfo): Promise<MentorFeatures> {
  const hit = featureCache.get(site.dbname);
  if (hit) return hit;
  const p = call(site.api, { action: 'query', meta: 'siteinfo', siprop: 'extensions' }).then((d) => {
    const names = new Set<string>((d.query?.extensions || []).map((e: any) => String(e.name || '')));
    return { growth: names.has('GrowthExperiments'), thanks: names.has('Thanks'), echo: names.has('Echo'), discussionTools: names.has('DiscussionTools') };
  });
  featureCache.set(site.dbname, p);
  p.catch(() => featureCache.dropPrefix(site.dbname));
  return p;
}

const since = (days: number) => new Date(Date.now() - Math.max(0, days) * 86400_000).toISOString().replace(/\.\d+Z$/, 'Z');

export async function mentorMentees(site: SiteInfo, mentor: string, token?: Token): Promise<string[] | null> {
  const params = { action: 'query', list: 'growthmentormentee', gemmmentor: mentor.replace(/_/g, ' ').trim() };
  let d: any;
  try {
    d = token ? await authedCall(site.api, params, token) : await call(site.api, params);
  } catch (e) {
    if (e instanceof WikiError && /^(badvalue|unknown_list|paramvalidator-badvalue|unrecognizedparams)/.test(e.code)) return null;
    throw e;
  }
  const g = d.growthmentormentee;
  if (!g) return null;
  return [...new Set<string>((g.mentees || []).map((m: any) => String(m.name || '').trim()).filter(Boolean))];
}

export async function mentorNewcomerNames(site: SiteInfo, source: 'log' | 'recent', o: { days?: number; limit?: number; includeAuto?: boolean } = {}): Promise<string[]> {
  const list = source === 'recent' ? await recentEditors(site, o) : await newUsers(site, o);
  return list.map((u) => u.name);
}

export async function mentorContribs(site: SiteInfo, user: string, limit = 10): Promise<MentorEdit[]> {
  const d = await call(site.api, {
    action: 'query', list: 'usercontribs', ucuser: user, uclimit: Math.min(MENTOR_MAX_EDITS, Math.max(1, limit)), ucprop: 'ids|title|timestamp|comment|sizediff|flags|tags',
  });
  return (d.query?.usercontribs || []).map((c: any) => {
    const tags: string[] = Array.isArray(c.tags) ? c.tags : [];
    return {
      revid: Number(c.revid), parentid: Number(c.parentid || 0), title: String(c.title || ''), ns: Number(c.ns || 0), timestamp: String(c.timestamp || ''),
      comment: String(c.comment || ''), sizediff: Number(c.sizediff || 0), isNew: c.new !== undefined && c.new !== false, reverted: tags.includes('mw-reverted'), tags,
    };
  });
}

export async function mentorProfiles(site: SiteInfo, names: string[], o: { edits?: number } = {}): Promise<MentorNewcomer[]> {
  const list = [...new Set(names.map((n) => n.replace(/_/g, ' ').trim()).filter(Boolean))].slice(0, MAX_USERS);
  if (!list.length) return [];
  const info = await userInfo(site, list);
  const edits = await pmap(info, 4, (u) => (u.missing || u.editcount === 0 ? Promise.resolve([] as MentorEdit[]) : mentorContribs(site, u.name, o.edits ?? 10)));
  return info.map((u, i) => ({
    name: u.name, registration: u.registration, editcount: u.editcount, blocked: u.blocked, missing: u.missing, talkExists: u.talkExists, talkTitle: u.talkTitle,
    lastActive: edits[i][0]?.timestamp || null, edits: edits[i], reverted: edits[i].filter((e) => e.reverted).length,
  }));
}

const SECTION = /^\/\*\s*(.*?)\s*\*\/\s*(.*)$/s;

export function mentorSectionOf(comment: string): { section: string; rest: string } {
  const m = SECTION.exec(comment.trim());
  return m ? { section: m[1], rest: m[2] } : { section: '', rest: comment.trim() };
}

const NEW_SECTION = /^(new section|নতুন অনুচ্ছেদ|nueva sección|nouvelle section|neuer abschnitt)(?=$|[\s.,:;])/iu;

export function mentorKindOf(comment: string, tags: string[] = []): 'topic' | 'reply' {
  if (tags.includes('discussiontools-newtopic')) return 'topic';
  if (tags.includes('discussiontools-reply')) return 'reply';
  return NEW_SECTION.test(mentorSectionOf(comment).rest) ? 'topic' : 'reply';
}

export async function mentorPageQuestions(site: SiteInfo, title: string, o: { days: number; skip?: string[]; newcomers?: Set<string> }): Promise<MentorQuestion[]> {
  const d = await call(site.api, { action: 'query', prop: 'revisions', titles: title, rvlimit: 100, rvend: since(o.days), rvprop: 'ids|user|timestamp|comment|tags' });
  const p = d.query?.pages?.[0];
  if (!p || p.missing || p.invalid) return [];
  const skip = new Set((o.skip || []).map((s) => s.replace(/_/g, ' ').trim()));
  const out: MentorQuestion[] = [];
  for (const r of p.revisions || []) {
    const user = String(r.user || '');
    if (!user || skip.has(user)) continue;
    const comment = String(r.comment || '');
    out.push({
      kind: mentorKindOf(comment, r.tags || []), page: p.title, section: mentorSectionOf(comment).section, user, timestamp: String(r.timestamp || ''),
      revid: Number(r.revid), parentid: Number(r.parentid || 0), comment, newcomer: o.newcomers ? o.newcomers.has(user) : false,
    });
  }
  return out;
}

export async function mentorMentions(site: SiteInfo, token: Token, o: { days: number; newcomers?: Set<string> }): Promise<MentorQuestion[]> {
  const d = await authedCall(site.api, { action: 'query', meta: 'notifications', notprop: 'list', notsections: 'alert', notformat: 'model', notlimit: 50, notfilter: '!read|read' }, token);
  const cutoff = Date.parse(since(o.days));
  const list = d.query?.notifications?.list || [];
  const out: MentorQuestion[] = [];
  for (const n of list) {
    if (n.type !== 'mention' && n.type !== 'edit-user-talk') continue;
    const ts = String(n.timestamp?.utciso8601 || '');
    if (ts && Date.parse(ts) < cutoff) continue;
    const user = String(n.agent?.name || '');
    out.push({
      kind: 'mention', page: String(n.title?.full || ''), section: '',
      user, timestamp: ts, revid: Number(n.revid || 0), parentid: 0, comment: '', newcomer: o.newcomers ? o.newcomers.has(user) : false,
    });
  }
  return out;
}

export function mentorSortQuestions(list: MentorQuestion[]): MentorQuestion[] {
  const seen = new Set<string>();
  return list.filter((q) => {
    const k = `${q.kind === 'mention' ? 'm' : 'p'}:${q.revid || q.page + q.timestamp}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

export function mentorText(template: string, user: string, o: { signature?: boolean; indent?: string } = {}): string {
  let text = String(template || '').replace(/\r\n?/g, '\n').replace(/\$username\b/gi, () => user).trim();
  if (o.signature && !/~~~~/.test(text)) text += ' ~~~~';
  if (o.indent) text = text.split('\n').map((l) => (l.trim() ? o.indent + l : l)).join('\n');
  return text;
}

export async function mentorSections(site: SiteInfo, title: string): Promise<{ index: string; line: string; level: number }[]> {
  let d: any;
  try {
    d = await call(site.api, { action: 'parse', page: title, prop: 'sections' });
  } catch (e) {
    if (e instanceof WikiError && e.code === 'missingtitle') return [];
    throw e;
  }
  return (d.parse?.sections || []).filter((s: any) => /^\d+$/.test(String(s.index))).map((s: any) => ({ index: String(s.index), line: String(s.line || '').replace(/<[^>]+>/g, ''), level: Number(s.level || 2) }));
}

export function mentorFindSection(sections: { index: string; line: string }[], heading: string): string | null {
  const want = heading.replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, '$1').replace(/'{2,}/g, '').replace(/_/g, ' ').trim().toLowerCase();
  if (!want) return null;
  const hits = sections.filter((s) => s.line.replace(/_/g, ' ').trim().toLowerCase() === want);
  return hits.length ? hits[hits.length - 1].index : null;
}

export interface MentorPostInput { title: string; text: string; summary: string; mode: 'new' | 'reply' | 'append'; heading?: string; section?: string }

export async function mentorPost(site: SiteInfo, token: Token, p: MentorPostInput): Promise<{ title: string; revid: number | null; nochange: boolean }> {
  const csrf = await csrfToken(site.api, token);
  const params: Record<string, string | number | boolean | undefined> = { action: 'edit', title: p.title, summary: p.summary, assert: 'user', token: csrf };
  const heading = (p.heading || '').replace(/[\r\n]+/g, ' ').trim();
  if (p.mode === 'new') {
    if (!heading) throw new WikiError('badinput', 'Give a heading.');
    params.section = 'new';
    params.sectiontitle = heading;
    params.text = p.text;
  } else if (p.mode === 'reply') {
    if (!p.section || !/^\d+$/.test(p.section)) throw new WikiError('badinput', 'No section to reply in.');
    params.section = p.section;
    params.appendtext = `\n${p.text}`;
    params.nocreate = true;
  } else {
    params.appendtext = `\n\n${p.text}`;
  }
  const d = await authedCall(site.api, params, token, true);
  const e = d.edit || {};
  if (e.result !== 'Success') throw new WikiError(e.captcha ? 'captcha' : 'editfailed', e.info || 'Edit failed');
  pageChanged(site.api, e.title || p.title);
  return { title: e.title || p.title, revid: e.newrevid ?? null, nochange: e.nochange !== undefined };
}

export async function mentorThank(site: SiteInfo, token: Token, revid: number, source: string): Promise<{ recipient: string }> {
  const csrf = await csrfToken(site.api, token);
  const d = await authedCall(site.api, { action: 'thank', rev: revid, source, token: csrf }, token, true);
  if (d.result?.success !== 1 && d.result?.success !== true) throw new WikiError('thankfailed', 'The thanks were not sent.');
  return { recipient: String(d.result?.recipient || '') };
}

export const mentorTalkTitle = (site: SiteInfo, user: string) => fullTitle(site, NS_USER_TALK, user.replace(/_/g, ' ').trim());
