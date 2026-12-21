import { SUMMARY_TAIL } from '@wi/shared';
import type { FastifyInstance } from 'fastify';
import { checkMoves, movePage, parseMovePairs, moveRights, type MovePair } from '@wi/core';
import { logEdit } from '../edits';
import { recordBatch } from '../batches';
import { bad, body, site, title, tokenOf } from '../http';

const SUFFIX = SUMMARY_TAIL;
const MAX = 500;
const AUTO: Record<string, string> = { en: 'Batch move', bn: 'একাধিক পাতা স্থানান্তর' };

export function moveReason(lang: string, given: unknown): string {
  const own = typeof given === 'string' ? given.replace(/\s+/g, ' ').trim() : '';
  if (own.length > 400) throw bad('The reason is too long.');
  const base = own || AUTO[lang] || AUTO.en;
  return base.endsWith(SUFFIX.trim()) ? base : base + SUFFIX;
}

function pairsOf(b: Record<string, unknown>): { pairs: MovePair[]; bad: number[] } {
  if (typeof b.text === 'string') return parseMovePairs(b.text);
  if (!Array.isArray(b.pairs)) throw bad('Give a list of title pairs.');
  const pairs = b.pairs.map((x) => {
    const o = x && typeof x === 'object' ? (x as Record<string, unknown>) : {};
    return { from: title(o.from, 'old title'), to: title(o.to, 'new title') };
  });
  return { pairs, bad: [] };
}

export default async function batchmoveRoutes(app: FastifyInstance) {
  app.get('/api/batchmove/rights', { config: { login: true } }, async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    return moveRights(target.api, await tokenOf(req));
  });

  app.post('/api/batchmove/check', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const { pairs, bad: badLines } = pairsOf(b);
    if (!pairs.length) throw bad('Give at least one pair of titles.');
    if (pairs.length > MAX) throw bad(`Give at most ${MAX} pairs.`);
    if (pairs.some((p) => p.from.length > 255 || p.to.length > 255)) throw bad('A title is too long.');
    return { rows: await checkMoves(target, pairs), bad: badLines };
  });

  app.post('/api/batchmove/move', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const from = title(b.from, 'old title');
    const to = title(b.to, 'new title');
    const reason = moveReason(target.lang, b.reason);
    const token = await tokenOf(req);
    const r = await movePage(target.api, token, {
      from, to, reason,
      noredirect: b.noredirect === true,
      movetalk: b.movetalk === true,
      movesubpages: b.movesubpages === true,
      watch: b.watch === true,
    });
    await logEdit(req, { tool: 'batchmove', wiki: target.dbname, title: `${r.from} → ${r.to}`, revid: null, summary: reason, changes: 1 + r.subpages.length + (r.talkTo ? 1 : 0) });
    await recordBatch(req, { tool: 'batchmove', wiki: target.dbname, op: 'move', title: r.from, target: r.to, summary: reason });
    return r;
  });
}
