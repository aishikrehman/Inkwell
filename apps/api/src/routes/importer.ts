import type { FastifyInstance } from 'fastify';
import { edit, prepareImport, setSitelink, sourceLink } from '@wi/core';
import { summary } from '@wi/shared';
import { logEdit } from '../edits';
import { bad, body, engine, revid, site, text, title, tokenOf } from '../http';

export default async function importRoutes(app: FastifyInstance) {
  app.post('/api/import/prepare', async (req) => {
    const b = body(req);
    const [source, target] = await Promise.all([site(b.source), site(b.wiki)]);
    return prepareImport(source, target, title(b.title), engine(b.engine), b.translateTitle === true);
  });

  app.post('/api/import/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const [source, target] = await Promise.all([site(b.source), site(b.wiki)]);
    const t = title(b.title);
    const sourceTitle = title(b.sourceTitle, 'source title');
    const sourceRevid = revid(b.sourceRevid);
    if (!sourceRevid) throw bad('Give the source revision id.');
    const content = text(b.text);
    if (!content.trim()) throw bad('The page text is empty.');
    const qid = typeof b.qid === 'string' && /^Q\d+$/.test(b.qid) ? b.qid : null;
    const overwrite = b.overwrite === true;
    const token = await tokenOf(req);
    const from = `${sourceLink(target, source, sourceTitle)} oldid ${sourceRevid}`;
    const sum = summary(target.lang, overwrite ? 'update' : 'import', { source: from });
    const r = await edit(target.api, token, { title: t, text: content, summary: sum, createOnly: !overwrite });
    const saved = r.title || t;
    await logEdit(req, { tool: 'importer', wiki: target.dbname, title: saved, revid: r.revid, summary: sum, nochange: r.nochange });
    if (!qid) return { revid: r.revid, title: saved, sitelink: 'none' as const };
    try {
      await setSitelink(token, qid, target.dbname, saved);
      return { revid: r.revid, title: saved, sitelink: 'set' as const };
    } catch (err) {
      return { revid: r.revid, title: saved, sitelink: 'failed' as const, sitelinkError: (err as Error).message };
    }
  });
}
