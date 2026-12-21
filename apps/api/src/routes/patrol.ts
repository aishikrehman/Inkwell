import { SUMMARY_TAIL } from '@wi/shared';
import type { FastifyInstance } from 'fastify';
import { changeDiff, markPatrolled, parsePatrolConfig, readSiteConfig, recentChanges, revertPlan, revertRisk, rollbackEdits, talkInfo, thankEdit, undoEdit, userLevels, userRights, warnUser, warningText, WikiError, type RcFilter, type RcType } from '@wi/core';
import { logEdit } from '../edits';
import { bad, body, revid, site, title, tokenOf } from '../http';

const TEXT: Record<string, Record<'rollback' | 'undo' | 'warn', string>> = {
  en: { rollback: 'Reverted edits by [[Special:Contributions/{user}|{user}]] to the last version by {to}', undo: 'Undid revision {revid} by [[Special:Contributions/{user}|{user}]]', warn: 'Warning about [[{page}]]' },
  bn: { rollback: '[[বিশেষ:অবদান/{user}|{user}]]-এর সম্পাদনা বাতিল করে {to}-এর সর্বশেষ সংস্করণে ফেরত নেওয়া হয়েছে', undo: '[[বিশেষ:অবদান/{user}|{user}]]-এর সংস্করণ {revid} বাতিল করা হয়েছে', warn: '[[{page}]] নিয়ে সতর্কবার্তা' },
};

function summaryOf(lang: string, kind: 'rollback' | 'undo' | 'warn', vars: Record<string, string | number>, note: unknown): string {
  let s = (TEXT[lang] || TEXT.en)[kind];
  for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  const extra = typeof note === 'string' ? note.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
  return `${extra ? `${s}: ${extra}` : s}${SUMMARY_TAIL}`;
}

