import { SUMMARY_TAIL } from '@wi/shared';
import type { FastifyInstance } from 'fastify';
import { edit, retargetCheck, readPage, redirectLinks, redirectTargetOf, redirectReport, resolveRedirects, retargetText, tagRedirectText, WikiError } from '@wi/core';
import { logEdit } from '../edits';
import { recordBatch } from '../batches';
import { bad, body, revid, site, title, titles, tokenOf } from '../http';

const SUFFIX = SUMMARY_TAIL;
const AUTO: Record<string, { double: string; broken: string; tag: string }> = {
  en: { double: 'Fixed double redirect to [[{to}]]', broken: 'Fixed broken redirect to [[{to}]]', tag: 'Tagged broken redirect with {{{tag}}}' },
  bn: { double: 'দ্বি-পুনর্নির্দেশ ঠিক করা হয়েছে: [[{to}]]', broken: 'ভাঙা পুনর্নির্দেশ ঠিক করা হয়েছে: [[{to}]]', tag: 'ভাঙা পুনর্নির্দেশে {{{tag}}} যোগ করা হয়েছে' },
};

function summaryOf(lang: string, kind: 'double' | 'broken' | 'tag', vars: { to?: string; tag?: string }, note: unknown): string {
  const extra = typeof note === 'string' ? note.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
  const s = (AUTO[lang] || AUTO.en)[kind].replace('{to}', vars.to || '').replace('{tag}', (vars.tag || '').replace(/^\{\{|\}\}$/g, '').split('|')[0].trim());
  return `${extra ? `${s}; ${extra}` : s}${SUFFIX}`;
}

const limitOf = (v: unknown) => Math.min(5000, Math.max(1, Number(v) || 500));

export default async function redirectsRoutes(app: FastifyInstance) {
  app.get('/api/redirects/report', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    const page = q.kind === 'broken' ? 'BrokenRedirects' : 'DoubleRedirects';
    try {
      return await redirectReport(target, page, limitOf(q.limit));
    } catch (e) {
      if (e instanceof WikiError && /qppage|badvalue/i.test(e.code)) throw bad(`This wiki has no Special:${page} report.`, 'noreport');
      throw e;
    }
  });

  app.post('/api/redirects/resolve', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    return { rows: await resolveRedirects(target, titles(b.titles)) };
  });

  app.get('/api/redirects/exists', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    return retargetCheck(target, title(q.title));
  });

  app.get('/api/redirects/links', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    return redirectLinks(target, title(q.title), limitOf(q.limit));
  });

  app.post('/api/redirects/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    const page = await readPage(target, t);
    if (!page) throw new WikiError('missingtitle', `${t} does not exist.`);
    if (redirectTargetOf(page.text) === null) throw bad(`${t} is no longer a redirect.`, 'notredirect');
    const base = revid(b.baseRevid);
    if (base && base !== page.revid) throw new WikiError('editconflict', `${t} was changed after it was checked. Check it again.`);
    let text: string;
    let summary: string;
    let kind: string;
    if (b.action === 'tag') {
      const tag = typeof b.tag === 'string' ? b.tag.trim() : '';
      if (!tag || tag.length > 500) throw bad('Give the tag to add.');
      text = tagRedirectText(page.text, tag, b.where === 'bottom' ? 'bottom' : 'top');
      summary = summaryOf(target.lang, 'tag', { tag }, b.note);
      kind = 'tag';
    } else {
      const to = title(b.to, 'new target');
      if (to.includes('\n') || /[\[\]{}|<>]/.test(to)) throw bad('The new target is not a valid title.');
      text = retargetText(page.text, to);
      kind = b.kind === 'broken' ? 'broken' : 'double';
      summary = summaryOf(target.lang, kind as 'double' | 'broken', { to }, b.note);
    }
    const token = await tokenOf(req);
    const r = await edit(target.api, token, { title: page.title, text, summary, baseRevid: page.revid });
    await logEdit(req, { tool: 'redirects', wiki: target.dbname, title: r.title || page.title, revid: r.revid, summary, changes: 1, nochange: r.nochange });
    await recordBatch(req, { tool: 'redirects', wiki: target.dbname, op: 'edit', title: r.title || page.title, revid: r.revid, baseRevid: page.revid, nochange: r.nochange, summary });
    return { title: r.title || page.title, revid: r.revid, nochange: r.nochange, kind, before: page.text, after: text };
  });
}
