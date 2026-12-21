import { call, chunks, WikiError } from './http';
import { config } from './config';
import type { SiteInfo } from './sites';

export interface BlameRev {
  revid: number;
  parentid: number;
  timestamp: string;
  user: string;
  comment: string;
  size: number;
  delta: number | null;
  tags: string[];
  minor: boolean;
  sha1?: string;
  userhidden?: boolean;
  commenthidden?: boolean;
}

export interface BlamePart { revid: number; user: string; timestamp: string; tokens: number }

export interface BlameResult {
  method: 'wikiwho' | 'bisect';
  title: string;
  found: boolean;
  inLatest: boolean;
  added: BlameRev | null;
  first: BlameRev | null;
  revertOf: BlameRev | null;
  parts: BlamePart[];
  requests: number;
  checked: number;
  revisions: number;
  truncated: boolean;
  exhausted: boolean;
  fallback: string;
}

export interface BlameOptions {
  exact?: boolean;
  method?: 'auto' | 'wikiwho' | 'bisect';
  depth?: number;
  earliest?: boolean;
  maxRequests?: number;
  batch?: number;
}

export const WIKIWHO_API = 'https://wikiwho-api.wmcloud.org';
export const WIKIWHO_LANGS = new Set('ar de en es eu fr hu id it ja nl pl pt tr'.split(' '));