const user = (v: unknown) => {
  const u = typeof v === 'string' ? v.replace(/_/g, ' ').trim() : '';
  if (!u || u.length > 255 || /[#<>[\]|{}\n]/.test(u)) throw bad('Give a user name.');
  return u;
};
const num = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : Number.isFinite(Number(v)) ? Number(v) : undefined);
const flag = (v: unknown) => v === '1' || v === 'true' || v === true;

function filterOf(q: Record<string, unknown>): RcFilter {
  const types = String(q.types || 'edit|new').split('|').filter((x): x is RcType => x === 'edit' || x === 'new' || x === 'log');
  const ns = String(q.ns || '').split('|').map((x) => x.trim()).filter((x) => /^\d+$/.test(x)).map(Number);
  return {
    types,
    namespaces: ns,
    hideBots: q.bots !== '1',
    hideMinor: flag(q.hideMinor),
    anonOnly: q.who === 'anon',
    registeredOnly: q.who === 'registered',
    newUsersOnly: q.who === 'new',
    unpatrolledOnly: flag(q.unpatrolled),
    tag: typeof q.tag === 'string' ? q.tag.slice(0, 200) : undefined,
    user: typeof q.user === 'string' ? q.user.slice(0, 255) : undefined,
    excludeUser: typeof q.exclude === 'string' ? q.exclude.slice(0, 255) : undefined,
    minSize: num(q.minSize),
    maxSize: num(q.maxSize),
    limit: num(q.limit),
  };
}

export default async function patrolRoutes(app: FastifyInstance) {
  app.get('/api/patrol/rc', async (req) => {
    const q = req.query as Record<string, unknown>;
    const wiki = await site(q.wiki);
    const t = req.session.token && req.session.userId ? await tokenOf(req) : null;
    const r = await recentChanges(wiki, filterOf(q), t, typeof q.continue === 'string' ? q.continue.slice(0, 200) : undefined);
    return { wiki: wiki.dbname, ...r };
  });

  app.post('/api/patrol/risk', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const ids = Array.isArray(b.revids) ? b.revids.map(Number) : [];
    return revertRisk(wiki, ids);
  });

  app.get('/api/patrol/diff', async (req) => {
    const q = req.query as Record<string, unknown>;
    const wiki = await site(q.wiki);
    const r = revid(q.revid);
    if (!r) throw bad('Give a revision id.');
    return changeDiff(wiki, r, revid(q.oldid));
  });

  app.get('/api/patrol/config', async (req, reply) => {
    const q = req.query as Record<string, unknown>;
    const wiki = await site(q.wiki);
    const r = await readSiteConfig(wiki);
    reply.header('Cache-Control', 'public, max-age=300');
    return { page: r.page, exists: r.exists, ...parsePatrolConfig(r.extra?.patrol) };
  });

  app.get('/api/patrol/users', async (req) => {
    const q = req.query as Record<string, unknown>;
    const wiki = await site(q.wiki);
    const names = String(q.names || '').split('|').map((x) => x.replace(/_/g, ' ').trim()).filter((x) => x && x.length <= 255).slice(0, 50);
    return { users: await userLevels(wiki, names) };
  });

  app.get('/api/patrol/talk', async (req) => {
    const q = req.query as Record<string, unknown>;
    const wiki = await site(q.wiki);
    return talkInfo(wiki, user(q.user));
  });

  app.get('/api/patrol/revert-plan', async (req) => {
    const q = req.query as Record<string, unknown>;
    const wiki = await site(q.wiki);
    const p = await revertPlan(wiki, title(q.title), user(q.user));
    return { title: p.title, user: p.user, restoreRevid: p.restoreRevid, restoreUser: p.restoreUser, count: p.count, latest: p.latest };
  });

  app.get('/api/patrol/rights', { config: { login: true } }, async (req) => {
    const q = req.query as Record<string, unknown>;
    const wiki = await site(q.wiki);
    const r = await userRights(wiki, await tokenOf(req));
    const has = (x: string) => r.rights.includes(x);
    return { name: r.name, rollback: has('rollback'), patrol: has('patrol'), delete: has('delete') };
  });

  app.post('/api/patrol/rollback', { config: { login: true } }, async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const page = title(b.title);
    const who = user(b.user);
    const token = await tokenOf(req);
    const plan = await revertPlan(wiki, page, who);
    const base = revid(b.latest);
    if (base && base !== plan.latest) throw new WikiError('editconflict', `${page} was edited again. Look at the latest change first.`);
    const summary = summaryOf(wiki.lang, 'rollback', { user: who, to: plan.restoreUser }, b.note);
    const r = await rollbackEdits(wiki, token, { title: plan.title, user: who, summary });
    await logEdit(req, { tool: 'patrol', wiki: wiki.dbname, title: plan.title, revid: r.revid, summary, changes: 1 });
    return { ...r, title: plan.title };
  });

  app.post('/api/patrol/undo', { config: { login: true } }, async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const page = title(b.title);
    const r0 = revid(b.revid);
    if (!r0) throw bad('Give a revision id.');
    const summary = summaryOf(wiki.lang, 'undo', { user: user(b.user), revid: r0 }, b.note);
    let r: Awaited<ReturnType<typeof undoEdit>>;
    try {
      r = await undoEdit(wiki, await tokenOf(req), { title: page, revid: r0, summary });
    } catch (e) {
      if (e instanceof WikiError && e.code === 'undofailure') throw new WikiError('undofailure', 'Later edits changed the same text, so this edit cannot be undone here.');
      throw e;
    }
    await logEdit(req, { tool: 'patrol', wiki: wiki.dbname, title: r.title || page, revid: r.revid, summary, changes: 1, nochange: r.nochange });
    return r;
  });

  app.post('/api/patrol/patrolled', { config: { login: true } }, async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const rcid = Number(b.rcid) || undefined;
    const rev = revid(b.revid);
    if (!rcid && !rev) throw bad('Give a change to mark.');
    await markPatrolled(wiki, await tokenOf(req), { rcid, revid: rev });
    return { ok: true };
  });

  app.post('/api/patrol/thank', { config: { login: true } }, async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const r = revid(b.revid);
    if (!r) throw bad('Give a revision id.');
    await thankEdit(wiki, await tokenOf(req), r);
    return { ok: true };
  });

  app.post('/api/patrol/warn', { config: { login: true } }, async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const who = user(b.user);
    const page = title(b.page, 'page');
    const tpl = typeof b.template === 'string' ? b.template.trim() : '';
    if (!tpl || tpl.length > 500) throw bad('Pick a warning template.');
    if (who === req.session.username) throw bad('You cannot warn yourself.');
    const text = warningText(tpl, { page, revid: revid(b.revid), user: who });
    const summary = summaryOf(wiki.lang, 'warn', { page }, b.note);
    const heading = typeof b.heading === 'string' ? b.heading.replace(/[\n=]/g, ' ').trim().slice(0, 200) : undefined;
    const token = await tokenOf(req);
    const r = await warnUser(wiki, token, { user: who, text, summary, heading });
    await logEdit(req, { tool: 'patrol', wiki: wiki.dbname, title: r.title, revid: r.revid, summary, changes: 1 });
    return r;
  });
}
