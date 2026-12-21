import { SITE_NAME } from '@wi/shared';
import type { FastifyInstance } from 'fastify';
import { checkItem, connectPage, createItemForPage, currentItem, edit, moveSitelink, normQid, pageStatus, planStrip, diff, WikiError, type SiteInfo } from '@wi/core';
import { bad, body, revid, site, text, title, titles, tokenOf } from '../http';
import { logEdit } from '../edits';

const WIKIDATA = 'wikidatawiki';
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const tag = (s: string) => `${s} · ${SITE_NAME}`;

function qid(v: unknown, name = 'item'): string {
  const q = typeof v === 'string' ? normQid(v) : null;
  if (!q) throw bad(`Give a valid ${name} (Q-id).`, 'badqid');
  return q;
}

function lang(v: unknown): string {
  const l = str(v, 20).toLowerCase();
  return /^[a-z]{2,3}(-[a-z0-9-]+)?$/.test(l) ? l : 'en';
}

function wdSummary(kind: 'connect' | 'move' | 'create', s: SiteInfo, page: string, note: string): string {
  const base = kind === 'connect' ? `Connected [[${s.dbname}:${page}]]` : kind === 'move' ? `Moved sitelink [[${s.dbname}:${page}]]` : `New item for [[${s.dbname}:${page}]]`;
  return tag(note ? `${base}: ${note}` : base);
}

const STRIP: Record<string, string> = {
  en: 'Removed {n} interlanguage links now kept on Wikidata ({qid})',
  bn: '{n}টি আন্তঃভাষা সংযোগ সরানো হয়েছে, এগুলো এখন উইকিউপাত্তে ({qid}) আছে',
};

function stripSummary(s: SiteInfo, n: number, item: string, note: string): string {
  const base = (STRIP[s.lang] || STRIP.en).replace('{n}', String(n)).replace('{qid}', `d:${item}`);
  return tag(note ? `${base}; ${note}` : base);
}

export default async function sitelinksRoutes(app: FastifyInstance) {
  app.post('/api/sitelinks/status', async (req) => {
    const b = body(req);
    const s = await site(b.wiki);
    const list = titles(b.titles);
    if (list.length > 50) throw bad('Give at most 50 titles at a time.');
    return { pages: await pageStatus(s, list, { search: b.search !== false }) };
  });

  app.post('/api/sitelinks/check', async (req) => {
    const b = body(req);
    return checkItem(qid(b.qid), lang(b.lang));
  });

  app.post('/api/sitelinks/connect', { config: { login: true } }, async (req) => {
    const b = body(req);
    const s = await site(b.wiki);
    const item = qid(b.qid);
    const now = await currentItem(s, title(b.title));
    if (!now.exists) throw new WikiError('missingtitle', `${now.title} was not found on ${s.dbname}.`);
    if (now.qid && now.qid !== item) throw new WikiError('alreadylinked', `${now.title} is already connected to ${now.qid}.`);
    const token = await tokenOf(req);
    const summary = wdSummary('connect', s, now.title, str(b.note, 200));
    const r = await connectPage(token, s, now.title, item, summary);
    await logEdit(req, { tool: 'sitelinks', wiki: WIKIDATA, title: item, revid: r.revid, summary, changes: 1 });
    return { qid: item, title: now.title, ...r };
  });

  app.post('/api/sitelinks/move', { config: { login: true } }, async (req) => {
    const b = body(req);
    const s = await site(b.wiki);
    const from = qid(b.from, 'current item');
    const to = qid(b.to, 'new item');
    if (from === to) throw bad('Give two different items.', 'sameitem');
    const t = title(b.title);
    const token = await tokenOf(req);
    const summary = wdSummary('move', s, t, str(b.note, 200));
    const r = await moveSitelink(token, s, t, from, to, summary);
    await logEdit(req, { tool: 'sitelinks', wiki: WIKIDATA, title: from, revid: r.removedRevid, summary, changes: 1 });
    await logEdit(req, { tool: 'sitelinks', wiki: WIKIDATA, title: to, revid: r.revid, summary, changes: 1 });
    return { from, to, title: t, ...r };
  });

  app.post('/api/sitelinks/create', { config: { login: true } }, async (req) => {
    const b = body(req);
    const s = await site(b.wiki);
    const now = await currentItem(s, title(b.title));
    if (!now.exists) throw new WikiError('missingtitle', `${now.title} was not found on ${s.dbname}.`);
    if (now.qid) throw new WikiError('alreadylinked', `${now.title} is already connected to ${now.qid}.`);
    const token = await tokenOf(req);
    const summary = wdSummary('create', s, now.title, str(b.note, 200));
    const r = await createItemForPage(token, s, now.title, { label: str(b.label, 250), description: str(b.description, 250), summary });
    await logEdit(req, { tool: 'sitelinks', wiki: WIKIDATA, title: r.qid, revid: r.revid, summary, changes: 1 });
    return { title: now.title, ...r };
  });

  app.post('/api/sitelinks/strip', async (req) => {
    const b = body(req);
    const s = await site(b.wiki);
    const plan = await planStrip(s, title(b.title), b.loose === true);
    const html = plan.removed.length ? await diff(s, plan.title, plan.text) : '';
    return { ...plan, html };
  });

  app.post('/api/sitelinks/strip/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const s = await site(b.wiki);
    const t = title(b.title);
    const n = Math.max(1, Math.floor(Number(b.removed) || 0));
    const item = qid(b.qid);
    const token = await tokenOf(req);
    const summary = stripSummary(s, n, item, str(b.note, 200));
    const r = await edit(s.api, token, { title: t, text: text(b.text), summary, baseRevid: revid(b.baseRevid) });
    await logEdit(req, { tool: 'sitelinks', wiki: s.dbname, title: r.title || t, revid: r.revid, summary, changes: n, nochange: r.nochange });
    return r;
  });
}
