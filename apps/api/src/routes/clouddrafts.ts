import type { FastifyInstance } from 'fastify';
import { prisma } from '@wi/db';
import { bad, body } from '../http';

const MAX_TEXT = 2 * 1024 * 1024;
const MAX_BATCH = 100;
const MAX_LIVE = 1000;
const TOMBSTONE_DAYS = 30;
const WIKI = /^[a-z0-9_]{2,64}$/;

interface In { wiki: string; title: string; text: string; revid: number; at: Date; deleted: boolean }
interface Out { wiki: string; title: string; text: string; revid: number; at: number; deleted: boolean }

function parse(v: unknown): In {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  const wiki = typeof o.wiki === 'string' ? o.wiki.trim() : '';
  const title = typeof o.title === 'string' ? o.title.replace(/_/g, ' ').trim() : '';
  if (!WIKI.test(wiki)) throw bad('Bad wiki.');
  if (!title || title.length > 255) throw bad('Bad title.');
  const deleted = o.deleted === true;
  const text = deleted ? '' : typeof o.text === 'string' ? o.text : '';
  if (text.length > MAX_TEXT) throw bad('A draft is too long.');
  const revid = Number(o.revid) || 0;
  const at = Number(o.at);
  if (!Number.isFinite(at) || at <= 0) throw bad('Bad draft time.');
  return { wiki, title, text, revid: Number.isInteger(revid) && revid > 0 ? revid : 0, at: new Date(Math.min(at, Date.now() + 5 * 60_000)), deleted };
}

const out = (r: { wiki: string; title: string; text: string; baseRevid: number; editedAt: Date; deleted: boolean }): Out => ({
  wiki: r.wiki, title: r.title, text: r.deleted ? '' : r.text, revid: r.baseRevid, at: r.editedAt.getTime(), deleted: r.deleted,
});

export default async function cloudDraftsRoutes(app: FastifyInstance) {
  app.get('/api/clouddrafts', { config: { login: true } }, async (req) => {
    const rows = await prisma.cloudDraft.findMany({
      where: { userId: req.session.userId!, deleted: false },
      orderBy: { editedAt: 'desc' },
      take: MAX_LIVE,
      select: { wiki: true, title: true, baseRevid: true, editedAt: true, text: true },
    });
    return { drafts: rows.map((r) => ({ wiki: r.wiki, title: r.title, revid: r.baseRevid, at: r.editedAt.getTime(), size: r.text.length })) };
  });

  app.post('/api/clouddrafts/sync', { config: { login: true }, bodyLimit: 24 * 1024 * 1024 }, async (req) => {
    const b = body(req);
    const userId = req.session.userId!;
    const now = new Date();
    const since = typeof b.since === 'number' && b.since > 0 ? new Date(b.since) : null;
    const list = Array.isArray(b.drafts) ? b.drafts : [];
    if (list.length > MAX_BATCH) throw bad(`Send at most ${MAX_BATCH} drafts at a time.`);
    const incoming = list.map(parse);

    const lost: Out[] = [];
    let live = await prisma.cloudDraft.count({ where: { userId, deleted: false } });
    for (const d of incoming) {
      const key = { userId_wiki_title: { userId, wiki: d.wiki, title: d.title } };
      const cur = await prisma.cloudDraft.findUnique({ where: key });
      if (cur && cur.editedAt.getTime() >= d.at.getTime()) {
        if (cur.editedAt.getTime() > d.at.getTime()) lost.push(out(cur));
        continue;
      }
      if (!d.deleted && (!cur || cur.deleted)) {
        if (live >= MAX_LIVE) throw bad(`You can keep at most ${MAX_LIVE} drafts.`, 'toomany');
        live++;
      }
      if (d.deleted && cur && !cur.deleted) live--;
      if (!cur && d.deleted) {
        await prisma.cloudDraft.create({ data: { userId, wiki: d.wiki, title: d.title, text: '', baseRevid: d.revid, editedAt: d.at, deleted: true } });
        continue;
      }
      await prisma.cloudDraft.upsert({
        where: key,
        create: { userId, wiki: d.wiki, title: d.title, text: d.text, baseRevid: d.revid, editedAt: d.at, deleted: d.deleted },
        update: { text: d.text, baseRevid: d.revid, editedAt: d.at, deleted: d.deleted },
      });
    }

    await prisma.cloudDraft.deleteMany({ where: { userId, deleted: true, updatedAt: { lt: new Date(now.getTime() - TOMBSTONE_DAYS * 86_400_000) } } });

    const changed = await prisma.cloudDraft.findMany({
      where: { userId, ...(since ? { updatedAt: { gt: since } } : { deleted: false }) },
      orderBy: { updatedAt: 'asc' },
      take: MAX_LIVE,
    });
    const seen = new Set(changed.map((r) => `${r.wiki}|${r.title}`));
    return { now: now.getTime(), drafts: [...changed.map(out), ...lost.filter((l) => !seen.has(`${l.wiki}|${l.title}`))] };
  });
}
