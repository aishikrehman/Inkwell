import type { FastifyInstance, FastifyRequest } from 'fastify';
import { prisma } from '@wi/db';
import { HttpError, bad, body, site } from '../http';

export const CLAIM_MS = 30 * 60_000;
const MAX_ITEMS = 5000;
const STATES = new Set(['open', 'claimed', 'done', 'skipped']);

const notFound = () => new HttpError(404, 'This worklist does not exist.', 'notfound');
const cutoff = () => new Date(Date.now() - CLAIM_MS);
const ucfirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function str(v: unknown, max: number, name: string, required = false): string {
  const s = typeof v === 'string' ? v.trim() : '';
  if (required && !s) throw bad(`Give a ${name}.`);
  if (s.length > max) throw bad(`The ${name} is too long.`);
  return s;
}

function toolId(v: unknown): string | null {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) return null;
  if (!/^[a-z0-9][a-z0-9:_-]{0,63}$/i.test(s)) throw bad('Unknown tool or recipe.');
  return s;
}

function date(v: unknown, end: boolean): Date | null {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string') throw bad('Bad date.');
  const only = /^\d{4}-\d{2}-\d{2}$/.test(v);
  const d = new Date(only ? `${v}T00:00:00Z` : v);
  if (Number.isNaN(d.getTime())) throw bad('Bad date.');
  return only && end ? new Date(d.getTime() + 86_400_000 - 1) : d;
}

function pageTitles(v: unknown, allowEmpty = false): string[] {
  if (v === undefined || v === null) {
    if (allowEmpty) return [];
    throw bad('Give at least one title.');
  }
  if (!Array.isArray(v)) throw bad('Give a list of titles.');
  const out = [...new Set(v.filter((x): x is string => typeof x === 'string').map((x) => x.replace(/_/g, ' ').trim()).filter(Boolean))];
  if (!out.length && !allowEmpty) throw bad('Give at least one title.');
  if (out.length > MAX_ITEMS) throw bad(`Give at most ${MAX_ITEMS} titles.`);
  if (out.some((x) => x.length > 255)) throw bad('A title is too long.');
  return out;
}

const idOf = (req: FastifyRequest) => {
  const n = Number((req.params as Record<string, string>).id);
  if (!Number.isInteger(n) || n < 1) throw notFound();
  return n;
};

function itemId(v: unknown): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw bad('Bad item.');
  return n;
}

async function names(ids: (number | null | undefined)[]): Promise<Map<number, string>> {
  const want = [...new Set(ids.filter((x): x is number => typeof x === 'number'))];
  if (!want.length) return new Map();
  const users = await prisma.user.findMany({ where: { id: { in: want } }, select: { id: true, username: true } });
  return new Map(users.map((u) => [u.id, u.username]));
}

const live = (it: { status: string; claimedAt: Date | null }) => it.status === 'claimed' && !!it.claimedAt && it.claimedAt.getTime() > Date.now() - CLAIM_MS;
const shownStatus = (it: { status: string; claimedAt: Date | null }) => (it.status === 'claimed' && !live(it) ? 'open' : it.status);

export async function worklistSaved(userId: number, wiki: string, title: string, revid: number | null): Promise<void> {
  const variants = [...new Set([title, ucfirst(title)])];
  await prisma.worklistItem.updateMany({
    where: { claimedBy: userId, status: 'claimed', title: { in: variants }, worklist: { wiki, status: 'open' } },
    data: { status: 'done', doneBy: userId, doneAt: new Date(), revid },
  });
}

async function loadList(id: number) {
  const list = await prisma.worklist.findUnique({ where: { id }, include: { owner: { select: { username: true } } } });
  if (!list) throw notFound();
  return list;
}

