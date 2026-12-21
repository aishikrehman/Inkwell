import { SUMMARY_TAIL } from '@wi/shared';
import type { FastifyInstance } from 'fastify';
import {
  CAMPAIGN_MAX_USERS, campaignContribs, campaignDigest, campaignDigestHeading, campaignDigestText, campaignFill, campaignParseUsers, campaignPastedUsers,
  campaignPost, campaignRange, campaignSignupText, campaignStats, nsName, readPage, renderPreview, userInfo, WikiError,
} from '@wi/core';
import { logEdit } from '../edits';
import { bad, body, names, site, title, tokenOf } from '../http';

type Kind = 'event' | 'signup' | 'digest';
const MAX_TEXT = 100_000;
const AUTO: Record<Kind, Record<string, string>> = {
  event: { en: 'Event page', bn: 'অনুষ্ঠানের পাতা' },
  signup: { en: 'Sign-up list', bn: 'নিবন্ধন তালিকা' },
  digest: { en: 'Daily digest', bn: 'দৈনিক সারসংক্ষেপ' },
};

const kindOf = (v: unknown): Kind => (v === 'event' || v === 'signup' || v === 'digest' ? v : 'event');

function summaryOf(kind: Kind, lang: string, given: unknown): string {
  const own = typeof given === 'string' ? given.replace(/\s+/g, ' ').trim() : '';
  if (own.length > 400) throw bad('The summary is too long.');
  const base = own || AUTO[kind][lang] || AUTO[kind].en;
  return base.endsWith(SUMMARY_TAIL.trim()) ? base : base + SUMMARY_TAIL;
}

function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.slice(0, max) : '';
}

function wikitext(v: unknown): string {
  const s = typeof v === 'string' ? v.replace(/\r\n?/g, '\n') : '';
  if (!s.trim()) throw bad('Give the page text.');
  if (s.length > MAX_TEXT) throw bad('The text is too long.');
  return s;
}

function line(v: unknown): string {
  return typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ').trim().slice(0, 200) : '';
}

function day(v: unknown, name: string): string {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw bad(`Give the ${name} date.`);
  return s;
}

function nsList(v: unknown): number[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < 10000))].slice(0, 30);
}

function range(b: Record<string, unknown>) {
  try {
    return campaignRange(day(b.start, 'start'), day(b.end, 'end'));
  } catch (e) {
    if (e instanceof WikiError) throw bad(e.message, e.code);
    throw e;
  }
}

export default async function campaignRoutes(app: FastifyInstance) {
  app.post('/api/campaign/build', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    if (b.kind === 'signup') {
      return { text: campaignSignupText(wiki.lang, { heading: line(b.heading), intro: typeof b.intro === 'string' ? b.intro.slice(0, 2000) : undefined, userNs: nsName(wiki, 2) || 'User' }) };
    }
    const v = (b.vars && typeof b.vars === 'object' ? b.vars : {}) as Record<string, unknown>;
    return { text: campaignFill(wikitext(b.template), { name: line(v.name), start: line(v.start), end: line(v.end), signup: line(v.signup), worklist: line(v.worklist) }) };
  });

  app.post('/api/campaign/preview', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const page = title(b.title, 'page title');
    const text = wikitext(b.text);
    const heading = line(b.heading);
    return { html: await renderPreview(wiki, page, heading ? `== ${heading} ==\n${text}` : text) };
  });

  app.post('/api/campaign/participants', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    let list: string[];
    let found: string | null = null;
    if (typeof b.title === 'string' && b.title.trim()) {
      const p = await readPage(wiki, title(b.title, 'sign-up page'), true);
      if (!p) throw bad('The sign-up page does not exist.', 'missingtitle');
      found = p.title;
      list = campaignParseUsers(wiki, p.text);
    } else {
      list = campaignPastedUsers(wiki, str(b.text, MAX_TEXT));
    }
    list = list.slice(0, CAMPAIGN_MAX_USERS);
    const info = list.length ? await userInfo(wiki, list) : [];
    return { title: found, users: info.map((u) => ({ name: u.name, missing: u.missing, editcount: u.editcount, registration: u.registration, blocked: u.blocked })) };
  });

  app.post('/api/campaign/track', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const users = names(b.users, CAMPAIGN_MAX_USERS);
    if (!users.length) throw bad('Give at least one participant.');
    const r = await campaignContribs(wiki, users, range(b), { namespaces: nsList(b.namespaces) });
    const days = new Map<string, { day: string; edits: number; created: number; added: number; users: Set<string> }>();
    for (const c of r.contribs) {
      const d = c.timestamp.slice(0, 10);
      const x = days.get(d) || { day: d, edits: 0, created: 0, added: 0, users: new Set<string>() };
      x.edits++;
      if (c.isNew) x.created++;
      if (c.sizediff > 0) x.added += c.sizediff;
      x.users.add(c.user);
      days.set(d, x);
    }
    return {
      ...campaignStats(r.contribs, users),
      truncated: r.truncated,
      days: [...days.values()].sort((a, b2) => a.day.localeCompare(b2.day)).map((x) => ({ day: x.day, edits: x.edits, created: x.created, added: x.added, active: x.users.size })),
    };
  });

  app.post('/api/campaign/digest', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const users = names(b.users, CAMPAIGN_MAX_USERS);
    if (!users.length) throw bad('Give at least one participant.');
    const rg = range(b);
    const r = await campaignContribs(wiki, users, rg, { namespaces: nsList(b.namespaces) });
    const d = campaignDigest(r.contribs, rg.start, rg.end);
    return { digest: d, heading: campaignDigestHeading(wiki.lang, d), text: campaignDigestText(wiki.lang, d, { userNs: nsName(wiki, 2) || 'User' }), truncated: r.truncated };
  });

  app.post('/api/campaign/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const kind = kindOf(b.kind);
    const page = title(b.title, 'page title');
    const text = wikitext(b.text);
    const mode = b.mode === 'section' ? 'section' : 'create';
    const heading = line(b.heading);
    const summary = summaryOf(kind, wiki.lang, b.summary);
    const token = await tokenOf(req);
    const r = await campaignPost(wiki, token, { title: page, text, summary, mode, heading });
    if (!r.exists) await logEdit(req, { tool: 'campaign', wiki: wiki.dbname, title: r.title, revid: r.revid, summary, changes: 1, nochange: r.nochange });
    return { ...r, summary };
  });
}
