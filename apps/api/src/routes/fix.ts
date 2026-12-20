import type { FastifyInstance } from 'fastify';
import { analyze, diff, edit, interlanguageTemplates, readPage, renderPreview, wikis, WikiError } from '@wi/core';
import { summary } from '@wi/shared';
import { logEdit } from '../edits';
import { catSummary } from './kitcat';
import { bad, body, fixOptions, names, revid, site, text, title, tokenOf } from '../http';

export default async function fixRoutes(app: FastifyInstance) {
  app.get('/api/wikis', async (_req, reply) => { reply.header('Cache-Control', 'public, max-age=3600'); return { wikis: [...(await wikis()).values()].sort((a, b) => a.dbname.localeCompare(b.dbname)) }; });

  app.get('/api/wrappers', async (req) => {
    const target = await site((req.query as Record<string, unknown>).wiki);
    return { names: await interlanguageTemplates(target) };
  });

  app.post('/api/fix/analyze', async (req) => {
    const b = body(req);
    const [target, source] = await Promise.all([site(b.wiki), site(b.source)]);
    const t = title(b.title);
    const page = await readPage(target, t);
    if (!page) throw new WikiError('missingtitle', `${t} was not found on ${target.dbname}.`);
    const auto = await interlanguageTemplates(target);
    const wrappers = [...new Set([...auto, ...names(b.extraWrappers)])];
    const kinds = ['link', 'category', 'template', 'wrapper'];
    const skip = (Array.isArray(b.skip) ? b.skip : []).slice(0, 500).flatMap((x: unknown) => {
      const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
      return kinds.includes(String(o.kind)) && typeof o.from === 'string' ? [{ kind: o.kind as 'link' | 'category' | 'template' | 'wrapper', from: o.from.slice(0, 300) }] : [];
    });
    const result = await analyze(page.text, { source, target, wrappers, skip }, fixOptions(b.options));
    return { title: page.title, revid: page.revid, oldText: page.text, text: result.text, changes: result.changes, missing: result.missing };
  });

  app.post('/api/diff', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    return { html: await diff(target, title(b.title), text(b.text)) };
  });

  app.post('/api/preview', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    return { html: await renderPreview(target, title(b.title), text(b.text)) };
  });

  app.post('/api/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    const content = text(b.text);
    const n = Number(b.changes ?? 0);
    if (!Number.isInteger(n) || n < 0) throw bad('Bad change count.');
    const given = typeof b.summary === 'string' ? b.summary.trim() : '';
    if (given.length > 500) throw bad('The summary is too long.');
    const token = await tokenOf(req);
    const auto = given ? null : await catSummary(target, b);
    const sum = given || auto || summary(target.lang, 'fix', { n });
    const r = await edit(target.api, token, { title: t, text: content, summary: sum, baseRevid: revid(b.baseRevid), minor: true });
    await logEdit(req, { tool: auto ? 'kitcat' : String(b.tool || 'fixer'), wiki: target.dbname, title: r.title || t, revid: r.revid, summary: sum, changes: n, nochange: r.nochange });
    return { revid: r.revid, nochange: r.nochange, title: r.title || t };
  });
}
