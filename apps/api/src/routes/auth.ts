import fs from 'fs';
import path from 'path';
import type { FastifyInstance } from 'fastify';
import { prisma, ROOT } from '@wi/db';
import { loginFinish, loginStart, oauthVersion } from '@wi/core';
import { LANGUAGES, pickLanguage, type Boot } from '@wi/shared';
import { csrfFor } from '../session';
import { fixQueue } from '../queue';
import { HttpError, body } from '../http';

const DICTS = path.join(ROOT, 'packages', 'shared', 'i18n');
const hasDictionary = (code: string) => /^[a-z]{2,3}(-[a-z0-9]+)*$/.test(code) && fs.existsSync(path.join(DICTS, `${code}.json`));
const localPath = (v: unknown) => (typeof v === 'string' && v.startsWith('/') && !v.startsWith('//') && !v.startsWith('/\\') && v.length <= 1000 ? v : undefined);

export default async function authRoutes(app: FastifyInstance) {
  app.get('/api/boot', async (req): Promise<Boot> => {
    const s = req.session;
    const user = s.userId && s.username && s.token ? { id: s.userId, username: s.username } : null;
    return {
      user,
      csrf: user ? csrfFor(req) : null,
      lang: s.lang || pickLanguage(req.headers['accept-language']),
      features: { background: !!fixQueue(), login: oauthVersion() !== 0 },
    };
  });

  app.get('/login/start', { config: { rateLimit: { max: 20, timeWindow: 60_000 } } }, async (req, reply) => {
    if (oauthVersion() === 0) throw new HttpError(503, 'Wikimedia login is not configured.', 'nologin');
    const start = await loginStart();
    req.session.login = start.state;
    req.session.returnTo = localPath((req.query as Record<string, unknown>).to);
    return reply.redirect(start.url);
  });

  app.get('/auth/callback', async (req, reply) => {
    const state = req.session.login;
    const to = req.session.returnTo || '/';
    const lang = req.session.lang;
    if (!state) return reply.redirect(to);
    const query = Object.fromEntries(Object.entries(req.query as Record<string, unknown>).map(([k, v]) => [k, typeof v === 'string' ? v : undefined]));
    const done = await loginFinish(state, query);
    if (!done) {
      delete req.session.login;
      return reply.redirect(to);
    }
    const { identity, token } = done;
    const user = await prisma.user.upsert({
      where: { wikimediaId: identity.wikimediaId },
      create: { wikimediaId: identity.wikimediaId, username: identity.username, language: lang || null },
      update: { username: identity.username, lastSeenAt: new Date() },
    });
    req.resetSession();
    req.session.userId = user.id;
    req.session.username = user.username;
    req.session.token = token;
    const chosen = lang || user.language || undefined;
    if (chosen) req.session.lang = chosen;
    return reply.redirect(to);
  });

  app.post('/logout', { config: { login: true } }, async (req) => {
    req.endSession();
    return { ok: true };
  });

  app.post('/api/lang', async (req) => {
    const lang = body(req).lang;
    if (typeof lang !== 'string' || !(LANGUAGES[lang] || hasDictionary(lang))) throw new HttpError(400, 'Unknown language.', 'badinput');
    req.session.lang = lang;
    if (req.session.userId) await prisma.user.update({ where: { id: req.session.userId }, data: { language: lang } });
    return { ok: true };
  });
}
