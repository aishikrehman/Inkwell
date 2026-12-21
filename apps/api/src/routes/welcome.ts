import { SUMMARY_TAIL } from '@wi/shared';
import type { FastifyInstance } from 'fastify';
import { findCandidates, MAX_USERS, postWelcome, renderPreview, fullTitle, userInfo, welcomeText, NS_USER_TALK } from '@wi/core';
import { logEdit } from '../edits';
import { bad, body, site, title, tokenOf } from '../http';

const SUFFIX = SUMMARY_TAIL;
const AUTO: Record<string, string> = { en: 'Welcome!', bn: 'স্বাগতম!' };
const MAX_TEMPLATE = 20_000;

function summaryOf(lang: string, given: unknown): string {
  const own = typeof given === 'string' ? given.replace(/\s+/g, ' ').trim() : '';
  if (own.length > 400) throw bad('The summary is too long.');
  const base = own || AUTO[lang] || AUTO.en;
  return base.endsWith(SUFFIX.trim()) ? base : base + SUFFIX;
}

function num(v: unknown, min: number, max: number, dflt: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : dflt;
}

function template(v: unknown): string {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) throw bad('Give the welcome message.');
  if (s.length > MAX_TEMPLATE) throw bad('The welcome message is too long.');
  return s;
}

function words(v: unknown): string[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw bad('Give a list of words.');
  return v.filter((x): x is string => typeof x === 'string').map((x) => x.trim().slice(0, 200)).filter(Boolean).slice(0, 1000);
}

function heading(v: unknown): string {
  return typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ').trim().slice(0, 200) : '';
}

export default async function welcomeRoutes(app: FastifyInstance) {
  app.post('/api/welcome/users', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const source = b.source === 'recent' ? 'recent' : 'log';
    const users = await findCandidates(wiki, source, {
      limit: num(b.limit, 1, MAX_USERS, 100),
      days: num(b.days, 0, 90, 0),
      minEdits: num(b.minEdits, 0, 100000, 0),
      includeAuto: b.includeAuto === true,
      skipBlocked: b.skipBlocked !== false,
      skipTalk: b.skipTalk !== false,
      badWords: words(b.badWords),
    });
    return { users };
  });

  app.post('/api/welcome/preview', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const user = title(b.user, 'user name');
    const msg = welcomeText(template(b.template), user, { signature: b.signature === true });
    const h = heading(b.heading);
    const page = fullTitle(wiki, NS_USER_TALK, user);
    return { title: page, text: msg, html: await renderPreview(wiki, page, h ? `== ${h} ==\n${msg}` : msg) };
  });

  app.post('/api/welcome/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const user = title(b.user, 'user name');
    const mode = b.mode === 'append' ? 'append' : 'create';
    const msg = welcomeText(template(b.template), user, { signature: b.signature === true });
    const summary = summaryOf(wiki.lang, b.summary);
    const token = await tokenOf(req);
    const [u] = await userInfo(wiki, [user]);
    if (u.missing) throw bad(`${user} is not a registered user.`, 'nouser');
    if (mode === 'create' && u.talkExists) return { title: u.talkTitle, revid: null, skipped: true, nochange: true, summary };
    const r = await postWelcome(wiki, token, { user: u.name, text: msg, summary, mode, heading: heading(b.heading) });
    if (!r.skipped) await logEdit(req, { tool: 'welcome', wiki: wiki.dbname, title: r.title, revid: r.revid, summary, changes: 1, nochange: r.nochange });
    return { ...r, summary };
  });
}
