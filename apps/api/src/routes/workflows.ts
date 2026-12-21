import { SUMMARY_TAIL } from '@wi/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { prisma } from '@wi/db';
import { applyWikidataOps, diff, edit, fetchList, itemsToTitles, movePage, planWorkflow, readPage, resultIds, runSparql, WikiError, WorkflowError, validateWorkflow, type ListKind, type SiteInfo, type WfSource, type Workflow } from '@wi/core';
import { logEdit } from '../edits';
import { bad, body, HttpError, revid, site, title, tokenOf } from '../http';

const MAX_SAVED = 100;
const KIND: Record<Exclude<WfSource['kind'], 'list' | 'sparql'>, ListKind> = { category: 'category', embeddedin: 'embeddedin', backlinks: 'backlinks', search: 'search', prefix: 'prefix' };

function workflowOf(v: unknown): Workflow {
  try {
    return validateWorkflow(v);
  } catch (e) {
    if (e instanceof WorkflowError) throw bad(e.message, e.code);
    throw e;
  }
}

const optionalSite = async (v: unknown): Promise<SiteInfo | null> => (typeof v === 'string' && v.trim() ? site(v) : null);
const userId = (req: FastifyRequest) => {
  const id = req.session.userId;
  if (!id) throw new HttpError(401, 'Log in first.', 'login');
  return id;
};
const notFound = () => new HttpError(404, 'This workflow does not exist.', 'notfound');

async function sourceTitles(target: SiteInfo, src: WfSource): Promise<{ titles: string[]; truncated: boolean; missing: number }> {
  if (src.kind === 'list') {
    const titles = [...new Set(src.value.split('\n').map((x) => x.replace(/_/g, ' ').trim()).filter(Boolean))];
    return { titles: titles.slice(0, src.limit), truncated: titles.length > src.limit, missing: 0 };
  }
  if (src.kind === 'sparql') {
    const r = await runSparql(src.value);
    const v = r.vars.find((x) => resultIds(r, x).length) || '';
    if (!v) throw bad('The query returned no Wikidata items.', 'noitems');
    const ids = resultIds(r, v).slice(0, src.limit);
    const m = await itemsToTitles(target, ids);
    return { titles: m.titles, truncated: resultIds(r, v).length > src.limit, missing: m.missing.length };
  }
  const value = src.value.trim();
  if (!value) throw bad('Give the source of the page list.');
  const params = src.kind === 'search' ? { query: value } : { title: value, depth: src.depth };
  const r = await fetchList(target, KIND[src.kind], { ...params, ...(src.namespaces.length && { namespaces: src.namespaces }) }, src.limit);
  return { titles: r.titles, truncated: r.truncated, missing: 0 };
}

