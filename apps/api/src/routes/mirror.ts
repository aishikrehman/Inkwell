import type { FastifyInstance } from 'fastify';
import { mirrorContribs, mirrorRandom, mirrorRecent, mirrorSpecial, readerWiki, siteInfo, talkTitle } from '@wi/core';
import { bad } from '../http';

const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const s = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

async function wikiOf(v: unknown) {
  const host = s(v, 80).toLowerCase();
  if (!HOST.test(host)) throw bad('Give a wiki host name, like en.wikipedia.org.', 'badhost');
  const w = await readerWiki(host);
  return { host, dbname: w.dbname, site: await siteInfo(w.dbname) };
}

const nsList = (v: unknown) => s(v, 200).split(/[|,]/).map(Number).filter((n) => Number.isInteger(n) && n >= 0).slice(0, 30);

export default async function mirrorRoutes(app: FastifyInstance) {
  app.get('/api/mirror/page', async (req, reply) => {
    const q = req.query as Record<string, unknown>;
    const { site } = await wikiOf(q.host);
    const title = s(q.title, 255).replace(/_/g, ' ');
    reply.header('Cache-Control', 'private, max-age=600');
    return { special: await mirrorSpecial(site, title), talk: talkTitle(site, title) };
  });

  app.get('/api/mirror/recent', async (req) => {
    const q = req.query as Record<string, unknown>;
    const { site } = await wikiOf(q.host);
    return mirrorRecent(site, { ns: nsList(q.ns), onlyNew: q.new === '1', hideBots: q.bots !== '1', cont: s(q.cont, 200) || undefined });
  });

  app.get('/api/mirror/contribs', async (req) => {
    const q = req.query as Record<string, unknown>;
    const { site } = await wikiOf(q.host);
    return mirrorContribs(site, s(q.user, 255), { cont: s(q.cont, 200) || undefined });
  });

  app.get('/api/mirror/random', async (req) => {
    const q = req.query as Record<string, unknown>;
    const { site } = await wikiOf(q.host);
    const ns = Number(q.ns);
    return { title: await mirrorRandom(site, Number.isInteger(ns) && ns >= 0 ? ns : 0) };
  });
}
