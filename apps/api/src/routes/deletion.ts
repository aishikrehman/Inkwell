import { SUMMARY_TAIL } from '@wi/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  applyPlannedEdit, checkPlanFresh, deletePage, openDiscussions, pageCreator, planClose, planNomination, planUntag, readDeletionConfig, splitTitle, taggedPages, WikiError,
  type DeletionConfig, type DeletionKind, type DeletionPlan, type EditRole, type SiteInfo,
} from '@wi/core';
import { logEdit } from '../edits';
import { bad, body, site, title, tokenOf } from '../http';

const TEXT: Record<string, Record<EditRole | 'delete', string>> = {
  en: {
    tag: 'Nominating [[{page}]] for deletion{what}',
    discussion: 'Starting deletion discussion for [[{page}]]',
    log: 'Listing [[{discussion}]]',
    notify: 'Notice: [[{page}]] nominated for deletion',
    userlog: 'Logging deletion nomination of [[{page}]]',
    close: 'Closing discussion: {result}',
    untag: 'Removing deletion tag{what}',
    delete: 'Deleted{what}',
  },
  bn: {
    tag: '[[{page}]] অপসারণের জন্য প্রস্তাব করা হয়েছে{what}',
    discussion: '[[{page}]] অপসারণ আলোচনা শুরু',
    log: '[[{discussion}]] তালিকাভুক্ত করা হয়েছে',
    notify: 'বিজ্ঞপ্তি: [[{page}]] অপসারণের জন্য প্রস্তাবিত',
    userlog: '[[{page}]]-এর অপসারণ প্রস্তাব লগে যোগ',
    close: 'আলোচনা সমাপ্ত: {result}',
    untag: 'অপসারণ ট্যাগ সরানো হয়েছে{what}',
    delete: 'অপসারিত{what}',
  },
};

