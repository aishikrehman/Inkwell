import { SITE_ID, SUMMARY_TAIL } from '@wi/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  MAX_USERS, MENTOR_MAX_EDITS, WikiError, fresh, mentorFeatures, mentorFindSection, mentorMentees, mentorMentions, mentorNewcomerNames, mentorPageQuestions, mentorPost,
  mentorProfiles, mentorSections, mentorSortQuestions, mentorTalkTitle, mentorText, mentorThank, postWelcome, renderPreview, userInfo, type MentorQuestion, type SiteInfo,
} from '@wi/core';
import { logEdit } from '../edits';
import { HttpError, bad, body, site, title, tokenOf } from '../http';

type Action = 'welcome' | 'topic' | 'reply';
const AUTO: Record<Action, Record<string, string>> = {
  welcome: { en: 'Welcome!', bn: 'স্বাগতম!' },
  topic: { en: 'Message from your mentor', bn: 'মেন্টরের বার্তা' },
  reply: { en: 'Reply', bn: 'উত্তর' },
};
const MAX_TEXT = 20_000;

function num(v: unknown, min: number, max: number, dflt: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : dflt;
}

function oneLine(v: unknown, max = 200): string {
  return typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ').trim().slice(0, max) : '';
}

function pages(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter((x): x is string => typeof x === 'string').map((x) => x.replace(/_/g, ' ').trim()).filter((x) => x && x.length <= 255))].slice(0, 5);
}

function message(v: unknown): string {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) throw bad('Write the message first.');
  if (s.length > MAX_TEXT) throw bad('The message is too long.');
  return s;
}

function action(v: unknown): Action {
  if (v === 'welcome' || v === 'topic' || v === 'reply') return v;
  throw bad('Unknown action.');
}

function summaryOf(lang: string, a: Action, given: unknown, section: string): string {
  const own = oneLine(given, 400);
  const base = own || (a === 'reply' && section ? `/* ${section} */ ${AUTO.reply[lang] || AUTO.reply.en}` : AUTO[a][lang] || AUTO[a].en);
  return base.endsWith(SUMMARY_TAIL.trim()) ? base : base + SUMMARY_TAIL;
}

async function optionalToken(req: FastifyRequest) {
  const t = req.session.token;
  if (!t || !req.session.userId) return undefined;
  const now = await fresh(t);
  if (now !== t) req.session.token = now;
  return now;
}

interface Draft { title: string; text: string; heading: string; section: string | null; talkExists: boolean | null }

async function draft(wiki: SiteInfo, b: Record<string, unknown>, a: Action): Promise<Draft> {
  const user = title(b.user, 'user name');
  const signature = b.signature !== false;
  const heading = oneLine(b.heading);
  if (a === 'welcome') {
    const [u] = await userInfo(wiki, [user]);
    if (u.missing) throw bad(`${user} is not a registered user.`, 'nouser');
    return { title: u.talkTitle, text: mentorText(message(b.template), u.name, { signature }), heading, section: null, talkExists: u.talkExists };
  }
  const page = typeof b.page === 'string' && b.page.trim() ? title(b.page, 'page') : mentorTalkTitle(wiki, user);
  if (a === 'topic') {
    if (!heading) throw bad('Give a heading.');
    return { title: page, text: mentorText(message(b.template), user, { signature }), heading, section: null, talkExists: null };
  }
  const want = oneLine(b.section);
  if (!want) throw bad('Choose the question to reply to.');
  const section = mentorFindSection(await mentorSections(wiki, page), want);
  if (!section) throw new HttpError(409, `The section "${want}" is no longer on ${page}.`, 'nosection');
  const indent = typeof b.indent === 'string' && /^[:*]{1,6}$/.test(b.indent) ? b.indent : ':';
  return { title: page, text: mentorText(message(b.template), user, { signature, indent }), heading: want, section, talkExists: true };
}

