import { SUMMARY_TAIL } from '@wi/shared';
import type { FastifyInstance } from 'fastify';
import { diff, edit, fillInfobox, infoboxTemplateInfo, loadInfoboxMapping, normalizeInfoboxMapping, proposeInfoboxPage, readPage, WikiError } from '@wi/core';
import { logEdit } from '../edits';
import { bad, body, revid, site, title, tokenOf } from '../http';

const AUTO: Record<string, (n: number, qid: string) => string> = {
  en: (n, qid) => `Filled ${n} empty infobox ${n === 1 ? 'parameter' : 'parameters'} from Wikidata ([[d:${qid}|${qid}]])`,
  bn: (n, qid) => `উইকিউপাত্ত ([[d:${qid}|${qid}]]) থেকে তথ্যছকের ${n.toLocaleString('bn')}টি খালি প্যারামিটার পূরণ`,
};

function summaryOf(lang: string, n: number, qid: string, note: unknown): string {
  const extra = typeof note === 'string' ? note.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
  const s = (AUTO[lang] || AUTO.en)(n, qid);
  return `${extra ? `${s}; ${extra}` : s}${SUMMARY_TAIL}`;
}

function mappingOf(v: unknown) {
  const m = normalizeInfoboxMapping(v);
  if (!Object.keys(m).length) throw bad('Give a mapping with at least one template and parameter.', 'nomapping');
  return m;
}

function changesOf(v: unknown): { param: string; to: string; template?: string }[] {
  if (!Array.isArray(v) || !v.length) throw bad('Choose at least one value.');
  if (v.length > 300) throw bad('Too many values.');
  return v.map((x) => {
    const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
    const param = typeof o.param === 'string' ? o.param.trim() : '';
    const to = typeof o.to === 'string' ? o.to.trim() : '';
    if (!param || param.length > 100 || /[|{}=\n]/.test(param)) throw bad('A parameter name is not valid.');
    if (!to || to.length > 3000) throw bad(`The value for ${param} is empty or too long.`);
    const template = typeof o.template === 'string' && o.template.trim() ? o.template.trim().slice(0, 255) : undefined;
    return { param, to, template };
  });
}

export default async function infoboxRoutes(app: FastifyInstance) {
  app.get('/api/infobox/template', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    return infoboxTemplateInfo(target, title(q.template, 'template'), { suggest: q.suggest === '1' || q.suggest === 'true' });
  });

  app.get('/api/infobox/mapping', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    return loadInfoboxMapping(target, title(q.title));
  });

  app.post('/api/infobox/propose', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    return proposeInfoboxPage(target, title(b.title), mappingOf(b.mapping));
  });

  app.post('/api/infobox/diff', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    const changes = changesOf(b.changes);
    const page = await readPage(target, t);
    if (!page) throw new WikiError('missingtitle', `${t} does not exist.`);
    const text = fillInfobox(page.text, changes);
    return { title: page.title, revid: page.revid, text, html: text === page.text ? '' : await diff(target, page.title, text) };
  });

  app.post('/api/infobox/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    const qid = typeof b.qid === 'string' && /^Q[1-9]\d*$/.test(b.qid) ? b.qid : '';
    if (!qid) throw bad('Give the Wikidata item.');
    const changes = changesOf(b.changes);
    const page = await readPage(target, t);
    if (!page) throw new WikiError('missingtitle', `${t} does not exist.`);
    const base = revid(b.baseRevid);
    if (base && base !== page.revid) throw new WikiError('editconflict', `${t} was changed after it was checked. Check it again.`);
    const text = fillInfobox(page.text, changes);
    if (text === page.text) return { title: page.title, revid: null, nochange: true, changes: 0 };
    const summary = summaryOf(target.lang, changes.length, qid, b.note);
    const token = await tokenOf(req);
    const r = await edit(target.api, token, { title: page.title, text, summary, baseRevid: page.revid });
    await logEdit(req, { tool: 'infobox', wiki: target.dbname, title: r.title || page.title, revid: r.revid, summary, changes: changes.length, nochange: r.nochange });
    return { title: r.title || page.title, revid: r.revid, nochange: r.nochange, changes: changes.length };
  });
}
