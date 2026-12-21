import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import Fastify, { type FastifyError, type FastifyReply, type FastifyRequest } from 'fastify';
import compress from '@fastify/compress';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { ROOT } from '@wi/db';
import { WikiError } from '@wi/core';
import sessions from './session';
import { HttpError } from './http';
import authRoutes from './routes/auth';
import fixRoutes from './routes/fix';
import importRoutes from './routes/importer';
import runRoutes from './routes/runs';
import kitcatRoutes from './routes/kitcat';
import mirrorRoutes from './routes/mirror';
import searchRoutes from './routes/search';
import workflowsRoutes from './routes/workflows';
import scriptsRoutes from './routes/scripts';
import studioRoutes from './routes/studio';
import sdcRoutes from './routes/sdc';
import lexemesRoutes from './routes/lexemes';
import sparqlRoutes from './routes/sparql';
import mediaxRoutes from './routes/mediax';
import clouddraftsRoutes from './routes/clouddrafts';
import readerRoutes from './routes/reader';
import blameRoutes from './routes/blame';
import missingRoutes from './routes/missing';
import stubsRoutes from './routes/stubs';
import infoboxRoutes from './routes/infobox';
import typosRoutes from './routes/typos';
import copyvioRoutes from './routes/copyvio';
import deletionRoutes from './routes/deletion';
import patrolRoutes from './routes/patrol';
import campaignRoutes from './routes/campaign';
import mentorRoutes from './routes/mentor';
import massmessageRoutes from './routes/massmessage';
import discussionRoutes from './routes/discussion';
import archiverRoutes from './routes/archiver';
import usersummaryRoutes from './routes/usersummary';
import inboxRoutes from './routes/inbox';
import meRoutes from './routes/me';
import batchesRoutes from './routes/batches';
import translateRoutes from './routes/translate';
import mediaRoutes from './routes/media';
import worklistsRoutes from './routes/worklists';
import healthRoutes from './routes/health';
import recipesRoutes from './routes/recipes';
import wikieditRoutes from './routes/wikiedit';
import wikieditTemplateRoutes from './routes/wikiedit-templates';
import wikieditMediaRoutes from './routes/wikiedit-media';
import wikieditVisualRoutes from './routes/wikiedit-visual';
import wikieditPreviewRoutes from './routes/wikiedit-preview';
import fileusageRoutes from './routes/fileusage';
import wsocrRoutes from './routes/wsocr';
import draftsRoutes from './routes/drafts';
import redirectsRoutes from './routes/redirects';
import batchmoveRoutes from './routes/batchmove';
import welcomeRoutes from './routes/welcome';
import pagecreatorRoutes from './routes/pagecreator';
import batchstatementsRoutes from './routes/batchstatements';
import disambigRoutes from './routes/disambig';
import batcheditRoutes from './routes/batchedit';
import wsindexRoutes from './routes/wsindex';
import filebatchRoutes from './routes/filebatch';
import sitelinksRoutes from './routes/sitelinks';
import wdmergeRoutes from './routes/wdmerge';
import reffillRoutes from './routes/reffill';
import taggerRoutes from './routes/tagger';
import labelsRoutes from './routes/labels';
import listRoutes from './routes/lists';
import publicRoutes from './routes/public';
import docsRoutes from './routes/docs';
import siteConfigRoutes from './routes/siteconfig';
import v1toolRoutes from './routes/v1tools';
import editRoutes from './edits';

const production = process.env.NODE_ENV === 'production';
const DIST = path.join(ROOT, 'apps', 'web', 'dist');

const FORBIDDEN = /^(permission|protected|cascadeprotected|blocked|autoblocked|globalblock|mwoauth|oauth|assert|badtoken|abusefilter|spamblacklist|titleblacklist|captcha|noedit|cantcreate|readonly|confirmemail|ratelimited)/;

function statusOf(err: unknown): { status: number; code: string } {
  if (err instanceof HttpError) return { status: err.status, code: err.code };
  if (err instanceof WikiError) {
    const c = err.code;
    if (c === 'missingtitle' || c === 'nosuchrevid') return { status: 404, code: c };
    if (c === 'articleexists' || c === 'editconflict') return { status: 409, code: c };
    if (c === 'unknownwiki' || c === 'invalidtitle' || c === 'badtitle') return { status: 400, code: c };
    if (FORBIDDEN.test(c)) return { status: 403, code: c };
    return { status: 502, code: c };
  }
  const e = err as FastifyError;
  if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) return { status: e.statusCode, code: e.code || 'badrequest' };
  return { status: 500, code: 'internal' };
}

const sameToken = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const hasOAuthReturn = (q: Record<string, unknown>) => (q.oauth_verifier !== undefined && q.oauth_token !== undefined) || (q.code !== undefined && q.state !== undefined);
const NOT_A_PAGE = /^\/(api|auth|login|logout|assets)(\/|$)/;

