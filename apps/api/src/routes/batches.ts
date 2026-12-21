import type { FastifyInstance, FastifyRequest } from 'fastify';
import { SUMMARY_TAIL } from '@wi/shared';
import { prisma, type BatchItem, type BatchRun } from '@wi/db';
import { batchRights, fresh, reverseBatchItem, rollbackReason, siteInfo, type BatchOp, type BatchProtection, type Token } from '@wi/core';
import { logEdit } from '../edits';
import { HttpError, body, tokenOf } from '../http';

interface Job { paused: boolean; stop: boolean; wake: (() => void) | null }
const jobs = new Map<number, Job>();
const ACTIVE = new Set(['rolling', 'paused']);

const parse = <T>(s: string, fallback: T): T => {
  try { return JSON.parse(s) as T; } catch { return fallback; }
};

function runId(v: unknown): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new HttpError(404, 'No such batch.', 'notfound');
  return n;
}

const itemView = (i: BatchItem) => ({
  id: i.id, pos: i.pos, op: i.op, title: i.title, target: i.target, baseRevid: i.baseRevid, revid: i.revid,
  existed: i.existed, created: i.created, deleted: i.deleted, protection: parse<BatchProtection[]>(i.protection, []),
  summary: i.summary, rollback: i.rollback, rollbackNote: i.rollbackNote, rollbackRevid: i.rollbackRevid,
  at: i.at.toISOString(), rolledAt: i.rolledAt ? i.rolledAt.toISOString() : null,
});

function counts(items: Pick<BatchItem, 'rollback' | 'op'>[]) {
  const c = { done: 0, skipped: 0, conflict: 0, failed: 0, ops: {} as Record<string, number> };
  for (const i of items) {
    if (i.rollback === 'done' || i.rollback === 'skipped' || i.rollback === 'conflict' || i.rollback === 'failed') c[i.rollback]++;
    c.ops[i.op] = (c.ops[i.op] || 0) + 1;
  }
  return c;
}

const runView = (r: BatchRun, items: Pick<BatchItem, 'rollback' | 'op'>[]) => ({
  id: r.id, tool: r.tool, wiki: r.wiki, label: r.label, status: r.status, total: r.total, delayMs: r.delayMs,
  createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(), counts: counts(items),
});

async function settle(r: BatchRun): Promise<BatchRun> {
  if (!ACTIVE.has(r.status) || jobs.has(r.id)) return r;
  return prisma.batchRun.update({ where: { id: r.id }, data: { status: 'stopped' } });
}

async function finalStatus(id: number): Promise<string> {
  const items = await prisma.batchItem.findMany({ where: { runId: id }, select: { rollback: true } });
  const back = items.filter((i) => i.rollback === 'done' || i.rollback === 'skipped').length;
  if (items.length && back === items.length) return 'rolled';
  return items.some((i) => i.rollback) ? 'partial' : 'recorded';
}

function pause(job: Job, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(() => { job.wake = null; resolve(); }, ms);
    job.wake = () => { clearTimeout(t); job.wake = null; resolve(); };
  });
}

async function rollback(app: FastifyInstance, run: BatchRun, start: Token, only: Set<number> | null) {
  const job: Job = { paused: false, stop: false, wake: null };
  jobs.set(run.id, job);
  const req = { session: { userId: run.userId }, log: app.log } as unknown as FastifyRequest;
  let token = start;
  try {
    const target = await siteInfo(run.wiki);
    const rights = await batchRights(target.api, token);
    const reason = rollbackReason(target.lang, run.id, SUMMARY_TAIL);
    const items = await prisma.batchItem.findMany({ where: { runId: run.id }, orderBy: { pos: 'desc' } });
    const todo = items.filter((i) => i.rollback !== 'done' && i.rollback !== 'skipped' && (!only || only.has(i.id)));
    for (let n = 0; n < todo.length; n++) {
      while (job.paused && !job.stop) await pause(job, 60_000);
      if (job.stop) break;
      const i = todo[n];
      let data: { rollback: string; rollbackNote: string | null; rollbackRevid: number | null };
      try {
        token = await fresh(token);
        const r = await reverseBatchItem(target, token, {
          op: i.op as BatchOp, title: i.title, target: i.target, baseRevid: i.baseRevid, revid: i.revid, created: i.created,
          protection: parse<BatchProtection[]>(i.protection, []), applied: parse<string[]>(i.applied, []),
        }, reason, rights);
        data = { rollback: r.status, rollbackNote: r.note || null, rollbackRevid: r.revid ?? null };
        if (r.status === 'done' && r.revid) await logEdit(req, { tool: run.tool, wiki: run.wiki, title: i.title, revid: r.revid, summary: reason, changes: 1 });
      } catch (e) {
        data = { rollback: 'failed', rollbackNote: (e as Error).message.slice(0, 255), rollbackRevid: null };
      }
      await prisma.batchItem.update({ where: { id: i.id }, data: { ...data, rolledAt: new Date() } });
      if (n < todo.length - 1 && !job.stop) {
        const cur = await prisma.batchRun.findUnique({ where: { id: run.id }, select: { delayMs: true } });
        await pause(job, cur?.delayMs ?? run.delayMs);
      }
    }
  } catch (e) {
    app.log.error(`Batch rollback ${run.id} failed: ${(e as Error).message}`);
  } finally {
    jobs.delete(run.id);
    const status = job.stop ? 'stopped' : await finalStatus(run.id);
    await prisma.batchRun.update({ where: { id: run.id }, data: { status } }).catch(() => undefined);
  }
}

