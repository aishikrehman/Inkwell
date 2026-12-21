import { SUMMARY_TAIL } from '@wi/shared';
import type { FastifyInstance } from 'fastify';
import { applyRulesLimited, batchEditPage, edit, readRulesPage, RULE_PACKS, validateRules, WikiError, type Rule } from '@wi/core';
import { logEdit } from '../edits';
import { recordBatch } from '../batches';
import { bad, body, revid, site, text, title, tokenOf } from '../http';

const SUFFIX = SUMMARY_TAIL;
const AUTO: Record<string, string> = { en: 'Batch edit: {rules}', bn: 'ব্যাচ সম্পাদনা: {rules}' };
const MAX_TEXT = 2_000_000;

function batchSummary(lang: string, given: unknown, rules: unknown): string {
  const own = typeof given === 'string' ? given.trim() : '';
  if (own.length > 400) throw bad('The summary is too long.');
  const names = Array.isArray(rules) ? rules.filter((r): r is string => typeof r === 'string').map((r) => r.trim().slice(0, 80)).filter(Boolean).slice(0, 10) : [];
  const base = own || (AUTO[lang] || AUTO.en).replace('{rules}', names.join(', ') || '…');
  return base.endsWith(SUFFIX.trim()) ? base : base + SUFFIX;
}

function rules(v: unknown): Rule[] {
  try {
    return validateRules(v);
  } catch (e) {
    throw bad((e as Error).message, 'badrules');
  }
}

function sized(v: unknown): string {
  const s = text(v);
  if (s.length > MAX_TEXT) throw bad('The text is too long.');
  return s;
}

export default async function batcheditRoutes(app: FastifyInstance) {
  app.get('/api/batchedit/packs', async () => ({ packs: RULE_PACKS }));

  app.post('/api/batchedit/test', async (req) => {
    const b = body(req);
    const list = rules(b.rules);
    const target = list.some((r) => r.kind === 'dupcats' && r.enabled !== false) ? await site(b.wiki) : undefined;
    try {
      return applyRulesLimited(sized(b.text), list, { site: target });
    } catch (e) {
      throw bad((e as Error).message, 'slowrules');
    }
  });

  app.post('/api/batchedit/page', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    const list = rules(b.rules);
    let r;
    try {
      r = await batchEditPage(target, t, list);
    } catch (e) {
      if (e instanceof WikiError) throw e;
      throw bad((e as Error).message, 'slowrules');
    }
    if (!r) throw new WikiError('missingtitle', `${t} does not exist.`);
    return r;
  });

  app.get('/api/batchedit/rules', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    try {
      return await readRulesPage(target, title(q.title));
    } catch (e) {
      if (e instanceof WikiError && e.code === 'missingtitle') throw e;
      throw bad((e as Error).message, 'badrules');
    }
  });

  app.post('/api/batchedit/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    const content = sized(b.text);
    const n = Number(b.changes ?? 0);
    if (!Number.isInteger(n) || n < 0) throw bad('Bad change count.');
    const sum = batchSummary(target.lang, b.summary, b.rules);
    const token = await tokenOf(req);
    const r = await edit(target.api, token, { title: t, text: content, summary: sum, baseRevid: revid(b.baseRevid), minor: b.minor === true });
    await logEdit(req, { tool: 'batchedit', wiki: target.dbname, title: r.title || t, revid: r.revid, summary: sum, changes: n, nochange: r.nochange });
    await recordBatch(req, { tool: 'batchedit', wiki: target.dbname, op: 'edit', title: r.title || t, revid: r.revid, baseRevid: revid(b.baseRevid), nochange: r.nochange, summary: sum });
    return { revid: r.revid, nochange: r.nochange, title: r.title || t, summary: sum };
  });
}
