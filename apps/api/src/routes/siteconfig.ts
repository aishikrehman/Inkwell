import type { FastifyInstance } from 'fastify';
import { readSiteConfig } from '@wi/core';
import { site } from '../http';

export default async function siteConfigRoutes(app: FastifyInstance) {
  app.get('/api/siteconfig', async (req, reply) => {
    const q = req.query as Record<string, unknown>;
    const wiki = await site(q.wiki);
    const r = await readSiteConfig(wiki, { fresh: q.fresh === '1' });
    reply.header('Cache-Control', q.fresh === '1' ? 'no-cache' : 'public, max-age=300');
    return { wiki: wiki.dbname, ...r };
  });
}