function summaryOf(lang: string, role: EditRole | 'delete', vars: Record<string, string>, note: string): string {
  let s = (TEXT[lang] || TEXT.en)[role];
  for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(v);
  return `${note ? `${s}; ${note}` : s}${SUMMARY_TAIL}`;
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const kindOf = (v: unknown): DeletionKind => {
  if (v === 'speedy' || v === 'prod' || v === 'discussion') return v;
  throw bad('Pick speedy, PROD or a discussion.');
};

async function configOf(wiki: SiteInfo, fresh = false): Promise<DeletionConfig> {
  const r = await readDeletionConfig(wiki, { fresh });
  if (!r.config.speedy && !r.config.prod && !r.config.venues.length) throw new WikiError('noconfig', `This wiki has no deletion setup in ${r.page} yet.`);
  return r.config;
}

function userLogOf(wiki: SiteInfo, v: unknown, me: string): string | undefined {
  const t = str(v, 255);
  if (!t) return undefined;
  const { ns, rest } = splitTitle(wiki, t);
  if (ns !== 2 || !(rest === me || rest.startsWith(`${me}/`))) throw bad('The log page must be in your own user space.');
  return t;
}

function expectOf(v: unknown): { title: string; revid: number | null }[] {
  if (!Array.isArray(v) || v.length > 20) throw bad('Preview the changes first.');
  return v.map((x) => ({ title: str((x as any)?.title, 255), revid: Number.isInteger((x as any)?.revid) ? (x as any).revid : null }));
}

async function nominationPlan(req: FastifyRequest, wiki: SiteInfo, b: Record<string, unknown>): Promise<DeletionPlan> {
  const me = req.session.username || '';
  const cfg = await configOf(wiki);
  return planNomination(wiki, cfg, {
    kind: kindOf(b.kind),
    title: title(b.title),
    venue: str(b.venue, 40) || undefined,
    criteria: Array.isArray(b.criteria) ? b.criteria.filter((x): x is string => typeof x === 'string').slice(0, 10) : [],
    reason: typeof b.reason === 'string' ? b.reason.trim().slice(0, 2000) : '',
    notify: b.notify !== false,
    user: me,
    userLog: me ? userLogOf(wiki, b.userLog, me) : undefined,
  });
}

async function closePlan(req: FastifyRequest, wiki: SiteInfo, b: Record<string, unknown>): Promise<DeletionPlan> {
  const cfg = await configOf(wiki);
  if (b.action === 'untag') return planUntag(wiki, cfg, title(b.page, 'page'));
  return planClose(wiki, cfg, {
    venue: str(b.venue, 40),
    discussion: title(b.discussion, 'discussion'),
    result: str(b.result, 200),
    rationale: typeof b.rationale === 'string' ? b.rationale.trim().slice(0, 2000) : '',
    untag: b.untag === true,
    page: str(b.page, 255) || undefined,
    user: req.session.username || '',
  });
}

const view = (p: DeletionPlan) => ({ ...p, edits: p.edits.map((e) => ({ title: e.title, role: e.role, mode: e.mode, exists: e.exists, revid: e.revid, before: e.before, after: e.after, heading: e.heading })) });

async function apply(req: FastifyRequest, wiki: SiteInfo, plan: DeletionPlan, b: Record<string, unknown>, what: string) {
  await checkPlanFresh(wiki, plan, expectOf(b.expect));
  const token = await tokenOf(req);
  const note = str(b.note, 200);
  const done: { title: string; role: EditRole; revid: number | null; ok: boolean; error?: string }[] = [];
  for (const e of plan.edits) {
    const summary = summaryOf(wiki.lang, e.role, { page: plan.title, discussion: plan.discussion || '', what, result: str(b.result, 200) }, note);
    try {
      const r = await applyPlannedEdit(wiki, token, e, summary);
      await logEdit(req, { tool: 'deletion', wiki: wiki.dbname, title: r.title, revid: r.revid, summary, changes: 1, nochange: r.nochange });
      done.push({ title: r.title, role: e.role, revid: r.revid, ok: true });
    } catch (err) {
      done.push({ title: e.title, role: e.role, revid: null, ok: false, error: (err as Error).message });
      if (e.role === 'tag' || e.role === 'discussion' || e.role === 'close') break;
    }
  }
  return { title: plan.title, discussion: plan.discussion, done };
}

export default async function deletionRoutes(app: FastifyInstance) {
  app.get('/api/deletion/config', async (req) => {
    const q = req.query as Record<string, unknown>;
    const wiki = await site(q.wiki);
    return { wiki: wiki.dbname, ...(await readDeletionConfig(wiki, { fresh: q.fresh === '1' })) };
  });

  app.get('/api/deletion/page', async (req) => {
    const q = req.query as Record<string, unknown>;
    const wiki = await site(q.wiki);
    const t = title(q.title);
    const creator = await pageCreator(wiki, t);
    return { title: t, ns: splitTitle(wiki, t).ns, creator };
  });

  app.post('/api/deletion/plan', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    return view(await nominationPlan(req, wiki, b));
  });

  app.post('/api/deletion/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const plan = await nominationPlan(req, wiki, b);
    const what = plan.kind === 'speedy' && Array.isArray(b.criteria) && b.criteria.length ? ` (${b.criteria.join(', ')})` : '';
    return apply(req, wiki, plan, b, what);
  });

  app.get('/api/deletion/open', async (req) => {
    const q = req.query as Record<string, unknown>;
    const wiki = await site(q.wiki);
    const cfg = await configOf(wiki);
    const kind = str(q.kind, 40);
    if (kind === 'speedy' || kind === 'prod') {
      const category = kind === 'speedy' ? cfg.speedy?.category : cfg.prod?.category;
      if (!category) throw bad('No category is set for this process.', 'noconfig');
      return { kind, items: (await taggedPages(wiki, category)).map((x) => ({ title: x.title, page: x.title, since: x.timestamp })) };
    }
    return { kind: 'discussion', items: await openDiscussions(wiki, cfg, kind, { days: Number(q.days) || 7 }) };
  });

  app.post('/api/deletion/close/plan', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    return view(await closePlan(req, wiki, b));
  });

  app.post('/api/deletion/close/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const plan = await closePlan(req, wiki, b);
    return apply(req, wiki, plan, b, '');
  });

  app.post('/api/deletion/delete', { config: { login: true } }, async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const t = title(b.title);
    if (b.confirm !== t) throw bad('Type the page title to confirm.');
    const reason = str(b.reason, 400);
    if (!reason) throw bad('Give a reason.');
    const r = await deletePage(wiki, await tokenOf(req), { title: t, reason: `${reason}${SUMMARY_TAIL}`, talk: b.talk === true });
    await logEdit(req, { tool: 'deletion', wiki: wiki.dbname, title: r.title, revid: null, summary: summaryOf(wiki.lang, 'delete', { what: `: ${reason}` }, ''), changes: 1 });
    return r;
  });
}