const delayOf = (v: unknown, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(60_000, Math.max(1000, Math.round(n))) : fallback;
};

export default async function batchesRoutes(app: FastifyInstance) {
  const own = async (req: FastifyRequest) => {
    const r = await prisma.batchRun.findFirst({ where: { id: runId((req.params as { id: string }).id), userId: req.session.userId! } });
    if (!r) throw new HttpError(404, 'No such batch.', 'notfound');
    return settle(r);
  };

  app.get('/api/batches', { config: { login: true } }, async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const limit = Math.min(100, Math.max(1, Number(q.limit) || 30));
    const before = Number(q.before) || undefined;
    const rows = await prisma.batchRun.findMany({
      where: { userId: req.session.userId!, ...(before && { id: { lt: before } }), ...(q.wiki && { wiki: q.wiki.slice(0, 64) }) },
      orderBy: { id: 'desc' },
      take: limit + 1,
      include: { items: { select: { rollback: true, op: true } } },
    });
    const runs = await Promise.all(rows.slice(0, limit).map(async (r) => runView(await settle(r), r.items)));
    return { runs, next: rows.length > limit ? rows[limit - 1].id : null };
  });

  app.get('/api/batches/:id', { config: { login: true } }, async (req) => {
    const r = await own(req);
    const items = await prisma.batchItem.findMany({ where: { runId: r.id }, orderBy: { pos: 'asc' } });
    return { ...runView(r, items), items: items.map(itemView) };
  });

  app.post('/api/batches/:id/rollback', { config: { login: true } }, async (req) => {
    const r = await own(req);
    if (ACTIVE.has(r.status)) throw new HttpError(409, 'This batch is already being rolled back.', 'busy');
    const b = body(req);
    let only: Set<number> | null = null;
    if (b.items !== undefined) {
      if (!Array.isArray(b.items) || !b.items.length || b.items.length > 5000) throw new HttpError(400, 'Choose the pages to roll back.', 'badinput');
      only = new Set(b.items.map(Number).filter((n) => Number.isInteger(n) && n > 0));
    }
    const token = await tokenOf(req);
    const run = await prisma.batchRun.update({ where: { id: r.id }, data: { status: 'rolling', delayMs: delayOf(b.delayMs, r.delayMs) } });
    void rollback(app, run, token, only).catch((e) => app.log.error(`Batch rollback ${run.id}: ${(e as Error).message}`));
    return { ok: true, status: run.status };
  });

  app.post('/api/batches/:id/pause', { config: { login: true } }, async (req) => {
    const r = await own(req);
    const job = jobs.get(r.id);
    if (!job) return { ok: true, status: r.status };
    job.paused = true;
    await prisma.batchRun.update({ where: { id: r.id }, data: { status: 'paused' } });
    return { ok: true, status: 'paused' };
  });

  app.post('/api/batches/:id/resume', { config: { login: true } }, async (req) => {
    const r = await own(req);
    const job = jobs.get(r.id);
    if (!job) return { ok: true, status: r.status };
    job.paused = false;
    job.wake?.();
    await prisma.batchRun.update({ where: { id: r.id }, data: { status: 'rolling' } });
    return { ok: true, status: 'rolling' };
  });

  app.post('/api/batches/:id/stop', { config: { login: true } }, async (req) => {
    const r = await own(req);
    const job = jobs.get(r.id);
    if (job) {
      job.stop = true;
      job.wake?.();
    }
    return { ok: true };
  });

  app.post('/api/batches/:id/delay', { config: { login: true } }, async (req) => {
    const r = await own(req);
    const delayMs = delayOf(body(req).delayMs, r.delayMs);
    await prisma.batchRun.update({ where: { id: r.id }, data: { delayMs } });
    return { ok: true, delayMs };
  });
}
