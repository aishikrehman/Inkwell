import { SUMMARY_TAIL } from '@wi/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  fresh, mmBody, mmCapability, mmCounts, mmDeliver, mmOptOutDefaults, mmOptOutPage, mmParsePasted, mmReadList, mmResolve, mmSendOne, mmSubject,
  MM_MAX_TARGETS, renderPreview, WikiError, type MmEntry, type SiteInfo, type Token,
} from '@wi/core';
import { logEdit } from '../edits';
import { bad, body, HttpError, site, title, tokenOf } from '../http';

const MAX_BODY = 30_000;

function subjectOf(v: unknown): string {
  try { return mmSubject(typeof v === 'string' ? v : ''); } catch (e) { throw bad((e as Error).message); }
}

function bodyOf(v: unknown): string {
  const s = typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(/\s+$/, '') : '';
  if (!s.trim()) throw bad('Write a message.');
  if (s.length > MAX_BODY) throw bad('The message is too long.');
  return s;
}

function list(v: unknown, max: number): string[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw bad('Give a list.');
  return [...new Set(v.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean))].slice(0, max).map((x) => x.slice(0, 255));
}

function summaryOf(given: unknown, subject: string): string {
  const own = typeof given === 'string' ? given.replace(/\s+/g, ' ').trim() : '';
  if (own.length > 400) throw bad('The summary is too long.');
  const base = own || `/* ${subject.slice(0, 200)} */`;
  return base.endsWith(SUMMARY_TAIL.trim()) ? base : base + SUMMARY_TAIL;
}

async function optOuts(wiki: SiteInfo, b: Record<string, unknown>) {
  const categories = list(b.optOutCategories, 20);
  const page = typeof b.optOutPage === 'string' ? b.optOutPage.trim() : '';
  let users: string[] = [];
  if (page) {
    try { users = await mmOptOutPage(wiki, page); } catch (e) {
      if (e instanceof WikiError && e.code === 'missingtitle') throw bad(`The opt-out page "${page}" does not exist.`, 'missing');
      throw e;
    }
  }
  return { categories, users, skipBlocked: b.skipBlocked !== false };
}

async function maybeToken(req: FastifyRequest): Promise<Token | null> {
  const t = req.session.token;
  if (!t || !req.session.userId) return null;
  try { return await fresh(t); } catch { return null; }
}

export default async function massMessageRoutes(app: FastifyInstance) {
  app.post('/api/massmessage/capability', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const [cap, optOut] = await Promise.all([mmCapability(wiki, await maybeToken(req)), mmOptOutDefaults(wiki).catch(() => [] as string[])]);
    return { ...cap, signedIn: !!req.session.userId, optOut };
  });

  app.post('/api/massmessage/targets', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    let entries: MmEntry[];
    let listInfo: { title: string; model: string; description: string; revid: number } | null = null;
    if (b.source === 'list') {
      const name = title(b.list, 'delivery list page');
      try {
        const l = await mmReadList(wiki, name);
        entries = l.entries;
        listInfo = { title: l.title, model: l.model, description: l.description, revid: l.revid };
      } catch (e) {
        if (e instanceof WikiError && (e.code === 'missingtitle' || e.code === 'badlist')) throw bad(e.message, e.code);
        throw e;
      }
    } else {
      const lines = list(b.titles, MM_MAX_TARGETS);
      if (!lines.length) throw bad('Give at least one user or page.');
      entries = mmParsePasted(wiki, lines);
    }
    const o = await optOuts(wiki, b);
    const targets = await mmResolve(wiki, entries, { skipBlocked: o.skipBlocked, optOutCategories: o.categories, optOutUsers: o.users });
    return { list: listInfo, targets, counts: mmCounts(targets), optOutUsers: o.users.length };
  });

  app.post('/api/massmessage/preview', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const page = title(b.title, 'page');
    const subject = subjectOf(b.subject);
    const user = typeof b.user === 'string' && b.user.trim() ? b.user.trim() : null;
    const text = mmBody(bodyOf(b.body), { user, title: page }, b.sign !== false);
    return { title: page, text, html: await renderPreview(wiki, page, `== ${subject} ==\n${text}`) };
  });

  app.post('/api/massmessage/send', { config: { login: true } }, async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const page = title(b.title, 'page');
    const subject = subjectOf(b.subject);
    const raw = bodyOf(b.body);
    const summary = summaryOf(b.summary, subject);
    const o = await optOuts(wiki, b);
    const [t] = await mmResolve(wiki, [{ input: page, kind: 'title', value: page, site: null }], { skipBlocked: o.skipBlocked, optOutCategories: o.categories, optOutUsers: o.users });
    if (!t || t.status !== 'ok') return { title: t?.title || page, revid: null, skipped: true, status: t?.status || 'invalid', summary };
    const token = await tokenOf(req);
    const r = await mmSendOne(wiki, token, { title: t.title, subject, text: mmBody(raw, t, b.sign !== false), summary });
    await logEdit(req, { tool: 'massmessage', wiki: wiki.dbname, title: r.title, revid: r.revid, summary, changes: 1, nochange: r.nochange });
    return { ...r, skipped: false, status: 'ok', summary };
  });

  app.post('/api/massmessage/deliver', { config: { login: true } }, async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const listTitle = title(b.list, 'delivery list page');
    const subject = subjectOf(b.subject);
    const raw = bodyOf(b.body);
    if (/\$user\b/i.test(raw)) throw bad('The MassMessage extension does not fill in $user. Send page by page instead.', 'userfield');
    const token = await tokenOf(req);
    const cap = await mmCapability(wiki, token);
    if (!cap.extension) throw bad('This wiki has no MassMessage extension.', 'noextension');
    if (!cap.right) throw new HttpError(403, 'Your account lacks the massmessage right on this wiki.', 'noright');
    const l = await mmReadList(wiki, listTitle).catch((e) => { throw e instanceof WikiError ? bad(e.message, e.code) : e; });
    const expect = Number(b.expectCount);
    if (Number.isInteger(expect) && expect >= 0 && Math.abs(l.entries.length - expect) > Math.max(5, expect * 0.1)) {
      throw new HttpError(409, 'The delivery list changed after your review. Check the targets again.', 'listchanged');
    }
    const message = /~~~~\s*$/.test(raw) || b.sign === false ? raw : `${raw} ~~~~`;
    const r = await mmDeliver(wiki, token, { spamlist: l.title, subject, message });
    await logEdit(req, { tool: 'massmessage', wiki: wiki.dbname, title: l.title, revid: null, summary: subject + SUMMARY_TAIL, changes: r.count ?? l.entries.length });
    return { list: l.title, count: r.count };
  });
}