export default async function mentorRoutes(app: FastifyInstance) {
  app.post('/api/mentor/inbox', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const token = await optionalToken(req);
    const me = req.session.username || '';
    const mentor = oneLine(b.mentor, 255).replace(/_/g, ' ') || me;
    const days = num(b.days, 1, 90, 7);
    const limit = num(b.limit, 1, 200, 50);
    const edits = num(b.edits, 1, MENTOR_MAX_EDITS, 10);
    const want = b.source === 'log' || b.source === 'recent' ? b.source : 'mentees';
    const features = await mentorFeatures(wiki);
    const notes: string[] = [];
    let names: string[] = [];
    let source: 'mentees' | 'log' | 'recent' = want;
    let menteeCount: number | null = null;
    if (want === 'mentees') {
      const list = features.growth && mentor ? await mentorMentees(wiki, mentor, token) : null;
      if (list === null) {
        notes.push(features.growth && mentor ? 'menteesUnavailable' : !mentor ? 'noMentor' : 'noGrowth');
        source = 'log';
      } else {
        menteeCount = list.length;
        names = list.slice(0, limit);
        if (!list.length) notes.push('noMentees');
      }
    }
    if (source !== 'mentees') names = await mentorNewcomerNames(wiki, source, { days, limit, includeAuto: false });
    const newcomers = (await mentorProfiles(wiki, names, { edits }))
      .sort((x, y) => (y.lastActive || y.registration || '').localeCompare(x.lastActive || x.registration || ''));
    const set = new Set(newcomers.map((n) => n.name));
    const watch = pages(b.pages);
    if (mentor) watch.unshift(mentorTalkTitle(wiki, mentor));
    const questions: MentorQuestion[] = [];
    for (const p of [...new Set(watch)]) {
      try {
        questions.push(...(await mentorPageQuestions(wiki, p, { days, skip: mentor ? [mentor] : [], newcomers: set })));
      } catch (e) {
        if (!(e instanceof WikiError)) throw e;
        notes.push('pageFailed');
      }
    }
    if (b.mentions === true && token && features.echo && mentor && mentor === me) {
      try { questions.push(...(await mentorMentions(wiki, token, { days, newcomers: set }))); } catch (e) { if (!(e instanceof WikiError)) throw e; notes.push('mentionsFailed'); }
    }
    return { mentor, source, menteeCount, features, newcomers, questions: mentorSortQuestions(questions).slice(0, 300), notes: [...new Set(notes)], max: MAX_USERS };
  });

  app.post('/api/mentor/preview', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const a = action(b.action);
    const d = await draft(wiki, b, a);
    const shown = a === 'reply' ? d.text : d.heading ? `== ${d.heading} ==\n${d.text}` : d.text;
    return { ...d, html: await renderPreview(wiki, d.title, shown) };
  });

  app.post('/api/mentor/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const a = action(b.action);
    const token = await tokenOf(req);
    const d = await draft(wiki, b, a);
    const summary = summaryOf(wiki.lang, a, b.summary, d.heading);
    let r: { title: string; revid: number | null; nochange: boolean; skipped?: boolean };
    if (a === 'welcome') {
      const user = title(b.user, 'user name');
      r = await postWelcome(wiki, token, { user, text: d.text, summary, mode: d.talkExists ? 'append' : 'create', heading: d.heading });
    } else {
      r = await mentorPost(wiki, token, { title: d.title, text: d.text, summary, mode: a === 'topic' ? 'new' : 'reply', heading: d.heading, section: d.section || undefined });
    }
    if (!r.skipped) await logEdit(req, { tool: 'mentor', wiki: wiki.dbname, title: r.title, revid: r.revid, summary, changes: 1, nochange: r.nochange });
    return { ...r, summary };
  });

  app.post('/api/mentor/thank', { config: { login: true } }, async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const rev = Number(b.revid);
    if (!Number.isInteger(rev) || rev < 1) throw bad('Bad revision id.');
    const features = await mentorFeatures(wiki);
    if (!features.thanks) throw bad('This wiki does not have the Thanks feature.', 'nothanks');
    const token = await tokenOf(req);
    return mentorThank(wiki, token, rev, SITE_ID);
  });
}
