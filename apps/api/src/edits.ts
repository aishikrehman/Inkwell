import type { FastifyInstance, FastifyRequest } from 'fastify';
import { prisma } from '@wi/db';

const TOOLS = new Set(['fixer', 'importer', 'kitcat', 'labels', 'tagger', 'reffill', 'wdmerge', 'sitelinks', 'filebatch', 'wsindex', 'batchedit', 'disambig', 'batchstatements', 'pagecreator', 'welcome', 'batchmove', 'redirects', 'drafts', 'wsocr', 'fileusage', 'wikiedit']);

export async function logEdit(req: FastifyRequest, e: { tool: string; wiki: string; title: string; revid: number | null; summary: string; changes?: number; nochange?: boolean }) {
  const userId = req.session.userId;
  if (!userId || e.nochange) return;
  await prisma.edit.create({
    data: { userId, tool: TOOLS.has(e.tool) ? e.tool : 'fixer', wiki: e.wiki, title: e.title.slice(0, 512), revid: e.revid, summary: e.summary, changes: Math.max(0, Math.floor(e.changes || 0)) },
  }).catch((err) => req.log.error(`Edit log failed: ${err.message}`));
}

export default async function editRoutes(app: FastifyInstance) {
  app.get('/api/myedits', { config: { login: true } }, async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const limit = Math.min(500, Math.max(1, Number(q.limit) || 50));
    const before = Number(q.before) || undefined;
    const where = {
      userId: req.session.userId!,
      ...(before && { id: { lt: before } }),
      ...(q.tool && TOOLS.has(q.tool) && { tool: q.tool }),
      ...(q.wiki && { wiki: q.wiki.slice(0, 64) }),
    };
    const rows = await prisma.edit.findMany({ where, orderBy: { id: 'desc' }, take: limit + 1 });
    return {
      edits: rows.slice(0, limit).map((r) => ({ id: r.id, tool: r.tool, wiki: r.wiki, title: r.title, revid: r.revid, summary: r.summary, changes: r.changes, at: r.createdAt.toISOString() })),
      next: rows.length > limit ? rows[limit - 1].id : null,
    };
  });
}
