import { prisma } from '@wi/db';
import { Worker, type Job } from 'bullmq';
import { analyze, edit, fresh, interlanguageTemplates, NS, readPage, seal, siteInfo, unseal, type Token } from '@wi/core';
import { QUEUE, summary, type FixOptions, SITE_NAME } from '@wi/shared';

function redisConnection() {
  const url = process.env.WI_REDIS_URL;
  if (!url) return null;
  const u = new URL(url);
  return { host: u.hostname, port: Number(u.port || 6379), password: process.env.WI_REDIS_PASS || u.password || undefined, maxRetriesPerRequest: null };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function finish(runId: number, status: 'done' | 'stopped' | 'failed') {
  await prisma.run.updateMany({ where: { id: runId, status: { in: ['queued', 'running'] } }, data: { status } });
  await prisma.run.update({ where: { id: runId }, data: { token: null } });
}

async function handle(job: Job<{ runId: number }>) {
  const runId = Number(job.data.runId);
  const run = await prisma.run.findUnique({ where: { id: runId } });
  if (!run) return;
  if (run.status !== 'queued' && run.status !== 'running') {
    await prisma.run.update({ where: { id: runId }, data: { token: null } });
    return;
  }
  let token = unseal<Token>(run.token);
  if (!token) {
    await finish(runId, 'failed');
    return;
  }
  try {
    const { options, extraWrappers } = JSON.parse(run.options) as { options: FixOptions; extraWrappers: string[] };
    const [target, source] = await Promise.all([siteInfo(run.wiki), siteInfo(run.source)]);
    const wrappers = [...new Set([...(await interlanguageTemplates(target)), ...(extraWrappers || [])])];
    await prisma.run.update({ where: { id: runId }, data: { status: 'running' } });
    const items = await prisma.runItem.findMany({ where: { runId, status: 'pending' }, orderBy: { pos: 'asc' } });
    for (const item of items) {
      const now = await prisma.run.findUnique({ where: { id: runId }, select: { status: true } });
      if (!now || now.status !== 'running') {
        await finish(runId, 'stopped');
        return;
      }
      let saved = false;
      try {
        const page = await readPage(target, item.title);
        if (!page) {
          await prisma.runItem.update({ where: { id: item.id }, data: { status: 'error', note: `${item.title} was not found on ${target.dbname}.` } });
        } else {
          const result = await analyze(page.text, { source, target, wrappers }, options);
          const changes = result.changes.length;
          const templates = result.missing.filter((m) => m.ns === NS.template);
          if (!changes || result.text === page.text) {
            await prisma.runItem.update({ where: { id: item.id }, data: { status: 'unchanged', changes: 0 } });
          } else if (templates.length) {
            await prisma.runItem.update({ where: { id: item.id }, data: { status: 'missing', changes, note: templates.map((m) => m.suggested || m.title).join(', ') } });
          } else {
            const refreshed = await fresh(token);
            if (refreshed !== token) {
              token = refreshed;
              await prisma.run.updateMany({ where: { id: runId, status: 'running' }, data: { token: seal(token) } });
            }
            const sum = summary(target.lang, 'fix', { n: changes });
            const r = await edit(target.api, token, { title: page.title, text: result.text, summary: sum, baseRevid: page.revid, minor: true });
            if (!r.nochange) await prisma.edit.create({ data: { userId: run.userId, tool: 'fixer', wiki: target.dbname, title: r.title || page.title, revid: r.revid, summary: sum, changes } }).catch(() => undefined);
            await prisma.runItem.update({ where: { id: item.id }, data: r.nochange ? { status: 'unchanged', changes: 0 } : { status: 'saved', changes, revid: r.revid } });
            saved = !r.nochange;
          }
        }
      } catch (err) {
        await prisma.runItem.update({ where: { id: item.id }, data: { status: 'error', note: (err as Error).message.slice(0, 2000) } });
      }
      await prisma.run.update({ where: { id: runId }, data: { done: { increment: 1 } } });
      if (saved) await sleep(1000);
    }
    await finish(runId, 'done');
  } catch (err) {
    console.error(`Run ${runId} failed:`, err);
    await finish(runId, 'failed');
  }
}

const connection = redisConnection();
if (!connection) {
  console.error('WI_REDIS_URL is not set; the worker has nothing to do.');
  process.exit(1);
}

const worker = new Worker(QUEUE, handle, { connection, prefix: process.env.WI_REDIS_PREFIX || 'wi', concurrency: 1 });
worker.on('failed', (job, err) => console.error(`Job ${job?.id} failed:`, err.message));
worker.on('ready', () => console.log(`${SITE_NAME} worker listening on queue "${QUEUE}".`));

const stop = async () => {
  await worker.close();
  await prisma.$disconnect();
  process.exit(0);
};
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
