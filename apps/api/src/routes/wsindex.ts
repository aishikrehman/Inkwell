import { SITE_NAME } from '@wi/shared';
import type { FastifyInstance } from 'fastify';
import { edit, indexFile, indexStatus, indexTitle, proofreadConfig } from '@wi/core';
import { logEdit } from '../edits';
import { bad, body, site, text, title, tokenOf } from '../http';

const SUMMARY: Record<string, string> = {
  en: `Created the index for {file} · ${SITE_NAME}`,
  bn: `{file}-এর নির্ঘণ্ট তৈরি · ${SITE_NAME}`,
};

export default async function wsindexRoutes(app: FastifyInstance) {
  app.get('/api/wsindex/config', async (req) => {
    const q = req.query as Record<string, unknown>;
    return proofreadConfig(await site(q.wiki));
  });

  app.get('/api/wsindex/file', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    return indexFile(target, title(q.file, 'file'));
  });

  app.get('/api/wsindex/status', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    return indexStatus(target, title(q.index, 'index'));
  });

  app.post('/api/wsindex/create', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const content = text(b.text);
    if (!content.trim()) throw bad('The page text is empty.');
    if (content.length > 100_000) throw bad('The page text is too long.');
    const [cfg, file] = await Promise.all([proofreadConfig(target), indexFile(target, title(b.file, 'file'))]);
    if (!file.exists) throw bad('The file was not found.', 'nofile');
    const t = indexTitle(cfg, file.title);
    const given = typeof b.summary === 'string' ? b.summary.trim() : '';
    if (given.length > 500) throw bad('The summary is too long.');
    const sum = given || (SUMMARY[target.lang] || SUMMARY.en).replace('{file}', `[[:${file.title}]]`);
    const token = await tokenOf(req);
    const r = await edit(target.api, token, { title: t, text: content, summary: sum, createOnly: true });
    await logEdit(req, { tool: 'wsindex', wiki: target.dbname, title: r.title || t, revid: r.revid, summary: sum, changes: 1, nochange: r.nochange });
    return { revid: r.revid, title: r.title || t };
  });
}
