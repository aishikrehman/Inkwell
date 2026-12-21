import type { FastifyInstance, FastifyRequest } from 'fastify';
import { prisma } from '@wi/db';
import { assemble, call, diff, draftSpace, edit, existence, prepareTranslation, publishTitle, renderPreview, setSitelink, translateBlocks, translateOptions, translationSource, type GlossaryEntry, type RedMode, type SiteInfo } from '@wi/core';
import { summary } from '@wi/shared';
import { logEdit } from '../edits';
import { HttpError, bad, body, engine, revid, site, title, tokenOf } from '../http';

const MAX_BLOCKS = 80;
const MAX_MT_CHARS = 60_000;
const MAX_STATE = 4_000_000;
const MAX_PARTS = 2000;
const MODES = new Set<RedMode>(['translate', 'ill', 'plain']);
const WHERE = new Set(['main', 'user', 'draft']);

const notFound = () => new HttpError(404, 'This draft does not exist.', 'notfound');

function strings(v: unknown, max: number, what: string): string[] {
  if (!Array.isArray(v)) throw bad(`Give a list of ${what}.`);
  if (v.length > max) throw bad(`Give at most ${max} ${what}.`);
  return v.map((x) => (typeof x === 'string' ? x : ''));
}

function redList(v: unknown): { title: string; mode: RedMode }[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 2000).flatMap((x) => {
    const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
    return typeof o.title === 'string' && MODES.has(o.mode as RedMode) ? [{ title: o.title.slice(0, 255), mode: o.mode as RedMode }] : [];
  });
}

function glossary(v: unknown): GlossaryEntry[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 1000).flatMap((x) => {
    const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
    return typeof o.from === 'string' && typeof o.to === 'string' && o.from.trim() && o.to.trim() ? [{ from: o.from.slice(0, 200), to: o.to.slice(0, 200) }] : [];
  });
}

function where(v: unknown): 'main' | 'user' | 'draft' {
  const w = typeof v === 'string' ? v : 'main';
  if (!WHERE.has(w)) throw bad('Choose where to publish.');
  return w as 'main' | 'user' | 'draft';
}

const idOf = (req: FastifyRequest) => {
  const n = Number((req.params as Record<string, string>).id);
  if (!Number.isInteger(n) || n < 1) throw notFound();
  return n;
};

async function published(req: FastifyRequest, target: SiteInfo, source: SiteInfo) {
  const b = body(req);
  const sourceTitle = title(b.sourceTitle, 'source title');
  const sourceRevid = revid(b.sourceRevid);
  if (!sourceRevid) throw bad('Give the source revision id.');
  const parts = strings(b.parts, MAX_PARTS, 'parts');
  const text = assemble(parts);
  if (!text.trim()) throw bad('Nothing is translated yet.', 'notext');
  let full: string;
  try {
    full = publishTitle(target, where(b.where), title(b.title), req.session.username || null);
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === 'login') throw new HttpError(401, 'Log in first.', 'login');
    throw bad((err as Error).message, code || 'badinput');
  }
  const sum = summary(target.lang, 'translate', { source: translationSource(target, source, sourceTitle, sourceRevid) });
  return { b, full, text, sum, sourceTitle, sourceRevid };
}