export default async function workflowRoutes(app: FastifyInstance) {
  app.get('/api/workflows', { config: { login: true } }, async (req) => {
    const rows = await prisma.savedWorkflow.findMany({ where: { userId: userId(req) }, orderBy: { updatedAt: 'desc' }, take: MAX_SAVED });
    return {
      workflows: rows.map((r) => {
        let data: unknown = null;
        try { data = JSON.parse(r.data); } catch {}
        return { id: r.id, name: r.name, wiki: r.wiki, updatedAt: r.updatedAt.toISOString(), workflow: data };
      }),
    };
  });

  app.post('/api/workflows/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const uid = userId(req);
    const wf = workflowOf(b.workflow);
    const wiki = typeof b.wiki === 'string' ? b.wiki.slice(0, 64) : '';
    const data = JSON.stringify(wf);
    if (data.length > 1_000_000) throw bad('The workflow is too large.', 'toolarge');
    const id = Number(b.id);
    if (Number.isInteger(id) && id > 0) {
      const own = await prisma.savedWorkflow.findFirst({ where: { id, userId: uid } });
      if (!own) throw notFound();
      const clash = await prisma.savedWorkflow.findFirst({ where: { userId: uid, name: wf.name, NOT: { id } } });
      if (clash) throw bad('You already have a workflow with this name.', 'duplicate');
      const r = await prisma.savedWorkflow.update({ where: { id }, data: { name: wf.name, wiki, data } });
      return { id: r.id, name: r.name };
    }
    if ((await prisma.savedWorkflow.count({ where: { userId: uid } })) >= MAX_SAVED) throw bad(`You can keep at most ${MAX_SAVED} workflows.`, 'toomany');
    const r = await prisma.savedWorkflow.upsert({ where: { userId_name: { userId: uid, name: wf.name } }, create: { userId: uid, name: wf.name, wiki, data }, update: { wiki, data } });
    return { id: r.id, name: r.name };
  });

  app.post('/api/workflows/:id/delete', { config: { login: true } }, async (req) => {
    const id = Number((req.params as Record<string, string>).id);
    if (!Number.isInteger(id) || id < 1) throw notFound();
    const r = await prisma.savedWorkflow.deleteMany({ where: { id, userId: userId(req) } });
    if (!r.count) throw notFound();
    return { ok: true };
  });

  app.post('/api/workflows/list', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const wf = workflowOf({ name: 'x', steps: [{ type: 'append', text: 'x' }], source: b.source });
    try {
      return await sourceTitles(target, wf.source);
    } catch (e) {
      if (e instanceof WikiError && e.code === 'sparql') throw bad(e.message, 'sparql');
      throw e;
    }
  });

  app.post('/api/workflows/plan', async (req) => {
    const b = body(req);
    const [target, source] = await Promise.all([site(b.wiki), optionalSite(b.source)]);
    const wf = workflowOf(b.workflow);
    const t = title(b.title);
    const page = await readPage(target, t);
    if (!page) throw new WikiError('missingtitle', `${t} was not found on ${target.dbname}.`);
    const p = await planWorkflow({ target, source }, page.title, page.text, wf);
    const d = p.changed ? await diff(target, page.title, p.text) : '';
    return { ...p, revid: page.revid, qid: page.qid, diff: d };
  });

  app.post('/api/workflows/run', { config: { login: true } }, async (req) => {
    const b = body(req);
    const [target, source] = await Promise.all([site(b.wiki), optionalSite(b.source)]);
    const wf = workflowOf(b.workflow);
    const t = title(b.title);
    const page = await readPage(target, t);
    if (!page) throw new WikiError('missingtitle', `${t} was not found on ${target.dbname}.`);
    const base = revid(b.baseRevid);
    if (base && base !== page.revid) throw new WikiError('editconflict', `${page.title} was changed after it was checked. Check it again.`);
    const p = await planWorkflow({ target, source }, page.title, page.text, wf);
    const failed = p.steps.find((s) => s.error);
    if (failed) throw bad(`Step ${failed.index + 1}: ${failed.error}`, 'steperror');
    const token = await tokenOf(req);
    const out: { revid: number | null; moved: string | null; wikidata: number; errors: string[] } = { revid: null, moved: null, wikidata: 0, errors: [] };
    if (p.changed) {
      const r = await edit(target.api, token, { title: page.title, text: p.text, summary: p.summary, baseRevid: page.revid, minor: wf.minor });
      out.revid = r.revid;
      await logEdit(req, { tool: 'workflows', wiki: target.dbname, title: r.title || page.title, revid: r.revid, summary: p.summary, changes: p.steps.filter((s) => s.changed).length, nochange: r.nochange });
    }
    if (p.move) {
      try {
        const reason = `${p.move.reason || wf.name}${SUMMARY_TAIL}`;
        const m = await movePage(target.api, token, { from: p.move.from, to: p.move.to, reason, noredirect: p.move.noredirect, movetalk: p.move.movetalk });
        out.moved = m.to;
        await logEdit(req, { tool: 'workflows', wiki: target.dbname, title: m.to, revid: null, summary: reason, changes: 1 });
      } catch (e) {
        out.errors.push(`${(e as Error).message}`);
      }
    }
    if (p.wikidata.length) {
      try {
        if (!page.qid) throw new WikiError('noitem', 'This page has no Wikidata item.');
        const summary = `${wf.name}${SUMMARY_TAIL}`;
        out.wikidata = await applyWikidataOps(token, page.qid, p.wikidata, summary);
        if (out.wikidata) await logEdit(req, { tool: 'workflows', wiki: 'wikidatawiki', title: page.qid, revid: null, summary, changes: out.wikidata });
      } catch (e) {
        out.errors.push(`Wikidata: ${(e as Error).message}`);
      }
    }
    return { title: page.title, ...out, nochange: !p.changed && !out.moved && !out.wikidata };
  });
}
