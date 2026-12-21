import type { FastifyInstance } from 'fastify';
import { call, checkCopyvio } from '@wi/core';
import { bad, revid, site } from '../http';

export default async function copyvioRoutes(app: FastifyInstance) {
  app.get('/api/copyvio/check', async (req) => {
    const q = req.query as Record<string, unknown>;
    const wiki = await site(q.wiki);
    const title = typeof q.title === 'string' ? q.title.replace(/_/g, ' ').trim().slice(0, 255) : '';
    const oldid = revid(q.oldid);
    if (!title && !oldid) throw bad('Give a page title or a revision id.');
    const url = typeof q.url === 'string' ? q.url.trim().slice(0, 2000) : '';
    return checkCopyvio(wiki, { title, oldid, url, engine: q.engine === '1', links: q.links !== '0', noCache: q.nocache === '1' });
  });

  app.get('/api/copyvio/newpages', async (req, reply) => {
    const q = req.query as Record<string, unknown>;
    const wiki = await site(q.wiki);
    const ns = /^\d+$/.test(String(q.ns ?? '')) ? Number(q.ns) : 0;
    const d = await call(wiki.api, { action: 'query', list: 'recentchanges', rctype: 'new', rcnamespace: ns, rcshow: '!bot|!redirect', rclimit: 50, rcprop: 'title|ids|user|timestamp|sizes' });
    reply.header('Cache-Control', 'public, max-age=60');
    return { pages: (d.query?.recentchanges || []).map((c: any) => ({ title: String(c.title), revid: Number(c.revid || 0), user: String(c.user || ''), timestamp: String(c.timestamp || ''), size: Number(c.newlen || 0) })) };
  });
}
