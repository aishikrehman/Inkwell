import { SITE_NAME } from '@wi/shared';
import type { FastifyInstance } from 'fastify';
import { baseName, COMMONS_DB, edit, fileRef, fileUsage, NOT_WIKITEXT, planReplace, readPage, replaceFile, siteInfo, WikiError } from '@wi/core';
import { logEdit } from '../edits';
import { bad, body, revid, site, title, titles, tokenOf } from '../http';

function fileName(v: unknown, name: string): string {
  const t = title(v, name);
  if (/[#<>[\]{}|]/.test(t)) throw bad(`The ${name} has characters that cannot be in a file name.`);
  return t;
}

function usageSummary(oldName: string, newName: string, note: unknown): string {
  const extra = typeof note === 'string' ? note.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
  const base = `Replacing file [[:File:${oldName}]] with [[:File:${newName}]]`;
  return `${extra ? `${base}: ${extra}` : base} · ${SITE_NAME}`;
}

export default async function fileusageRoutes(app: FastifyInstance) {
  app.post('/api/fileusage/files', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const [oldFile, newFile] = await Promise.all([fileRef(wiki, fileName(b.old, 'old file name')), fileRef(wiki, fileName(b.new, 'new file name'))]);
    return { old: oldFile, new: newFile };
  });

  app.post('/api/fileusage/usage', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const commons = await siteInfo(COMMONS_DB).catch(() => null);
    return fileUsage(wiki, fileName(b.file, 'file name'), commons);
  });

  app.post('/api/fileusage/plan', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    if (NOT_WIKITEXT.has(wiki.dbname)) throw bad(`Pages on ${wiki.dbname} are not edited as wikitext.`, 'notwikitext');
    const list = titles(b.titles);
    if (list.length > 50) throw bad('Give at most 50 titles at a time.');
    return { plans: await planReplace(wiki, list, fileName(b.old, 'old file name'), fileName(b.new, 'new file name')) };
  });

  app.post('/api/fileusage/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    if (NOT_WIKITEXT.has(wiki.dbname)) throw bad(`Pages on ${wiki.dbname} are not edited as wikitext.`, 'notwikitext');
    const t = title(b.title);
    const oldName = fileName(b.old, 'old file name');
    const newName = fileName(b.new, 'new file name');
    const token = await tokenOf(req);
    const page = await readPage(wiki, t);
    if (!page) throw new WikiError('missingtitle', `${t} does not exist.`);
    const reviewed = revid(b.baseRevid);
    const r = replaceFile(wiki, page.text, oldName, newName);
    if (!r.count) return { title: page.title, revid: page.revid, nochange: true, count: 0, changedSince: reviewed !== undefined && reviewed !== page.revid };
    const summary = usageSummary(baseName(wiki, oldName), baseName(wiki, newName), b.note);
    const saved = await edit(wiki.api, token, { title: page.title, text: r.text, summary, baseRevid: page.revid });
    await logEdit(req, { tool: 'fileusage', wiki: wiki.dbname, title: saved.title || page.title, revid: saved.revid, summary, changes: r.count, nochange: saved.nochange });
    return { title: saved.title || page.title, revid: saved.revid, nochange: saved.nochange, count: r.count, changedSince: reviewed !== undefined && reviewed !== page.revid };
  });
}
