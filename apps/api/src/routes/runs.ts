import type { FastifyInstance } from 'fastify';
import { prisma, type Run, type RunItem } from '@wi/db';
import { seal } from '@wi/core';
import type { ItemStatus, RunStatus, RunView } from '@wi/shared';
import { fixQueue } from '../queue';
import { HttpError, body, fixOptions, names, site, titles, tokenOf } from '../http';

const view = (r: Run & { items: RunItem[] }): RunView => ({
  id: r.id,
  wiki: r.wiki,
  source: r.source,
  status: r.status as RunStatus,
  total: r.total,
  done: r.done,
  createdAt: r.createdAt.toISOString(),
  items: r.items.map((i) => ({ title: i.title, status: i.status as ItemStatus, changes: i.changes, note: i.note, revid: i.revid })),
});

const items = { orderBy: { pos: 'asc' as const } };

function runId(v: unknown): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new HttpError(404, 'No such run.', 'notfound');
  return n;
}

export default async function runRoutes(app: FastifyInstance) {
  app.post('/api/runs', { config: { login: true } }, async (req) => {
    const queue = fixQueue();
    if (!queue) throw new HttpError(503, 'Background runs are off.', 'nobackground');
    const b = body(req);
    const [target, source] = await Promise.all([site(b.wiki), site(b.source)]);
    const list = titles(b.titles);
    const token = await tokenOf(req);
    const run = await prisma.run.create({
      data: {
        userId: req.session.userId!,
        wiki: target.dbname,
        source: source.dbname,
        options: JSON.stringify({ options: fixOptions(b.options), extraWrappers: names(b.extraWrappers) }),
        token: seal(token),
        total: list.length,
        items: { create: list.map((title, pos) => ({ pos, title })) },
      },
    });
    try {
      await queue.add('fix', { runId: run.id });
    } catch (err) {
      await prisma.run.update({ where: { id: run.id }, data: { status: 'failed', token: null } });
      throw new HttpError(503, `Could not queue the run: ${(err as Error).message}`, 'nobackground');
    }
    return { id: run.id };
  });

  app.get('/api/runs', { config: { login: true } }, async (req) => {
    const runs = await prisma.run.findMany({ where: { userId: req.session.userId! }, orderBy: { createdAt: 'desc' }, take: 20, include: { items } });
    return { runs: runs.map(view) };
  });

  app.get('/api/runs/:id', { config: { login: true } }, async (req) => {
    const run = await prisma.run.findFirst({ where: { id: runId((req.params as { id: string }).id), userId: req.session.userId! }, include: { items } });
    if (!run) throw new HttpError(404, 'No such run.', 'notfound');
    return view(run);
  });

  app.post('/api/runs/:id/stop', { config: { login: true } }, async (req) => {
    const id = runId((req.params as { id: string }).id);
    const run = await prisma.run.findFirst({ where: { id, userId: req.session.userId! } });
    if (!run) throw new HttpError(404, 'No such run.', 'notfound');
    if (run.status === 'queued' || run.status === 'running') await prisma.run.update({ where: { id }, data: { status: 'stopped', token: null } });
    return { ok: true };
  });
}
