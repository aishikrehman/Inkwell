import { SUMMARY_TAIL } from '@wi/shared';
import type { FastifyInstance } from 'fastify';
import { entityLabelsIn, planSdc, saveSdc, sdcFiles, sdcSuggestions, searchEntities, WikiError, type SiteInfo } from '@wi/core';
import { logEdit } from '../edits';
import { bad, body, site, titles, tokenOf } from '../http';

const LANG = /^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/i;
const langOf = (v: unknown) => (typeof v === 'string' && LANG.test(v) ? v : 'en');
const commons = (): Promise<SiteInfo> => site('commonswiki');

function fileTitles(site: SiteInfo, v: unknown, max: number): string[] {
  const list = titles(v);
  if (list.length > max) throw bad(`Give at most ${max} files.`);
  const file = site.namespaces.get(6)?.name || 'File';
  return list.map((t) => (/^(file|image):/i.test(t) || t.startsWith(`${file}:`) ? t : `${file}:${t}`));
}

function qids(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter((x): x is string => typeof x === 'string').map((x) => x.trim().toUpperCase()).filter((x) => /^Q[1-9]\d{0,11}$/.test(x)))].slice(0, 30);
}

function captionsOf(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (LANG.test(k) && typeof x === 'string') out[k] = x.slice(0, 250);
  return out;
}

function summaryOf(add: string[], caps: string[], note: unknown): string {
  const parts = [add.length ? `depicts (P180): ${add.join(', ')}` : '', caps.length ? `caption: ${caps.join(', ')}` : ''].filter(Boolean);
  const extra = typeof note === 'string' ? note.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
  return `${[...parts, extra].filter(Boolean).join('; ')}${SUMMARY_TAIL}`;
}

export default async function sdcRoutes(app: FastifyInstance) {
  app.post('/api/sdc/files', async (req) => {
    const b = body(req);
    const c = await commons();
    const files = await sdcFiles(c, fileTitles(c, b.titles, 200));
    const labels = await entityLabelsIn(files.flatMap((f) => f.depicts), langOf(b.lang));
    return { files, labels };
  });

  app.post('/api/sdc/suggest', async (req) => {
    const b = body(req);
    const c = await commons();
    return { suggestions: await sdcSuggestions(c, fileTitles(c, b.titles, 50), langOf(b.lang)) };
  });

  app.get('/api/sdc/search', async (req) => {
    const q = req.query as Record<string, unknown>;
    return { hits: await searchEntities(typeof q.q === 'string' ? q.q.slice(0, 200) : '', langOf(q.lang), 'item', 10) };
  });

  app.post('/api/sdc/preview', async (req) => {
    const b = body(req);
    const c = await commons();
    if (!Array.isArray(b.items) || !b.items.length) throw bad('Give the files to change.');
    if (b.items.length > 200) throw bad('Give at most 200 files.');
    const items = b.items.map((x) => (x && typeof x === 'object' ? (x as Record<string, unknown>) : {}));
    const files = await sdcFiles(c, fileTitles(c, items.map((x) => x.title), 200));
    const plans = files.map((f, i) => ({ title: f.title, exists: f.exists, plan: planSdc(f, qids(items[i]?.depicts), captionsOf(items[i]?.captions), b.replaceCaptions === true) }));
    const labels = await entityLabelsIn(plans.flatMap((p) => p.plan?.addDepicts || []), langOf(b.lang));
    return { plans, labels };
  });

  app.post('/api/sdc/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const c = await commons();
    const [file] = await sdcFiles(c, fileTitles(c, [b.title], 1));
    if (!file?.mid) throw new WikiError('missingtitle', 'This file does not exist on Commons.');
    const plan = planSdc(file, qids(b.depicts), captionsOf(b.captions), b.replaceCaptions === true);
    if (!plan) return { title: file.title, nochange: true, revid: null };
    const summary = summaryOf(plan.addDepicts, Object.keys(plan.captions), b.note);
    const token = await tokenOf(req);
    const r = await saveSdc(c, token, plan, summary, file.revid);
    await logEdit(req, { tool: 'sdc', wiki: c.dbname, title: file.title, revid: r.revid, summary, changes: plan.addDepicts.length + Object.keys(plan.captions).length });
    return { title: file.title, nochange: false, revid: r.revid, plan };
  });
}
