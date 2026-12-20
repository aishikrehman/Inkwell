import type { FastifyRequest } from 'fastify';
import { ALL_FIXES, type FixOptions, type MtEngine } from '@wi/shared';
import { fresh, siteInfo, wiki, type SiteInfo, type Token } from '@wi/core';

export class HttpError extends Error {
  constructor(public status: number, message: string, public code: string) {
    super(message);
  }
}

declare module 'fastify' {
  interface FastifyContextConfig {
    login?: boolean;
  }
}

export const bad = (message: string, code = 'badinput') => new HttpError(400, message, code);

export function body(req: FastifyRequest): Record<string, unknown> {
  const b = req.body;
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw bad('Send a JSON object.');
  return b as Record<string, unknown>;
}

export function title(v: unknown, name = 'title'): string {
  const t = typeof v === 'string' ? v.replace(/_/g, ' ').trim() : '';
  if (!t) throw bad(`Give a ${name}.`);
  if (t.length > 255) throw bad(`The ${name} is too long.`);
  return t;
}

export function text(v: unknown): string {
  if (typeof v !== 'string') throw bad('Give the page text.');
  return v;
}

export async function site(v: unknown): Promise<SiteInfo> {
  const w = await wiki(typeof v === 'string' ? v : '');
  return siteInfo(w.dbname);
}

export function fixOptions(v: unknown): FixOptions {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  const out = { ...ALL_FIXES };
  for (const k of Object.keys(ALL_FIXES) as (keyof FixOptions)[]) if (typeof o[k] === 'boolean') out[k] = o[k] as boolean;
  return out;
}

export function names(v: unknown, max = 50): string[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw bad('Give a list of names.');
  const out = [...new Set(v.filter((x): x is string => typeof x === 'string').map((x) => x.replace(/_/g, ' ').trim()).filter(Boolean))];
  if (out.length > max) throw bad(`Give at most ${max} names.`);
  if (out.some((x) => x.length > 255)) throw bad('A name is too long.');
  return out;
}

export function titles(v: unknown): string[] {
  if (!Array.isArray(v)) throw bad('Give a list of titles.');
  const out = [...new Set(v.filter((x): x is string => typeof x === 'string').map((x) => x.replace(/_/g, ' ').trim()).filter(Boolean))];
  if (!out.length) throw bad('Give at least one title.');
  if (out.length > 500) throw bad('Give at most 500 titles.');
  if (out.some((x) => x.length > 255)) throw bad('A title is too long.');
  return out;
}

export function engine(v: unknown): MtEngine {
  if (v === undefined || v === null || v === '') return 'none';
  if (v === 'none' || v === 'mint' || v === 'google') return v;
  throw bad('Unknown translation engine.');
}

export function revid(v: unknown): number | undefined {
  if (v === undefined || v === null || v === '' || v === 0) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw bad('Bad revision id.');
  return n;
}

export async function tokenOf(req: FastifyRequest): Promise<Token> {
  const t = req.session.token;
  if (!t || !req.session.userId) throw new HttpError(401, 'Log in first.', 'login');
  const now = await fresh(t);
  if (now !== t) req.session.token = now;
  return now;
}
