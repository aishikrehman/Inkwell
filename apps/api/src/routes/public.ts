import fs from 'fs';
import path from 'path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ROOT } from '@wi/db';
import { SITE_FILE } from '@wi/shared';
import { analyze, fetchList, interlanguageTemplates, LIST_KINDS, prepareImport, readPage, toSourceTitles, wikis, WikiError, type ListKind } from '@wi/core';
import { bad, body, engine, fixOptions, names, site, title } from '../http';
import { params as listParams } from './lists';

declare module 'fastify' {
  interface FastifyContextConfig {
    public?: boolean;
  }
}

const GADGET = path.join(ROOT, 'apps', 'gadget', 'dist');
const JS = 'application/javascript; charset=utf-8';
const FILES: Record<string, string> = {
  [`${SITE_FILE}.js`]: JS,
  [`${SITE_FILE}.readable.js`]: JS,
  [`${SITE_FILE}-all.js`]: JS,
  [`${SITE_FILE}-all.readable.js`]: JS,
  [`${SITE_FILE}.css`]: 'text/css; charset=utf-8',
};
const ORIGIN = /^https:\/\/([a-z0-9-]+\.)*(wikipedia|wikimedia|wiktionary|wikibooks|wikiquote|wikisource|wikinews|wikiversity|wikivoyage|mediawiki|wikifunctions)\.org$|^https:\/\/www\.wikidata\.org$/;
const MAX_TEXT = 2 * 1024 * 1024;
export const limited = (max: number) => ({ public: true, rateLimit: { max, timeWindow: '1 minute' } });
const KINDS = ['link', 'category', 'template', 'wrapper'] as const;
type Kind = (typeof KINDS)[number];
const skipList = (v: unknown) => (Array.isArray(v) ? v : []).slice(0, 500).flatMap((x: unknown) => {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
  return (KINDS as readonly string[]).includes(String(o.kind)) && typeof o.from === 'string' ? [{ kind: o.kind as Kind, from: o.from.slice(0, 300) }] : [];
});
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : undefined);

export function cors(req: FastifyRequest, reply: FastifyReply) {
  reply.header('Vary', 'Origin');
  const origin = req.headers.origin;
  if (typeof origin !== 'string' || !ORIGIN.test(origin)) return false;
  reply.header('Access-Control-Allow-Origin', origin);
  return true;
}

export default async function publicRoutes(app: FastifyInstance) {
  app.addHook('onRequest', async (req, reply) => {
    if (req.url.startsWith('/api/v1/')) cors(req, reply);
  });

  app.options('/api/v1/*', { config: limited(120) }, async (req, reply) => {
    if (!cors(req, reply)) return reply.code(403).send({ error: 'Origin not allowed.', code: 'origin' });
    return reply
      .header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
      .header('Access-Control-Allow-Headers', 'Content-Type')
      .header('Access-Control-Max-Age', '86400')
      .code(204)
      .send();
  });

  app.get('/api/v1/wikis', { config: limited(30) }, async (req, reply) => {
    reply.header('Cache-Control', 'public, max-age=3600');
    return { wikis: [...(await wikis()).values()].sort((a, b) => a.dbname.localeCompare(b.dbname)) };
  });

  app.get('/api/v1/wrappers', { config: limited(60) }, async (req) => {
    const target = await site((req.query as Record<string, unknown>).wiki);
    return { names: await interlanguageTemplates(target) };
  });

  app.post('/api/v1/analyze', { config: limited(60) }, async (req) => {
    const b = body(req);
    const [target, source] = await Promise.all([site(b.wiki), site(b.source)]);
    let content: string;
    let page: { title: string; revid: number } | null = null;
    if (typeof b.text === 'string') {
      if (b.text.length > MAX_TEXT) throw bad('The page text is too long.');
      content = b.text;
    } else {
      const t = title(b.title);
      const found = await readPage(target, t);
      if (!found) throw new WikiError('missingtitle', `${t} was not found on ${target.dbname}.`);
      content = found.text;
      page = { title: found.title, revid: found.revid };
    }
    const auto = await interlanguageTemplates(target);
    const wrappers = [...new Set([...auto, ...names(b.extraWrappers)])];
    const result = await analyze(content, { source, target, wrappers, skip: skipList(b.skip) }, fixOptions(b.options));
    return { ...(page || {}), text: result.text, changes: result.changes, missing: result.missing };
  });

  app.post('/api/v1/lists', { config: limited(30) }, async (req) => {
    const b = body(req);
    const kind = String(b.kind) as ListKind;
    if (!LIST_KINDS.includes(kind) || kind === 'watchlist') throw bad('Unknown list kind.');
    const wiki = await site(b.wiki);
    const limit = Math.min(num(b.limit) ?? 500, 5000);
    const result = await fetchList(wiki, kind, listParams(b.params), limit);
    if (b.mapTo) {
      const to = await site(b.mapTo);
      return { titles: toSourceTitles(wiki, to, result.titles), truncated: result.truncated };
    }
    return result;
  });

  app.post('/api/v1/import/prepare', { config: limited(20) }, async (req) => {
    const b = body(req);
    const [source, target] = await Promise.all([site(b.source), site(b.wiki)]);
    return prepareImport(source, target, title(b.title), engine(b.engine), b.translateTitle === true);
  });

  const sendGadget = async (reply: FastifyReply, file: string, type: string) => {
    const data = await fs.promises.readFile(path.join(GADGET, file)).catch(() => null);
    if (!data) return reply.code(404).send({ error: 'Not found.', code: 'notfound' });
    return reply
      .type(type)
      .header('Cache-Control', 'public, max-age=300')
      .header('Access-Control-Allow-Origin', '*')
      .header('X-Content-Type-Options', 'nosniff')
      .send(data);
  };

  app.get('/gadget/:file', { config: limited(120) }, async (req, reply) => {
    const file = (req.params as Record<string, string>).file;
    const type = FILES[file];
    if (!type) return reply.code(404).send({ error: 'Not found.', code: 'notfound' });
    return sendGadget(reply, file, type);
  });

  app.get('/gadget/tools/:file', { config: limited(240) }, async (req, reply) => {
    const m = /^([a-z]+)\.js$/.exec((req.params as Record<string, string>).file);
    if (!m) return reply.code(404).send({ error: 'Not found.', code: 'notfound' });
    return sendGadget(reply, path.join('tools', `${m[1]}.js`), 'application/javascript; charset=utf-8');
  });
}
