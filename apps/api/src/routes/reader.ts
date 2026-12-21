import type { FastifyInstance } from 'fastify';
import { SITE_NAME } from '@wi/shared';
import { readerDiff, readerHistory, readerHosts, readerPage, readerSearch, readerSuggest, readerWiki, siteInfo } from '@wi/core';
import { bad, revid } from '../http';

const HOST = /^[a-z0-9.-]{3,80}$/;

function str(v: unknown, max: number): string {
  const s = typeof v === 'string' ? v.trim() : '';
  if (s.length > max) throw bad('The value is too long.');
  return s;
}

async function wikiOf(v: unknown) {
  const host = str(v, 80).toLowerCase();
  if (!HOST.test(host)) throw bad('Give a wiki host name, like en.wikipedia.org.', 'badhost');
  const w = await readerWiki(host);
  return { host, site: await siteInfo(w.dbname) };
}

let hostMap: { at: number; map: Map<string, string> } | null = null;
async function dbOf(): Promise<(h: string) => string | undefined> {
  if (!hostMap || Date.now() - hostMap.at > 3_600_000) hostMap = { at: Date.now(), map: await readerHosts() };
  const m = hostMap.map;
  return (h) => m.get(h.toLowerCase());
}

export default async function readerRoutes(app: FastifyInstance) {
  app.get('/api/reader/page', async (req, reply) => {
    const q = req.query as Record<string, unknown>;
    const { host, site } = await wikiOf(q.host);
    const oldid = revid(q.oldid);
    const page = await readerPage(site, host, str(q.title, 255).replace(/_/g, ' '), { oldid, dbOf: await dbOf() });
    reply.header('Cache-Control', oldid ? 'private, max-age=86400' : 'private, max-age=60');
    return page;
  });

  app.get('/api/reader/manifest', async (_req, reply) => {
    reply.header('Content-Type', 'application/manifest+json; charset=utf-8');
    reply.header('Cache-Control', 'public, max-age=86400');
    return JSON.stringify({
      name: SITE_NAME,
      short_name: SITE_NAME,
      start_url: '/',
      scope: '/',
      display: 'standalone',
      background_color: '#ffffff',
      theme_color: '#3366cc',
      icons: [{ src: '/mark.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
    });
  });

  app.get('/api/reader/wiki', async (req, reply) => {
    const q = req.query as Record<string, unknown>;
    const host = str(q.host, 80).toLowerCase();
    if (!HOST.test(host)) throw bad('Give a wiki host name, like en.wikipedia.org.', 'badhost');
    const w = await readerWiki(host);
    reply.header('Cache-Control', 'private, max-age=86400');
    return { host, dbname: w.dbname, name: w.name, lang: w.lang };
  });

  app.get('/api/reader/history', async (req, reply) => {
    const q = req.query as Record<string, unknown>;
    const { site } = await wikiOf(q.host);
    const title = str(q.title, 255);
    if (!title) throw bad('Give a title.');
    const cont = str(q.cont, 40);
    if (cont && !/^\d{14}\|\d+$/.test(cont)) throw bad('Bad continue key.');
    reply.header('Cache-Control', 'private, max-age=30');
    return readerHistory(site, title, cont || undefined);
  });

  app.get('/api/reader/diff', async (req, reply) => {
    const q = req.query as Record<string, unknown>;
    const { host, site } = await wikiOf(q.host);
    const to = revid(q.to);
    if (!to) throw bad('Give a revision.');
    reply.header('Cache-Control', 'private, max-age=86400');
    return readerDiff(site, host, to, revid(q.from));
  });

  app.get('/api/reader/search', async (req) => {
    const q = req.query as Record<string, unknown>;
    const { host, site } = await wikiOf(q.host);
    const text = str(q.q, 300);
    if (!text) return { hits: [] };
    return { hits: await readerSearch(site, host, text) };
  });

  app.get('/api/reader/suggest', async (req, reply) => {
    const q = req.query as Record<string, unknown>;
    const { site } = await wikiOf(q.host);
    reply.header('Cache-Control', 'private, max-age=300');
    return { titles: await readerSuggest(site, str(q.q, 200)) };
  });
}