async function owned(req: FastifyRequest) {
  const list = await loadList(idOf(req));
  if (list.ownerId !== req.session.userId) throw new HttpError(403, 'Only the owner of this worklist can change it.', 'notowner');
  return list;
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export default async function worklistRoutes(app: FastifyInstance) {
  app.get('/api/worklists', async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const scope = q.scope === 'mine' || q.scope === 'all' ? q.scope : 'open';
    if (scope === 'mine' && !req.session.userId) throw new HttpError(401, 'Log in first.', 'login');
    const where = {
      ...(scope === 'open' && { status: 'open' }),
      ...(scope === 'mine' && { ownerId: req.session.userId! }),
      ...(q.wiki && { wiki: q.wiki.slice(0, 64) }),
    };
    const lists = await prisma.worklist.findMany({ where, orderBy: { id: 'desc' }, take: 200, include: { owner: { select: { username: true } } } });
    const ids = lists.map((l) => l.id);
    const counts = ids.length ? await prisma.worklistItem.groupBy({ by: ['worklistId', 'status'], where: { worklistId: { in: ids } }, _count: { _all: true } }) : [];
    const tally = new Map<number, { total: number; done: number; skipped: number }>();
    for (const c of counts) {
      const r = tally.get(c.worklistId) || { total: 0, done: 0, skipped: 0 };
      r.total += c._count._all;
      if (c.status === 'done') r.done += c._count._all;
      if (c.status === 'skipped') r.skipped += c._count._all;
      tally.set(c.worklistId, r);
    }
    return {
      lists: lists.map((l) => ({
        id: l.id, wiki: l.wiki, name: l.name, task: l.task, tool: l.tool, status: l.status, owner: l.owner.username, mine: l.ownerId === req.session.userId,
        startsAt: iso(l.startsAt), endsAt: iso(l.endsAt), createdAt: l.createdAt.toISOString(), ...(tally.get(l.id) || { total: 0, done: 0, skipped: 0 }),
      })),
    };
  });

  app.get('/api/worklists/:id', async (req) => {
    const list = await loadList(idOf(req));
    const items = await prisma.worklistItem.findMany({ where: { worklistId: list.id }, orderBy: { pos: 'asc' } });
    const from = list.startsAt || list.createdAt;
    const edits = await prisma.edit.findMany({
      where: { wiki: list.wiki, title: { in: [...new Set(items.flatMap((i) => [i.title, ucfirst(i.title)]))] }, createdAt: { gte: from, ...(list.endsAt && { lte: list.endsAt }) } },
      select: { userId: true, title: true },
      take: 50_000,
    });
    const board = new Map<number, { edits: number; pages: Set<string> }>();
    for (const e of edits) {
      const r = board.get(e.userId) || { edits: 0, pages: new Set<string>() };
      r.edits++;
      r.pages.add(e.title);
      board.set(e.userId, r);
    }
    const people = new Map<number, { done: number; skipped: number; claimed: number }>();
    const person = (id: number) => { let r = people.get(id); if (!r) { r = { done: 0, skipped: 0, claimed: 0 }; people.set(id, r); } return r; };
    const counts = { total: items.length, open: 0, claimed: 0, done: 0, skipped: 0 };
    for (const it of items) {
      const s = shownStatus(it) as keyof typeof counts;
      counts[s]++;
      if (s === 'done' && it.doneBy) person(it.doneBy).done++;
      if (s === 'skipped' && it.doneBy) person(it.doneBy).skipped++;
      if (s === 'claimed' && it.claimedBy) person(it.claimedBy).claimed++;
    }
    const who = await names([...items.flatMap((i) => [i.claimedBy, i.doneBy]), ...board.keys()]);
    const me = req.session.userId;
    return {
      list: {
        id: list.id, wiki: list.wiki, name: list.name, task: list.task, tool: list.tool, status: list.status, owner: list.owner.username, mine: list.ownerId === me,
        startsAt: iso(list.startsAt), endsAt: iso(list.endsAt), createdAt: list.createdAt.toISOString(), updatedAt: list.updatedAt.toISOString(),
      },
      claimMinutes: CLAIM_MS / 60_000,
      items: items.map((it) => {
        const s = shownStatus(it);
        return {
          id: it.id, pos: it.pos, title: it.title, status: s,
          claimedBy: s === 'claimed' && it.claimedBy ? who.get(it.claimedBy) || null : null,
          claimExpires: s === 'claimed' && it.claimedAt ? new Date(it.claimedAt.getTime() + CLAIM_MS).toISOString() : null,
          doneBy: (s === 'done' || s === 'skipped') && it.doneBy ? who.get(it.doneBy) || null : null,
          doneAt: iso(it.doneAt), revid: it.revid,
          mine: !!me && ((s === 'claimed' && it.claimedBy === me) || ((s === 'done' || s === 'skipped') && it.doneBy === me)),
        };
      }),
      counts,
      people: [...people.entries()].map(([id, r]) => ({ user: who.get(id) || '?', ...r })).sort((a, b) => b.done - a.done || b.skipped - a.skipped || a.user.localeCompare(b.user)),
      leaderboard: [...board.entries()].map(([id, r]) => ({ user: who.get(id) || '?', edits: r.edits, pages: r.pages.size })).sort((a, b) => b.pages - a.pages || b.edits - a.edits || a.user.localeCompare(b.user)),
    };
  });

  app.post('/api/worklists', { config: { login: true } }, async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const list = pageTitles(b.titles);
    const startsAt = date(b.startsAt, false);
    const endsAt = date(b.endsAt, true);
    if (startsAt && endsAt && endsAt < startsAt) throw bad('The end date is before the start date.');
    const created = await prisma.worklist.create({
      data: {
        ownerId: req.session.userId!, wiki: wiki.dbname, name: str(b.name, 255, 'name', true), task: str(b.task, 5000, 'task'), tool: toolId(b.tool), startsAt, endsAt,
        items: { create: list.map((title, pos) => ({ title, pos })) },
      },
    });
    return { id: created.id };
  });

  app.post('/api/worklists/:id/update', { config: { login: true } }, async (req) => {
    const list = await owned(req);
    const b = body(req);
    const data: Record<string, unknown> = {};
    if (b.name !== undefined) data.name = str(b.name, 255, 'name', true);
    if (b.task !== undefined) data.task = str(b.task, 5000, 'task');
    if (b.tool !== undefined) data.tool = toolId(b.tool);
    if (b.startsAt !== undefined) data.startsAt = date(b.startsAt, false);
    if (b.endsAt !== undefined) data.endsAt = date(b.endsAt, true);
    if (b.status !== undefined) {
      if (b.status !== 'open' && b.status !== 'closed') throw bad('Bad status.');
      data.status = b.status;
    }
    const s = (data.startsAt !== undefined ? data.startsAt : list.startsAt) as Date | null;
    const e = (data.endsAt !== undefined ? data.endsAt : list.endsAt) as Date | null;
    if (s && e && e < s) throw bad('The end date is before the start date.');
    const add = pageTitles(b.add, true);
    const remove = Array.isArray(b.remove) ? b.remove.map(itemId) : [];
    await prisma.$transaction(async (tx) => {
      await tx.worklist.update({ where: { id: list.id }, data });
      if (remove.length) await tx.worklistItem.deleteMany({ where: { worklistId: list.id, id: { in: remove } } });
      if (add.length) {
        const have = await tx.worklistItem.findMany({ where: { worklistId: list.id }, select: { title: true, pos: true } });
        const known = new Set(have.map((h) => h.title));
        const fresh = add.filter((x) => !known.has(x));
        if (have.length + fresh.length > MAX_ITEMS) throw bad(`A worklist holds at most ${MAX_ITEMS} pages.`);
        let pos = have.reduce((m, h) => Math.max(m, h.pos), -1) + 1;
        if (fresh.length) await tx.worklistItem.createMany({ data: fresh.map((title) => ({ worklistId: list.id, title, pos: pos++ })) });
      }
    });
    return { ok: true };
  });

  app.post('/api/worklists/:id/delete', { config: { login: true } }, async (req) => {
    const list = await owned(req);
    await prisma.worklist.delete({ where: { id: list.id } });
    return { ok: true };
  });

  app.post('/api/worklists/:id/claim', { config: { login: true } }, async (req) => {
    const list = await loadList(idOf(req));
    if (list.status !== 'open') throw new HttpError(409, 'This worklist is closed.', 'closed');
    const b = body(req);
    const me = req.session.userId!;
    const free = () => ({ OR: [{ status: 'open' }, { status: 'claimed', claimedAt: { lt: cutoff() } }, { status: 'claimed', claimedBy: me }] });
    const take = async (id: number) => (await prisma.worklistItem.updateMany({ where: { id, worklistId: list.id, ...free() }, data: { status: 'claimed', claimedBy: me, claimedAt: new Date() } })).count > 0;
    if (b.next === true) {
      for (let tries = 0; tries < 5; tries++) {
        const it = await prisma.worklistItem.findFirst({ where: { worklistId: list.id, OR: [{ status: 'open' }, { status: 'claimed', claimedAt: { lt: cutoff() } }] }, orderBy: { pos: 'asc' } });
        if (!it) throw new HttpError(409, 'Every page on this worklist is done or claimed.', 'nothingleft');
        if (await take(it.id)) return { id: it.id, title: it.title, wiki: list.wiki };
      }
      throw new HttpError(409, 'Someone else has just claimed this page.', 'claimed');
    }
    const id = itemId(b.item);
    const it = await prisma.worklistItem.findFirst({ where: { id, worklistId: list.id } });
    if (!it) throw bad('Bad item.');
    if (it.status === 'done' || it.status === 'skipped') throw new HttpError(409, 'This page is already done.', 'done');
    if (!(await take(id))) throw new HttpError(409, 'Someone else has claimed this page.', 'claimed');
    return { id, title: it.title, wiki: list.wiki };
  });

  app.post('/api/worklists/:id/mark', { config: { login: true } }, async (req) => {
    const list = await loadList(idOf(req));
    const b = body(req);
    const id = itemId(b.item);
    const status = String(b.status);
    if (!STATES.has(status) || status === 'claimed') throw bad('Bad status.');
    const me = req.session.userId!;
    const it = await prisma.worklistItem.findFirst({ where: { id, worklistId: list.id } });
    if (!it) throw bad('Bad item.');
    const isOwner = list.ownerId === me;
    const holds = live(it) && it.claimedBy === me;
    const finishedByMe = (it.status === 'done' || it.status === 'skipped') && it.doneBy === me;
    if (!isOwner && !holds && !(status === 'open' && finishedByMe)) throw new HttpError(403, 'Claim this page first.', 'notclaimed');
    if (list.status !== 'open' && !isOwner) throw new HttpError(409, 'This worklist is closed.', 'closed');
    await prisma.worklistItem.update({
      where: { id },
      data: status === 'open'
        ? { status: 'open', claimedBy: null, claimedAt: null, doneBy: null, doneAt: null, revid: null }
        : { status, doneBy: live(it) && it.claimedBy ? it.claimedBy : me, doneAt: new Date() },
    });
    return { ok: true };
  });
}
