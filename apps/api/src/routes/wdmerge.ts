import { SITE_NAME } from '@wi/shared';
import type { FastifyInstance } from 'fastify';
import { checkMerge, loadItems, mergeItems, normQid, viewOf } from '@wi/core';
import { bad, body, tokenOf } from '../http';
import { logEdit } from '../edits';

const WIKIDATA = 'wikidatawiki';
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function qid(v: unknown, name = 'item'): string {
  const q = typeof v === 'string' ? normQid(v) : null;
  if (!q) throw bad(`Give a valid ${name} (Q-id).`, 'badqid');
  return q;
}

function lang(v: unknown): string {
  const l = str(v, 20).toLowerCase();
  return /^[a-z]{2,3}(-[a-z0-9-]+)?$/.test(l) ? l : 'en';
}

export function toolkitSummary(note: string): string {
  return note ? `${note} · ${SITE_NAME}` : `${SITE_NAME}`;
}

export default async function wdmergeRoutes(app: FastifyInstance) {
  app.post('/api/wdmerge/items', async (req) => {
    const b = body(req);
    if (!Array.isArray(b.ids) || !b.ids.length) throw bad('Give a list of items.');
    if (b.ids.length > 100) throw bad('Give at most 100 items.');
    const ids = [...new Set(b.ids.map((x) => qid(x)))];
    const items = await loadItems(ids, lang(b.lang));
    return { items: ids.map((id) => viewOf(items.get(id)!)) };
  });

  app.post('/api/wdmerge/check', async (req) => {
    const b = body(req);
    const a = qid(b.a, 'first item');
    const c = qid(b.b, 'second item');
    if (a === c) throw bad('Give two different items.', 'sameitem');
    return checkMerge(a, c, lang(b.lang));
  });

  app.post('/api/wdmerge/merge', { config: { login: true } }, async (req) => {
    const b = body(req);
    const from = qid(b.from, 'item to merge');
    const to = qid(b.to, 'item to keep');
    if (from === to) throw bad('Give two different items.', 'sameitem');
    const token = await tokenOf(req);
    const summary = toolkitSummary(str(b.note, 200));
    const r = await mergeItems(token, from, to, { ignoreDescriptions: b.ignoreDescriptions === true, ignoreSitelinks: b.ignoreSitelinks === true, redirect: b.redirect !== false, summary });
    await logEdit(req, { tool: 'wdmerge', wiki: WIKIDATA, title: to, revid: r.revid, summary: `${from} → ${to} ${summary}`, changes: 1 });
    return r;
  });
}
