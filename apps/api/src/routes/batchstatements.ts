import type { FastifyInstance } from 'fastify';
import { bsSummary, entityLabels, planSingle, saveBsPlan, validateBatch } from '@wi/core';
import { bad, body, revid, tokenOf } from '../http';
import { logEdit } from '../edits';

const MAX_TEXT = 1_000_000;

function batchText(v: unknown): string {
  if (typeof v !== 'string' || !v.trim()) throw bad('Give the batch text.');
  if (v.length > MAX_TEXT) throw bad('The batch is too long.');
  return v;
}

function uselang(v: unknown): string {
  return typeof v === 'string' && /^[a-z]{1,8}(-[a-z0-9]{1,8}){0,3}$/i.test(v) ? v.toLowerCase() : 'en';
}

export default async function batchStatementsRoutes(app: FastifyInstance) {
  app.post('/api/batchstatements/validate', async (req) => {
    const b = body(req);
    const v = await validateBatch(batchText(b.text));
    const labels = await entityLabels(v.ids, uselang(b.uselang));
    const plans = v.plans.map(({ data, ...rest }) => rest);
    return { format: v.format, errors: v.errors, counts: v.counts, plans, labels, v1: v.v1 };
  });

  app.post('/api/batchstatements/labels', async (req) => {
    const b = body(req);
    if (!Array.isArray(b.ids) || b.ids.length > 500) throw bad('Give at most 500 ids.');
    return { labels: await entityLabels(b.ids.filter((x): x is string => typeof x === 'string'), uselang(b.uselang)) };
  });

  app.post('/api/batchstatements/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const text = batchText(b.text);
    const token = await tokenOf(req);
    const { plan, errors, groups } = await planSingle(text);
    if (!plan) throw bad(groups ? 'Send the commands of one entity at a time.' : errors[0]?.message || 'Nothing to save.', groups ? 'badinput' : 'nochange');
    const { data, ...shown } = plan;
    if (!plan.create && plan.missing) throw bad(`${plan.id} was not found on Wikidata.`, 'missingtitle');
    if (!plan.changes) return { id: plan.id, revid: plan.revid, nochange: true, changes: 0, plan: shown, errors };
    const note = typeof b.summary === 'string' ? b.summary.slice(0, 200) : '';
    const summary = bsSummary(plan.changes, note, plan.comments);
    const r = await saveBsPlan(token, plan, summary, revid(b.baserevid));
    await logEdit(req, { tool: 'batchstatements', wiki: 'wikidatawiki', title: r.id, revid: r.revid, summary, changes: plan.changes, nochange: r.nochange });
    return { id: r.id, revid: r.revid, nochange: r.nochange, changes: plan.changes, plan: shown, errors };
  });
}