export default async function translateRoutes(app: FastifyInstance) {
  app.post('/api/translate/load', async (req) => {
    const b = body(req);
    const [source, target] = await Promise.all([site(b.source), site(b.wiki)]);
    if (source.dbname === target.dbname) throw bad('Choose two different wikis.', 'samewiki');
    const r = await prepareTranslation(source, target, title(b.title), { engine: engine(b.engine), translateTitle: b.translateTitle === true });
    let draft = null;
    if (req.session.userId) {
      draft = await prisma.translationDraft.findUnique({
        where: { userId_source_wiki_sourceTitle: { userId: req.session.userId, source: source.dbname, wiki: target.dbname, sourceTitle: r.sourceTitle } },
        select: { id: true, progress: true, updatedAt: true, sourceRevid: true, status: true },
      });
    }
    return { ...r, draft, hasDraft: !!draftSpace(target) };
  });

  app.post('/api/translate/mt', async (req) => {
    const b = body(req);
    const [source, target] = await Promise.all([site(b.source), site(b.wiki)]);
    const blocks = strings(b.blocks, MAX_BLOCKS, 'blocks');
    if (blocks.reduce((n, x) => n + x.length, 0) > MAX_MT_CHARS) throw bad(`Send at most ${MAX_MT_CHARS.toLocaleString('en')} characters at once.`, 'toolong');
    const ill = typeof b.ill === 'string' ? b.ill.replace(/[{}|[\]]/g, '').trim().slice(0, 200) : null;
    const texts = await translateBlocks(blocks, translateOptions(source, target, engine(b.engine), { red: redList(b.red), ill, glossary: glossary(b.glossary) }));
    return { texts };
  });

  app.get('/api/translate/drafts', { config: { login: true } }, async (req) => {
    const rows = await prisma.translationDraft.findMany({
      where: { userId: req.session.userId! },
      orderBy: { updatedAt: 'desc' },
      take: 200,
      select: { id: true, source: true, wiki: true, sourceTitle: true, title: true, progress: true, status: true, publishedTitle: true, publishedRevid: true, updatedAt: true },
    });
    return { drafts: rows };
  });

  app.get('/api/translate/drafts/:id', { config: { login: true } }, async (req) => {
    const row = await prisma.translationDraft.findFirst({ where: { id: idOf(req), userId: req.session.userId! } });
    if (!row) throw notFound();
    let state: unknown = null;
    try { state = JSON.parse(row.state); } catch {}
    return { ...row, state };
  });

  app.post('/api/translate/drafts', { config: { login: true } }, async (req) => {
    const b = body(req);
    const [source, target] = await Promise.all([site(b.source), site(b.wiki)]);
    const sourceTitle = title(b.sourceTitle, 'source title');
    const sourceRevid = revid(b.sourceRevid);
    if (!sourceRevid) throw bad('Give the source revision id.');
    const t = typeof b.title === 'string' ? b.title.replace(/_/g, ' ').trim().slice(0, 255) : '';
    const state = JSON.stringify(b.state ?? {});
    if (state.length > MAX_STATE) throw bad('This draft is too big to save.', 'toolong');
    const progress = Math.max(0, Math.min(100, Math.round(Number(b.progress) || 0)));
    const userId = req.session.userId!;
    const key = { userId, source: source.dbname, wiki: target.dbname, sourceTitle };
    const row = await prisma.translationDraft.upsert({
      where: { userId_source_wiki_sourceTitle: key },
      create: { ...key, sourceRevid, title: t, progress, state },
      update: { sourceRevid, title: t, progress, state, status: 'draft' },
      select: { id: true, updatedAt: true },
    });
    return row;
  });

  app.post('/api/translate/drafts/:id/delete', { config: { login: true } }, async (req) => {
    const r = await prisma.translationDraft.deleteMany({ where: { id: idOf(req), userId: req.session.userId! } });
    if (!r.count) throw notFound();
    return { deleted: true };
  });

  app.post('/api/translate/review', async (req) => {
    const pre = body(req);
    const [source, target] = await Promise.all([site(pre.source), site(pre.wiki)]);
    const { full, text, sum } = await published(req, target, source);
    const exists = !!(await existence(target, [full])).get(full)?.exists;
    const [d, html] = await Promise.all([
      exists ? diff(target, full, text) : call(target.api, { action: 'compare', fromslots: 'main', 'fromtext-main': '', 'fromcontentmodel-main': 'wikitext', toslots: 'main', 'totext-main': text, 'tocontentmodel-main': 'wikitext', prop: 'diff' }, { post: true }).then((r) => r.compare?.body || ''),
      renderPreview(target, full, text),
    ]);
    return { title: full, text, diff: d, html, summary: sum, exists };
  });

  app.post('/api/translate/publish', { config: { login: true } }, async (req) => {
    const pre = body(req);
    const [source, target] = await Promise.all([site(pre.source), site(pre.wiki)]);
    const { b, full, text, sum, sourceTitle } = await published(req, target, source);
    const token = await tokenOf(req);
    const r = await edit(target.api, token, { title: full, text, summary: sum, createOnly: true });
    const saved = r.title || full;
    await logEdit(req, { tool: 'translate', wiki: target.dbname, title: saved, revid: r.revid, summary: sum, changes: 1, nochange: r.nochange });
    await prisma.translationDraft.updateMany({
      where: { userId: req.session.userId!, source: source.dbname, wiki: target.dbname, sourceTitle },
      data: { status: 'published', publishedTitle: saved.slice(0, 512), publishedRevid: r.revid },
    }).catch((err) => req.log.error(`Draft update failed: ${err.message}`));
    const qid = typeof b.qid === 'string' && /^Q\d+$/.test(b.qid) ? b.qid : null;
    if (!qid || where(b.where) !== 'main') return { revid: r.revid, title: saved, sitelink: 'none' as const };
    try {
      await setSitelink(token, qid, target.dbname, saved);
      return { revid: r.revid, title: saved, sitelink: 'set' as const };
    } catch (err) {
      return { revid: r.revid, title: saved, sitelink: 'failed' as const, sitelinkError: (err as Error).message };
    }
  });
}
