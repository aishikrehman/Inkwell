import { SUMMARY_TAIL } from '@wi/shared';
import type { FastifyInstance } from 'fastify';
import { connectPage, currentItem, findMissing, interwikiPrefix, itemLinkOn, MISSING_MAX, suggestItems, unconnectedTitles, WikiError, type MissingSort, type MissingSource } from '@wi/core';
import { logEdit } from '../edits';
import { bad, body, site, title, titles, tokenOf } from '../http';

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const limitOf = (v: unknown) => Math.min(MISSING_MAX, Math.max(1, Number(v) || 500));

function qid(v: unknown): string {
  const q = typeof v === 'string' ? v.trim().toUpperCase() : '';
  if (!/^Q[1-9]\d{0,11}$/.test(q)) throw bad('Give a valid item (Q-id).', 'badqid');
  return q;
}

function longList(v: unknown): string[] {
  if (!Array.isArray(v)) throw bad('Give a list of titles.');
  const out = [...new Set(v.filter((x): x is string => typeof x === 'string').map((x) => x.replace(/_/g, ' ').trim()).filter(Boolean))];
  if (!out.length) throw bad('Give at least one title.');
  if (out.length > MISSING_MAX) throw bad(`Give at most ${MISSING_MAX} titles.`);
  if (out.some((x) => x.length > 255)) throw bad('A title is too long.');
  return out;
}

function specOf(b: Record<string, unknown>): MissingSource {
  switch (b.from) {
    case 'category': return { from: 'category', category: title(b.category, 'category'), depth: Math.max(0, Math.min(5, Number(b.depth) || 0)) };
    case 'list': return { from: 'list', titles: longList(b.titles) };
    case 'sparql': {
      const query = str(b.query, 20000);
      if (!query) throw bad('Give a query.');
      return { from: 'sparql', query };
    }
    case 'class': return { from: 'class', cls: str(b.cls, 20), prop: str(b.prop, 20), value: str(b.value, 20), subclasses: b.subclasses === true };
  }
  throw bad('Choose where the articles come from.');
}

export default async function missingRoutes(app: FastifyInstance) {
  app.post('/api/missing/find', async (req) => {
    const b = body(req);
    const [source, target] = await Promise.all([site(b.source), site(b.wiki)]);
    if (source.dbname === target.dbname) throw bad('The source and target wikis must differ.', 'samewiki');
    const views = [30, 60].includes(Number(b.views)) ? Number(b.views) : 0;
    const sort: MissingSort = b.sort === 'views' || b.sort === 'title' ? b.sort : 'sitelinks';
    try {
      const r = await findMissing(source, target, specOf(b), { limit: limitOf(b.limit), views, sort });
      return { ...r, prefix: interwikiPrefix(target, source) };
    } catch (e) {
      if (e instanceof WikiError && e.code === 'badparams') throw bad(e.message);
      throw e;
    }
  });

  app.get('/api/missing/unconnected', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    try {
      return await unconnectedTitles(target, limitOf(q.limit));
    } catch (e) {
      if (e instanceof WikiError && /qppage|badvalue/i.test(e.code)) throw bad('This wiki has no Special:UnconnectedPages report.', 'noreport');
      throw e;
    }
  });

  app.post('/api/missing/suggest', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const list = titles(b.titles);
    if (list.length > 50) throw bad('Give at most 50 titles.');
    return { rows: await suggestItems(target, list, { search: b.search !== false }) };
  });

  app.post('/api/missing/connect', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const item = qid(b.qid);
    const now = await currentItem(target, title(b.title));
    if (!now.exists) throw new WikiError('missingtitle', `${now.title} was not found on ${target.dbname}.`);
    if (now.qid) throw new WikiError('alreadylinked', `${now.title} is already connected to ${now.qid}.`);
    const link = await itemLinkOn(item, target.dbname);
    if (!link.exists) throw new WikiError('noitem', `${item} does not exist.`);
    if (link.linked) throw new WikiError('itemtaken', `${item} is already connected to ${link.linked}.`);
    const note = str(b.note, 200);
    const base = `Connected [[${target.dbname}:${now.title}]]`;
    const summary = `${note ? `${base}: ${note}` : base}${SUMMARY_TAIL}`;
    const token = await tokenOf(req);
    const r = await connectPage(token, target, now.title, item, summary);
    await logEdit(req, { tool: 'missing', wiki: 'wikidatawiki', title: item, revid: r.revid, summary, changes: 1 });
    return { qid: item, title: now.title, ...r };
  });
}