export async function buildApp({ logger = true }: { logger?: boolean } = {}) {
  const app = Fastify({ logger, bodyLimit: 8 * 1024 * 1024, trustProxy: production ? ['loopback', 'linklocal', 'uniquelocal'] : false });

  await app.register(compress, { threshold: 1024 });
  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  await app.register(sessions);

  app.addHook('preHandler', async (req: FastifyRequest) => {
    if (req.routeOptions.config?.public === true) return;
    const needsLogin = req.routeOptions.config?.login === true;
    if (needsLogin && (!req.session.userId || !req.session.token)) throw new HttpError(401, 'Log in first.', 'login');
    if (req.method !== 'POST' || (!needsLogin && !req.session.userId)) return;
    const sent = req.headers['x-csrf-token'];
    const want = req.session.csrf;
    if (typeof sent !== 'string' || !want || !sameToken(sent, want)) throw new HttpError(403, 'Your session token is out of date. Reload the page.', 'csrf');
  });

  app.setErrorHandler((err: unknown, req, reply) => {
    const { status, code } = statusOf(err);
    if (status >= 500) req.log.error(err);
    const message = status === 500 ? 'An unexpected error occurred.' : (err as Error).message;
    return reply.code(status).send({ error: message, code });
  });

  app.get('/healthz', async () => ({ ok: true }));
  await app.register(authRoutes);
  await app.register(fixRoutes);
  await app.register(importRoutes);
  await app.register(listRoutes);
  await app.register(editRoutes);
  await app.register(runRoutes);
  await app.register(kitcatRoutes);
  await app.register(mirrorRoutes);
  await app.register(searchRoutes);
  await app.register(workflowsRoutes);
  await app.register(scriptsRoutes);
  await app.register(studioRoutes);
  await app.register(sdcRoutes);
  await app.register(lexemesRoutes);
  await app.register(sparqlRoutes);
  await app.register(mediaxRoutes);
  await app.register(clouddraftsRoutes);
  await app.register(readerRoutes);
  await app.register(blameRoutes);
  await app.register(missingRoutes);
  await app.register(stubsRoutes);
  await app.register(infoboxRoutes);
  await app.register(typosRoutes);
  await app.register(copyvioRoutes);
  await app.register(deletionRoutes);
  await app.register(patrolRoutes);
  await app.register(campaignRoutes);
  await app.register(mentorRoutes);
  await app.register(massmessageRoutes);
  await app.register(discussionRoutes);
  await app.register(archiverRoutes);
  await app.register(usersummaryRoutes);
  await app.register(inboxRoutes);
  await app.register(meRoutes);
  await app.register(batchesRoutes);
  await app.register(translateRoutes);
  await app.register(mediaRoutes);
  await app.register(worklistsRoutes);
  await app.register(healthRoutes);
  await app.register(recipesRoutes);
  await app.register(wikieditRoutes);
  await app.register(wikieditTemplateRoutes);
  await app.register(wikieditMediaRoutes);
  await app.register(wikieditVisualRoutes);
  await app.register(wikieditPreviewRoutes);
  await app.register(fileusageRoutes);
  await app.register(wsocrRoutes);
  await app.register(draftsRoutes);
  await app.register(redirectsRoutes);
  await app.register(batchmoveRoutes);
  await app.register(welcomeRoutes);
  await app.register(pagecreatorRoutes);
  await app.register(batchstatementsRoutes);
  await app.register(disambigRoutes);
  await app.register(batcheditRoutes);
  await app.register(wsindexRoutes);
  await app.register(filebatchRoutes);
  await app.register(sitelinksRoutes);
  await app.register(wdmergeRoutes);
  await app.register(reffillRoutes);
  await app.register(taggerRoutes);
  await app.register(labelsRoutes);
  await app.register(publicRoutes);
  await app.register(docsRoutes);
  await app.register(siteConfigRoutes);
  await app.register(v1toolRoutes);

  const serves = production && fs.existsSync(path.join(DIST, 'index.html'));
  const sendIndex = (reply: FastifyReply) => reply.type('text/html; charset=utf-8').header('Cache-Control', 'no-cache').send(fs.createReadStream(path.join(DIST, 'index.html')));

  app.get('/', async (req, reply) => {
    const q = req.query as Record<string, unknown>;
    if (hasOAuthReturn(q)) return reply.redirect('/auth/callback' + req.url.slice(req.url.indexOf('?')));
    if (serves) return sendIndex(reply);
    throw new HttpError(404, 'Not found.', 'notfound');
  });

  if (serves) {
    await app.register(fastifyStatic, {
      root: DIST,
      index: false,
      wildcard: false,
      setHeaders: (res, file) => res.setHeader('Cache-Control', /[\\/]assets[\\/]/.test(file) ? 'public, max-age=31536000, immutable' : 'public, max-age=3600'),
    });
  }

  app.setNotFoundHandler((req, reply) => {
    const p = req.url.split('?')[0];
    if (serves && (req.method === 'GET' || req.method === 'HEAD') && !NOT_A_PAGE.test(p) && (/^\/(wiki|tool)\//.test(p) || !/\.[a-z0-9]{1,8}$/i.test(p))) {
      if (p.startsWith('/read/')) reply.header('X-Robots-Tag', 'noindex, follow');
      return sendIndex(reply);
    }
    return reply.code(404).send({ error: 'Not found.', code: 'notfound' });
  });

  return app;
}
