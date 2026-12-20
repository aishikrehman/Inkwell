import crypto from 'crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { prisma } from '@wi/db';
import { seal, unseal, type Token } from '@wi/core';

export const COOKIE = 'wi.sid';
const MAX_AGE = 30 * 24 * 3600 * 1000;
const production = process.env.NODE_ENV === 'production';
const secret = () => process.env.SESSION_SECRET || '';

export interface SessionData {
  userId?: number;
  username?: string;
  csrf?: string;
  token?: Token;
  lang?: string;
  returnTo?: string;
  login?: Record<string, unknown>;
}

declare module 'fastify' {
  interface FastifyRequest {
    session: SessionData;
    resetSession(): void;
    endSession(): void;
  }
}

const sign = (v: string) => v + '.' + crypto.createHmac('sha256', secret()).update(v).digest('base64url');
function unsign(v: string): string | null {
  const id = v.slice(0, v.lastIndexOf('.'));
  const a = Buffer.from(sign(id));
  const b = Buffer.from(v);
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? id : null;
}

async function sessions(app: FastifyInstance) {
  app.decorateRequest('session', null as unknown as SessionData);
  app.decorateRequest('resetSession', null as unknown as () => void);
  app.decorateRequest('endSession', null as unknown as () => void);
  const state = new WeakMap<FastifyRequest, { id: string | null; stored: string; ended: boolean; old: string | null }>();

  app.addHook('onRequest', async (req) => {
    const raw = req.cookies[COOKIE];
    const id = raw ? unsign(raw) : null;
    let data: SessionData = {};
    let found: string | null = null;
    if (id) {
      const row = await prisma.session.findUnique({ where: { sid: id } });
      if (row && row.expiresAt > new Date()) {
        const parsed = JSON.parse(row.data) as SessionData & { sealed?: string };
        if (parsed.sealed) parsed.token = unseal<Token>(parsed.sealed) || undefined;
        delete parsed.sealed;
        data = parsed;
        found = id;
      }
    }
    const s = { id: found, stored: JSON.stringify(data), ended: false, old: null as string | null };
    state.set(req, s);
    req.session = data;
    req.resetSession = () => { s.old = s.id; s.id = null; s.stored = ''; req.session = {}; };
    req.endSession = () => { s.ended = true; };
  });

  app.addHook('onSend', async (req, reply, payload) => {
    const s = state.get(req);
    if (!s) return payload;
    if (s.old) await prisma.session.deleteMany({ where: { sid: s.old } });
    if (s.ended) {
      if (s.id) await prisma.session.deleteMany({ where: { sid: s.id } });
      reply.clearCookie(COOKIE, { path: '/' });
      return payload;
    }
    const now = JSON.stringify(req.session);
    if (now === s.stored && (s.id || now === '{}')) return payload;
    s.id ||= crypto.randomBytes(24).toString('base64url');
    const { token, ...rest } = req.session;
    const data = JSON.stringify(token ? { ...rest, sealed: seal(token) } : rest);
    const expiresAt = new Date(Date.now() + MAX_AGE);
    await prisma.session.upsert({ where: { sid: s.id }, create: { sid: s.id, data, expiresAt }, update: { data, expiresAt } });
    reply.setCookie(COOKIE, sign(s.id), { path: '/', httpOnly: true, sameSite: 'lax', secure: production, expires: expiresAt });
    return payload;
  });

  const timer = setInterval(() => prisma.session.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => undefined), 3600_000);
  timer.unref();
}

export default fp(sessions, { name: 'wi-sessions', dependencies: ['@fastify/cookie'] });

export const csrfFor = (req: FastifyRequest) => (req.session.csrf ||= crypto.randomBytes(24).toString('hex'));