export function wikiwhoLang(site: SiteInfo): string | null {
  const host = site.server.replace(/^(https?:)?\/\//, '');
  const m = /^([a-z-]+)\.wikipedia\.org$/.exec(host);
  return m && WIKIWHO_LANGS.has(m[1]) && site.dbname === `${m[1].replace(/-/g, '_')}wiki` ? m[1] : null;
}

export function blameNormalize(s: string, exact = false): string {
  if (exact) return s;
  return s.normalize('NFC').replace(/[\s\u00a0\u200b]+/g, ' ').trim();
}

export function blameMatcher(snippet: string, exact = false): (content: string) => boolean {
  const needle = blameNormalize(snippet, exact);
  return (content) => !!needle && blameNormalize(content, exact).includes(needle);
}

const REV_PROPS = 'ids|timestamp|user|comment|size|tags|flags';

function toRev(r: any): BlameRev {
  return {
    revid: r.revid,
    parentid: r.parentid || 0,
    timestamp: r.timestamp || '',
    user: r.user || '',
    comment: r.comment || '',
    size: r.size || 0,
    delta: null,
    tags: Array.isArray(r.tags) ? r.tags : [],
    minor: r.minor === true || r.minor === '',
    ...(r.sha1 && { sha1: r.sha1 }),
    ...(r.userhidden !== undefined && { userhidden: true }),
    ...(r.commenthidden !== undefined && { commenthidden: true }),
  };
}

function setDeltas(revs: BlameRev[], parentSize: number | null): void {
  revs.forEach((r, i) => {
    if (i > 0) r.delta = r.size - revs[i - 1].size;
    else if (!r.parentid) r.delta = r.size;
    else r.delta = parentSize === null ? null : r.size - parentSize;
  });
}

async function revSizes(site: SiteInfo, revids: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  for (const part of chunks(revids.filter(Boolean), 50)) {
    const d = await call(site.api, { action: 'query', prop: 'revisions', revids: part.join('|'), rvprop: 'ids|size' });
    for (const p of d.query?.pages || []) for (const r of p.revisions || []) out.set(r.revid, r.size || 0);
  }
  return out;
}

export interface BlameHistory { title: string; revs: BlameRev[]; more: boolean; requests: number }

export async function blameHistory(site: SiteInfo, title: string, limit = 500, withSha = false): Promise<BlameHistory> {
  const max = Math.max(1, Math.min(50000, limit));
  const raw: any[] = [];
  let cont: Record<string, string> = {};
  let realTitle = title;
  let more = false;
  let requests = 0;
  for (;;) {
    const d = await call(site.api, { action: 'query', prop: 'revisions', titles: title, redirects: true, rvprop: withSha ? `${REV_PROPS}|sha1` : REV_PROPS, rvlimit: Math.min(500, max - raw.length), rvdir: 'older', ...cont });
    requests++;
    const p = d.query?.pages?.[0];
    if (!p || p.missing !== undefined || p.invalid !== undefined) throw new WikiError('missingtitle', `${title} does not exist.`);
    realTitle = p.title;
    raw.push(...(p.revisions || []));
    if (!d.continue) break;
    if (raw.length >= max) { more = true; break; }
    cont = d.continue;
  }
  const revs = raw.slice(0, max).reverse().map(toRev);
  let parentSize: number | null = null;
  if (revs[0]?.parentid) {
    parentSize = (await revSizes(site, [revs[0].parentid])).get(revs[0].parentid) ?? null;
    requests++;
  }
  setDeltas(revs, parentSize);
  return { title: realTitle, revs, more, requests };
}

export async function blameTexts(site: SiteInfo, revids: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (!revids.length) return out;
  const d = await call(site.api, { action: 'query', prop: 'revisions', revids: revids.join('|'), rvprop: 'ids|content', rvslots: 'main' });
  for (const p of d.query?.pages || []) {
    for (const r of p.revisions || []) {
      const c = r.slots?.main?.content;
      if (typeof c === 'string' && r.slots?.main?.texthidden === undefined) out.set(r.revid, c);
    }
  }
  return out;
}

export interface BlameCompare { from: number; to: number; html: string; firstText: string | null }

export async function blameCompare(site: SiteInfo, from: number, to: number): Promise<BlameCompare> {
  if (!from) {
    const texts = await blameTexts(site, [to]);
    return { from: 0, to, html: '', firstText: texts.get(to) ?? '' };
  }
  const d = await call(site.api, { action: 'compare', fromrev: from, torev: to, prop: 'diff' });
  return { from, to, html: d.compare?.body || '', firstText: null };
}

class Budget extends Error {}

export interface BisectOutcome { latest: number; earliest: number; inLatest: boolean; requests: number; checked: number; exhausted: boolean }

export async function bisectBlame(
  revs: Pick<BlameRev, 'revid' | 'sha1'>[],
  present: (content: string) => boolean,
  fetchTexts: (revids: number[]) => Promise<Map<number, string>>,
  opts: { earliest?: boolean; maxRequests?: number; batch?: number; samples?: number } = {},
): Promise<BisectOutcome> {
  const n = revs.length;
  const maxRequests = opts.maxRequests ?? 60;
  const batch = Math.max(1, Math.min(10, opts.batch ?? 4));
  const samples = opts.samples ?? 8;
  const byIdx = new Map<number, boolean>();
  const bySha = new Map<string, boolean>();
  let requests = 0;
  const none: BisectOutcome = { latest: -1, earliest: -1, inLatest: false, requests: 0, checked: 0, exhausted: false };
  if (!n) return none;

  const known = (i: number): boolean | undefined => {
    if (byIdx.has(i)) return byIdx.get(i);
    const sha = revs[i].sha1;
    if (sha && bySha.has(sha)) { byIdx.set(i, bySha.get(sha)!); return byIdx.get(i); }
    return undefined;
  };

  async function probe(idxs: number[]): Promise<boolean[]> {
    const need = [...new Set(idxs.filter((i) => i >= 0 && i < n && known(i) === undefined))];
    for (const group of chunks(need, batch)) {
      if (requests >= maxRequests) throw new Budget();
      requests++;
      const texts = await fetchTexts(group.map((i) => revs[i].revid));
      for (const i of group) {
        const c = texts.get(revs[i].revid);
        const v = c === undefined ? false : present(c);
        byIdx.set(i, v);
        if (revs[i].sha1 && c !== undefined) bySha.set(revs[i].sha1!, v);
      }
    }
    return idxs.map((i) => known(i) ?? false);
  }

  const inside = (lo: number, hi: number, count: number): number[] => {
    const span = hi - lo - 1;
    if (span <= 0) return [];
    const k = Math.min(count, span);
    const out: number[] = [];
    for (let j = 1; j <= k; j++) out.push(lo + Math.round((j * (span + 1)) / (k + 1)));
    return [...new Set(out)].filter((i) => i > lo && i < hi);
  };

  async function transition(lo: number, hi: number, late: boolean): Promise<number> {
    while (hi - lo > 1) {
      const pts = inside(lo, hi, batch);
      const vals = await probe(pts);
      if (late) {
        const lastFalse = vals.lastIndexOf(false);
        if (lastFalse < 0) { hi = pts[0]; continue; }
        lo = pts[lastFalse];
        const nextTrue = vals.findIndex((v, k) => k > lastFalse && v);
        if (nextTrue >= 0) hi = pts[nextTrue];
      } else {
        const firstTrue = vals.indexOf(true);
        if (firstTrue < 0) { lo = pts[pts.length - 1]; continue; }
        hi = pts[firstTrue];
        if (firstTrue > 0) lo = pts[firstTrue - 1];
      }
    }
    return hi;
  }

  let latest = -1;
  let earliest = -1;
  let inLatest = false;
  let exhausted = false;
  try {
    inLatest = (await probe([n - 1]))[0];
    let top = n - 1;
    if (!inLatest) {
      top = -1;
      for (let density = samples * 2; density <= samples * 8; density *= 2) {
        const pts = inside(-1, n - 1, density);
        const vals = await probe(pts);
        const k = vals.lastIndexOf(true);
        if (k >= 0) { top = pts[k]; break; }
        if (pts.length >= n - 1) break;
      }
      if (top < 0) return { ...none, requests, checked: byIdx.size };
      const after = inside(top, n, batch);
      const av = await probe(after);
      const lastTrue = av.lastIndexOf(true);
      if (lastTrue >= 0) top = after[lastTrue];
    }
    let lo = -1;
    for (let guard = 0; guard < 40; guard++) {
      const t = await transition(lo, top, true);
      latest = t;
      const pts = inside(t, top + 1, samples);
      const vals = await probe(pts);
      const lastFalse = vals.lastIndexOf(false);
      if (lastFalse < 0) break;
      lo = pts[lastFalse];
      const nextTrue = vals.findIndex((v, k) => k > lastFalse && v);
      if (nextTrue >= 0) top = pts[nextTrue];
    }
    earliest = latest;
    if (opts.earliest !== false) {
      for (let guard = 0; guard < 20 && earliest > 1; guard++) {
        const pts = [...new Set([...inside(-1, earliest - 1, samples), earliest - 2])].filter((i) => i >= 0 && i < earliest - 1).sort((a, b) => a - b);
        const vals = await probe(pts);
        const firstTrue = vals.indexOf(true);
        if (firstTrue < 0) break;
        earliest = await transition(firstTrue > 0 ? pts[firstTrue - 1] : -1, pts[firstTrue], false);
      }
    }
  } catch (e) {
    if (!(e instanceof Budget)) throw e;
    exhausted = true;
    if (earliest < 0) earliest = latest;
  }
  return { latest, earliest, inLatest, requests, checked: byIdx.size, exhausted };
}

export interface WikiwhoToken { str: string; o_rev_id?: number; editor?: string; in?: number[]; out?: number[] }

export interface WikiwhoTokenMatch { tokens: number; origins: Map<number, number>; lastIn: number; firstOrigin: number }

export function wikiwhoMatch(tokens: WikiwhoToken[], snippet: string): WikiwhoTokenMatch | null {
  const squash = (s: string) => s.normalize('NFC').toLowerCase().replace(/[\s\u00a0\u200b]+/g, '');
  const needle = squash(snippet);
  if (!needle) return null;
  let joined = '';
  const owner: number[] = [];
  tokens.forEach((tok, i) => {
    const s = squash(tok.str);
    joined += s;
    for (let k = 0; k < s.length; k++) owner.push(i);
  });
  const at = joined.indexOf(needle);
  if (at < 0) return null;
  const first = owner[at];
  const last = owner[at + needle.length - 1];
  const origins = new Map<number, number>();
  let lastIn = 0;
  let firstOrigin = Infinity;
  for (let i = first; i <= last; i++) {
    const tok = tokens[i];
    const o = Number(tok.o_rev_id) || 0;
    if (!o) continue;
    origins.set(o, (origins.get(o) || 0) + 1);
    firstOrigin = Math.min(firstOrigin, o);
    const back = (tok.in || []).map(Number).filter(Boolean);
    lastIn = Math.max(lastIn, back.length ? Math.max(...back) : o);
  }
  if (!origins.size) return null;
  return { tokens: last - first + 1, origins, lastIn, firstOrigin };
}

export async function wikiwhoTokens(lang: string, title: string): Promise<WikiwhoToken[]> {
  const t = encodeURIComponent(title.replace(/ /g, '_'));
  const url = `${WIKIWHO_API}/${lang}/api/v1.0.0-beta/latest_rev_content/${t}/?o_rev_id=true&editor=true&token_id=false&out=true&in=true`;
  let res: Response;
  try {
    res = await fetch(url, { headers: { 'User-Agent': config.userAgent, Accept: 'application/json' }, signal: AbortSignal.timeout(90_000) });
  } catch (e) {
    throw new WikiError('wikiwho', `WikiWho: ${(e as Error).message}`);
  }
  const data = (await res.json().catch(() => null)) as { success?: boolean; message?: string; revisions?: Record<string, { tokens?: WikiwhoToken[] }>[] } | null;
  if (!res.ok || !data?.success) throw new WikiError('wikiwho', data?.message || `WikiWho answered HTTP ${res.status}.`);
  const body = Object.values(data.revisions?.[0] || {})[0];
  if (!body?.tokens) throw new WikiError('wikiwho', 'WikiWho returned no text for this page.');
  return body.tokens;
}

async function revsById(site: SiteInfo, revids: number[]): Promise<{ map: Map<number, BlameRev>; requests: number }> {
  const map = new Map<number, BlameRev>();
  let requests = 0;
  for (const part of chunks([...new Set(revids.filter(Boolean))], 50)) {
    const d = await call(site.api, { action: 'query', prop: 'revisions', revids: part.join('|'), rvprop: REV_PROPS });
    requests++;
    for (const p of d.query?.pages || []) for (const r of p.revisions || []) map.set(r.revid, toRev(r));
  }
  const parents = [...map.values()].map((r) => r.parentid).filter(Boolean);
  if (parents.length) {
    const sizes = await revSizes(site, parents);
    requests += Math.ceil(parents.length / 50);
    for (const r of map.values()) r.delta = r.parentid ? (sizes.has(r.parentid) ? r.size - sizes.get(r.parentid)! : null) : r.size;
  } else {
    for (const r of map.values()) r.delta = r.size;
  }
  return { map, requests };
}

function emptyResult(method: BlameResult['method'], title: string): BlameResult {
  return { method, title, found: false, inLatest: false, added: null, first: null, revertOf: null, parts: [], requests: 0, checked: 0, revisions: 0, truncated: false, exhausted: false, fallback: '' };
}

export async function blameByWikiwho(site: SiteInfo, lang: string, title: string, snippet: string): Promise<BlameResult | null> {
  const tokens = await wikiwhoTokens(lang, title);
  const m = wikiwhoMatch(tokens, snippet);
  if (!m) return null;
  const ids = [...m.origins.keys()];
  const main = ids.reduce((a, b) => ((m.origins.get(b) || 0) > (m.origins.get(a) || 0) || ((m.origins.get(b) || 0) === (m.origins.get(a) || 0) && b > a) ? b : a), ids[0]);
  const addedId = m.lastIn > main ? m.lastIn : main;
  const { map, requests } = await revsById(site, [...ids.slice(0, 49), addedId, m.firstOrigin]);
  const out = emptyResult('wikiwho', title);
  out.found = true;
  out.inLatest = true;
  out.added = map.get(addedId) || null;
  out.first = m.firstOrigin !== addedId ? map.get(m.firstOrigin) || null : null;
  out.parts = ids
    .map((id) => ({ revid: id, user: map.get(id)?.user || '', timestamp: map.get(id)?.timestamp || '', tokens: m.origins.get(id) || 0 }))
    .sort((a, b) => b.tokens - a.tokens || b.revid - a.revid);
  out.requests = requests + 1;
  out.checked = m.tokens;
  return out;
}

export async function blameByBisect(site: SiteInfo, title: string, snippet: string, opts: BlameOptions = {}): Promise<BlameResult> {
  const h = await blameHistory(site, title, opts.depth ?? 5000, true);
  const out = emptyResult('bisect', h.title);
  out.revisions = h.revs.length;
  out.truncated = h.more;
  const r = await bisectBlame(h.revs, blameMatcher(snippet, opts.exact), (ids) => blameTexts(site, ids), { earliest: opts.earliest, maxRequests: opts.maxRequests, batch: opts.batch });
  out.requests = h.requests + r.requests;
  out.checked = r.checked;
  out.exhausted = r.exhausted;
  out.inLatest = r.inLatest;
  if (r.latest < 0) return out;
  out.found = true;
  out.added = h.revs[r.latest];
  out.first = r.earliest >= 0 && r.earliest !== r.latest ? h.revs[r.earliest] : null;
  const sha = out.added.sha1;
  if (sha) for (let j = r.latest - 1; j >= 0; j--) if (h.revs[j].sha1 === sha) { out.revertOf = h.revs[j]; break; }
  return out;
}

export async function blameText(site: SiteInfo, title: string, snippet: string, opts: BlameOptions = {}): Promise<BlameResult> {
  if (!blameNormalize(snippet, opts.exact)) throw new WikiError('badinput', 'Give the text to look for.');
  const method = opts.method || 'auto';
  const lang = wikiwhoLang(site);
  let fallback = '';
  if (method !== 'bisect') {
    if (!lang) {
      if (method === 'wikiwho') throw new WikiError('unsupported', 'WikiWho does not cover this wiki.');
      fallback = 'unsupported';
    } else {
      try {
        const r = await blameByWikiwho(site, lang, title, snippet);
        if (r) return r;
        if (method === 'wikiwho') return { ...emptyResult('wikiwho', title), requests: 1 };
        fallback = 'notfound';
      } catch (e) {
        if (method === 'wikiwho') throw e;
        fallback = 'failed';
      }
    }
  }
  const r = await blameByBisect(site, title, snippet, opts);
  r.fallback = fallback;
  if (fallback === 'notfound' || fallback === 'failed') r.requests += 1;
  return r;
}
