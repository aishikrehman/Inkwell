import type { FastifyRequest } from 'fastify';
import { prisma } from '@wi/db';
import type { BatchOp, PagePrior } from '@wi/core';

export interface BatchRecordInput {
  tool: string;
  wiki: string;
  op: BatchOp;
  title: string;
  target?: string | null;
  revid?: number | null;
  baseRevid?: number | null;
  nochange?: boolean;
  created?: boolean;
  prior?: PagePrior | null;
  applied?: string[];
  summary?: string;
}

const WINDOW = 15 * 60_000;
const chains = new Map<number, Promise<unknown>>();

function serial<T>(userId: number, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(userId) || Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  chains.set(userId, next);
  next.finally(() => { if (chains.get(userId) === next) chains.delete(userId); }).catch(() => undefined);
  return next;
}

function clientKey(req: FastifyRequest): string | null {
  const b = req.body as Record<string, unknown> | null;
  const k = b && typeof b === 'object' ? b.batch : null;
  return typeof k === 'string' && /^[\w-]{1,64}$/.test(k) ? k : null;
}

async function runFor(userId: number, rec: BatchRecordInput, key: string | null): Promise<number> {
  const open = await prisma.batchRun.findFirst({
    where: key
      ? { userId, clientKey: key, tool: rec.tool, wiki: rec.wiki }
      : { userId, clientKey: null, tool: rec.tool, wiki: rec.wiki, status: 'recorded', updatedAt: { gt: new Date(Date.now() - WINDOW) } },
    orderBy: { id: 'desc' },
    select: { id: true, status: true },
  });
  if (open && open.status === 'recorded') return open.id;
  const run = await prisma.batchRun.create({ data: { userId, tool: rec.tool, wiki: rec.wiki, clientKey: key, label: (rec.summary || '').slice(0, 500) } });
  return run.id;
}

export async function recordBatch(req: FastifyRequest, rec: BatchRecordInput): Promise<void> {
  const userId = req.session?.userId;
  if (!userId || rec.nochange) return;
  if (rec.op === 'edit' && !rec.revid) return;
  const key = clientKey(req);
  await serial(userId, async () => {
    const runId = await runFor(userId, rec, key);
    const pos = await prisma.batchItem.count({ where: { runId } });
    const prior = rec.prior;
    await prisma.batchItem.create({
      data: {
        runId,
        pos,
        op: rec.op,
        title: (prior?.title || rec.title).slice(0, 512),
        target: rec.target ? rec.target.slice(0, 512) : null,
        baseRevid: rec.baseRevid ?? prior?.revid ?? null,
        revid: rec.revid ?? null,
        existed: prior ? prior.exists : !rec.created,
        created: !!rec.created,
        deleted: rec.op === 'delete',
        protection: JSON.stringify(prior?.protection || []),
        applied: JSON.stringify(rec.applied || []),
        summary: rec.summary || '',
      },
    });
    await prisma.batchRun.update({ where: { id: runId }, data: { total: pos + 1 } });
  }).catch((err) => req.log.error(`Batch record failed: ${(err as Error).message}`));
}
