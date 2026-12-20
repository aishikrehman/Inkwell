import { call, chunks, WikiError } from './http';
import { authedCall, csrfToken, type Token } from './auth';
import type { SiteInfo } from './sites';

export interface MovePair { from: string; to: string }
export interface MovePairParse { pairs: MovePair[]; bad: number[] }

export type MoveStatus = 'ok' | 'overredirect' | 'missing' | 'exists' | 'same' | 'invalid' | 'duplicate';

export interface MoveCheck {
  from: string;
  to: string;
  status: MoveStatus;
  ns: number | null;
  sourceRedirect: boolean;
  protection: string[];
  targetProtection: string[];
  talk: boolean;
}

export interface MoveInput { from: string; to: string; reason: string; noredirect?: boolean; movetalk?: boolean; movesubpages?: boolean; watch?: boolean }
export interface MoveResult { from: string; to: string; talkFrom: string | null; talkTo: string | null; subpages: MovePair[]; redirect: boolean; errors: string[] }

export interface MoveRights { name: string; rights: string[]; canMove: boolean; canSuppress: boolean; canMoveSubpages: boolean }

export function parseMovePairs(text: string): MovePairParse {
  const pairs: MovePair[] = [];
  const bad: number[] = [];
  String(text || '').split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const sep = line.includes('\t') ? '\t' : '|';
    const at = line.indexOf(sep);
    const from = at > 0 ? line.slice(0, at).replace(/_/g, ' ').trim() : '';
    const to = at > 0 ? line.slice(at + 1).replace(/_/g, ' ').trim() : '';
    if (!from || !to || to.includes(sep)) bad.push(i + 1);
    else pairs.push({ from, to });
  });
  return { pairs, bad };
}

export async function moveRights(api: string, token: Token): Promise<MoveRights> {
  const d = await authedCall(api, { action: 'query', meta: 'userinfo', uiprop: 'rights' }, token);
  const u = d.query?.userinfo || {};
  const rights: string[] = Array.isArray(u.rights) ? u.rights : [];
  return { name: String(u.name || ''), rights, canMove: rights.includes('move'), canSuppress: rights.includes('suppressredirect'), canMoveSubpages: rights.includes('move-subpages') };
}

interface PageState { title: string; exists: boolean; invalid: boolean; redirect: boolean; ns: number; protection: string[]; talkExists: boolean }

const protOf = (list: any[] | undefined, types: string[]) => (list || []).filter((p) => types.includes(p.type)).map((p) => `${p.type}=${p.level}`);

export async function movePageStates(site: SiteInfo, titles: string[]): Promise<Map<string, PageState>> {
  const out = new Map<string, PageState>();
  for (const part of chunks([...new Set(titles)], 50)) {
    const d = await call(site.api, { action: 'query', prop: 'info', inprop: 'protection|talkid', titles: part.join('|') });
    const q = d.query || {};
    const rename = new Map<string, string>();
    for (const n of q.normalized || []) rename.set(n.from, n.to);
    const byTitle = new Map<string, any>();
    for (const p of q.pages || []) byTitle.set(p.title, p);
    for (const t of part) {
      const f = rename.get(t) || t;
      const p = byTitle.get(f) || byTitle.get(t);
      if (!p || p.invalid !== undefined) {
        out.set(t, { title: f, exists: false, invalid: true, redirect: false, ns: -1, protection: [], talkExists: false });
        continue;
      }
      const exists = p.missing === undefined;
      out.set(t, {
        title: p.title,
        exists,
        invalid: false,
        redirect: p.redirect === true || p.redirect === '',
        ns: p.ns ?? 0,
        protection: protOf(p.protection, exists ? ['move'] : ['create']),
        talkExists: !!p.talkid,
      });
    }
  }
  return out;
}

export async function redirectTargetsOf(site: SiteInfo, titles: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const part of chunks([...new Set(titles)], 50)) {
    const d = await call(site.api, { action: 'query', redirects: true, titles: part.join('|') });
    for (const r of d.query?.redirects || []) if (!out.has(r.from)) out.set(r.from, r.to);
  }
  return out;
}

export async function checkMoves(site: SiteInfo, pairs: MovePair[]): Promise<MoveCheck[]> {
  const states = await movePageStates(site, pairs.flatMap((p) => [p.from, p.to]));
  const redirectTo = await redirectTargetsOf(site, pairs.map((p) => states.get(p.to)).filter((s): s is PageState => !!s && s.exists && s.redirect).map((s) => s.title));
  const seenTo = new Set<string>();
  return pairs.map(({ from, to }) => {
    const a = states.get(from)!;
    const b = states.get(to)!;
    const row: MoveCheck = { from: a.title, to: b.title, status: 'ok', ns: a.invalid ? null : a.ns, sourceRedirect: a.redirect, protection: a.protection, targetProtection: b.protection, talk: a.talkExists };
    if (a.invalid || b.invalid) row.status = 'invalid';
    else if (!a.exists) row.status = 'missing';
    else if (a.title === b.title) row.status = 'same';
    else if (seenTo.has(b.title)) row.status = 'duplicate';
    else if (b.exists) row.status = b.redirect && redirectTo.get(b.title) === a.title ? 'overredirect' : 'exists';
    seenTo.add(b.title);
    return row;
  });
}

export const canMoveStatus = (s: MoveStatus) => s === 'ok' || s === 'overredirect';

export async function movePage(api: string, token: Token, input: MoveInput): Promise<MoveResult> {
  const csrf = await csrfToken(api, token);
  const d = await authedCall(api, {
    action: 'move',
    from: input.from,
    to: input.to,
    reason: input.reason,
    movetalk: input.movetalk,
    movesubpages: input.movesubpages,
    noredirect: input.noredirect,
    watchlist: input.watch ? 'watch' : 'preferences',
    assert: 'user',
    token: csrf,
  }, token, true);
  const m = d.move;
  if (!m?.to) throw new WikiError('movefailed', 'The move did not happen.');
  const errors: string[] = [];
  if (m['talkmove-errors']) for (const e of m['talkmove-errors']) errors.push(e.message || e.code || e.info || String(e));
  const subpages: MovePair[] = [];
  for (const list of [m.subpages, m['subpages-talk']]) {
    if (!Array.isArray(list)) continue;
    for (const s of list) {
      if (s.from && s.to) subpages.push({ from: s.from, to: s.to });
      else if (s.errors) for (const e of s.errors) errors.push(e.message || e.code || String(e));
    }
  }
  return {
    from: m.from,
    to: m.to,
    talkFrom: m.talkfrom || null,
    talkTo: m.talkto || null,
    subpages,
    redirect: m.redirectcreated === true || m.redirectcreated === '',
    errors,
  };
}
