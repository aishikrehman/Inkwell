import { call, type Params } from './http';
import { config } from './config';
import { TtlCache, pmap } from './cache';

const XTOOLS = 'https://xtools.wmcloud.org/api';
const DAY_MS = 86_400_000;

export interface GlobalAccount { wiki: string; url: string; editcount: number; registration: string | null; groups: string[]; blocked: boolean }
export interface GlobalUser { name: string; id: number; home: string | null; registration: string | null; editcount: number; groups: string[]; locked: boolean; accounts: GlobalAccount[] }

const globalCache = new TtlCache<GlobalUser | null>(10 * 60_000);

export const cleanUser = (v: string, prefixes: string[] = []) => {
  const s = v.replace(/_/g, ' ').trim();
  const i = s.indexOf(':');
  if (i < 1) return s;
  const head = s.slice(0, i).trim().toLowerCase();
  return head === 'user' || head === 'special:contributions' || prefixes.some((p) => p.toLowerCase() === head) ? s.slice(i + 1).trim() : s;
};

export async function globalUser(user: string): Promise<GlobalUser | null> {
  const hit = globalCache.get(user);
  if (hit !== undefined) return hit;
  const d = await call(config.matrixApi, { action: 'query', meta: 'globaluserinfo', guiuser: user, guiprop: 'groups|merged|editcount' });
  const g = d.query?.globaluserinfo;
  let out: GlobalUser | null = null;
  if (g && g.missing === undefined && g.id) {
    out = {
      name: String(g.name || user),
      id: Number(g.id) || 0,
      home: g.home ? String(g.home) : null,
      registration: g.registration ? String(g.registration) : null,
      editcount: Number(g.editcount) || 0,
      groups: Array.isArray(g.groups) ? g.groups.map(String) : [],
      locked: g.locked !== undefined && g.locked !== false,
      accounts: (Array.isArray(g.merged) ? g.merged : []).map((m: any) => ({
        wiki: String(m.wiki || ''),
        url: String(m.url || '').replace(/\/$/, ''),
        editcount: Number(m.editcount) || 0,
        registration: m.registration ? String(m.registration) : m.timestamp ? String(m.timestamp) : null,
        groups: Array.isArray(m.groups) ? m.groups.map(String) : [],
        blocked: !!m.blocked,
      })).filter((a: GlobalAccount) => a.wiki && a.url).sort((a: GlobalAccount, b: GlobalAccount) => b.editcount - a.editcount),
    };
  }
  globalCache.set(user, out);
  return out;
}

export const apiFromUrl = (url: string) => `${url.replace(/\/$/, '')}/w/api.php`;
export const hostFromUrl = (url: string) => { try { return new URL(url.startsWith('//') ? `https:${url}` : url).host; } catch { return ''; } };

export function dayOf(ts: string, offsetMin = 0): string {
  return new Date(Date.parse(ts) + offsetMin * 60_000).toISOString().slice(0, 10);
}

export function shiftDay(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

export const todayKey = (offsetMin = 0, now = Date.now()) => new Date(now + offsetMin * 60_000).toISOString().slice(0, 10);

export function tzOffset(v: unknown): number {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && Math.abs(n) <= 14 * 60 ? n : 0;
}

async function paged(api: string, params: Params, listKey: string, cap: number, each: (row: any) => void): Promise<{ n: number; capped: boolean }> {
  let n = 0;
  let cont: Record<string, string> = {};
  for (;;) {
    const d = await call(api, { action: 'query', ...params, ...cont });
    for (const row of d.query?.[listKey] || []) { each(row); n++; }
    if (!d.continue) return { n, capped: false };
    if (n >= cap) return { n, capped: true };
    cont = d.continue;
  }
}

export async function countList(api: string, params: Params, listKey: string, cap: number): Promise<{ n: number; capped: boolean }> {
  return paged(api, params, listKey, cap, () => undefined);
}

export interface DayCounts { days: Record<string, number>; fetched: number; capped: boolean }

export async function contribDays(api: string, user: string, since: Date, offsetMin = 0, cap = 5000): Promise<DayCounts> {
  const days: Record<string, number> = {};
  const r = await paged(api, { list: 'usercontribs', ucuser: user, ucprop: 'timestamp', uclimit: 500, ucend: since.toISOString() }, 'usercontribs', cap, (c) => {
    const k = dayOf(String(c.timestamp), offsetMin);
    days[k] = (days[k] || 0) + 1;
  });
  return { days, fetched: r.n, capped: r.capped };
}

export interface WikiDays { wiki: string; url: string; edits: number; capped: boolean; error?: string }
export interface CrossWikiDays { days: Record<string, number>; byWiki: Record<string, Record<string, number>>; wikis: WikiDays[] }

export async function crossWikiDays(user: string, wikis: { wiki: string; url: string }[], since: Date, offsetMin = 0, capPerWiki = 3000): Promise<CrossWikiDays> {
  const days: Record<string, number> = {};
  const byWiki: Record<string, Record<string, number>> = {};
  const res = await pmap(wikis, 4, async (w): Promise<WikiDays> => {
    try {
      const r = await contribDays(apiFromUrl(w.url), user, since, offsetMin, capPerWiki);
      byWiki[w.wiki] = r.days;
      for (const [k, n] of Object.entries(r.days)) days[k] = (days[k] || 0) + n;
      return { wiki: w.wiki, url: w.url, edits: r.fetched, capped: r.capped };
    } catch (e) {
      return { wiki: w.wiki, url: w.url, edits: 0, capped: false, error: (e as Error).message };
    }
  });
  return { days, byWiki, wikis: res };
}

export interface StreakInfo { today: number; current: number; best: number; active: number; total: number }

export function streakOf(days: Record<string, number>, min: number, today: string): StreakInfo {
  const need = Math.max(1, min);
  const hits = (k: string) => (days[k] || 0) >= need;
  let d = hits(today) ? today : shiftDay(today, -1);
  let current = 0;
  while (hits(d)) { current++; d = shiftDay(d, -1); }
  const keys = Object.keys(days).filter((k) => k <= today).sort();
  let best = 0;
  let run = 0;
  let prev = '';
  for (const k of keys) {
    if (!hits(k)) { run = 0; prev = k; continue; }
    run = prev && shiftDay(prev, 1) === k && hits(prev) ? run + 1 : 1;
    best = Math.max(best, run);
    prev = k;
  }
  let total = 0;
  let active = 0;
  for (const k of keys) { total += days[k]; if (days[k] > 0) active++; }
  return { today: days[today] || 0, current, best: Math.max(best, current), active, total };
}

export type BadgeGroup = 'edits' | 'articles' | 'commons' | 'wikidata' | 'crosswiki' | 'streaks' | 'years' | 'site';
export interface Badge { id: string; group: BadgeGroup; label: string; icon: string; need: number; have: number; unlocked: boolean; capped: boolean }
export interface BadgeFacts {
  globalEdits: number; wikisEdited: number; wikidataEdits: number;
  articles: number | null; articlesCapped: boolean; uploads: number | null; uploadsCapped: boolean;
  bestStreak: number; activeDays: number; goalBest: number; years: number;
  siteEdits: number; siteTools: number; siteWikis: number;
}

const TIERS: [BadgeGroup, string, string, keyof BadgeFacts, number[]][] = [
  ['edits', 'edits', 'pencil', 'globalEdits', [1, 100, 1000, 10_000, 100_000]],
  ['articles', 'articles', 'file-plus', 'articles', [1, 10, 100, 1000]],
  ['commons', 'uploads', 'photo', 'uploads', [1, 100, 1000]],
  ['wikidata', 'wikidata', 'database', 'wikidataEdits', [1, 1000, 10_000]],
  ['crosswiki', 'wikis', 'world', 'wikisEdited', [5, 25, 100]],
  ['streaks', 'streak', 'flame', 'bestStreak', [7, 30, 100, 365]],
  ['streaks', 'active', 'calendar-check', 'activeDays', [100, 250]],
  ['streaks', 'goal', 'target-arrow', 'goalBest', [7, 30]],
  ['years', 'years', 'cake', 'years', [1, 5, 10, 15, 20]],
  ['site', 'site', 'feather', 'siteEdits', [1, 100, 1000]],
  ['site', 'sitetools', 'apps', 'siteTools', [3, 10]],
];

const LABELS: Record<string, [string, string]> = {
  edits: ['First edit', '{n} edits'],
  articles: ['First article', '{n} articles created'],
  uploads: ['First upload to Commons', '{n} uploads to Commons'],
  wikidata: ['First Wikidata edit', '{n} Wikidata edits'],
  wikis: ['{n} wikis', '{n} wikis'],
  streak: ['{n}-day streak', '{n}-day streak'],
  active: ['{n} active days in a year', '{n} active days in a year'],
  goal: ['Daily goal met {n} days in a row', 'Daily goal met {n} days in a row'],
  years: ['One year on the wikis', '{n} years on the wikis'],
  site: ['First edit with {site}', '{n} edits with {site}'],
  sitetools: ['{n} {site} tools used', '{n} {site} tools used'],
};

export function badgesFrom(f: BadgeFacts): Badge[] {
  const out: Badge[] = [];
  for (const [group, key, icon, fact, tiers] of TIERS) {
    const raw = f[fact];
    const have = typeof raw === 'number' ? raw : 0;
    const capped = (fact === 'articles' && f.articlesCapped) || (fact === 'uploads' && f.uploadsCapped);
    for (const need of tiers) {
      out.push({ id: `${key}-${need}`, group, label: LABELS[key][need === 1 ? 0 : 1], icon, need, have: Math.min(have, need), unlocked: have >= need, capped: capped && have < need });
    }
  }
  return out;
}

export function yearsSince(iso: string | null, now = Date.now()): number {
  if (!iso) return 0;
  const r = new Date(iso);
  const n = new Date(now);
  if (Number.isNaN(r.getTime())) return 0;
  let y = n.getUTCFullYear() - r.getUTCFullYear();
  if (n.getUTCMonth() < r.getUTCMonth() || (n.getUTCMonth() === r.getUTCMonth() && n.getUTCDate() < r.getUTCDate())) y--;
  return Math.max(0, y);
}

export interface ActivityItem { id: string; wiki: string; url: string; at: string; kind: 'edit' | 'new' | 'log'; action: string; title: string; comment: string; revid: number | null; delta: number | null; minor: boolean }

export async function activityOn(w: { wiki: string; url: string }, user: string, since: Date, limit = 100): Promise<ActivityItem[]> {
  const api = apiFromUrl(w.url);
  const end = since.toISOString();
  const [uc, le] = await Promise.all([
    call(api, { action: 'query', list: 'usercontribs', ucuser: user, ucend: end, uclimit: limit, ucprop: 'ids|title|timestamp|comment|sizediff|flags' }),
    call(api, { action: 'query', list: 'logevents', leuser: user, leend: end, lelimit: limit, leprop: 'ids|title|type|timestamp|comment' }),
  ]);
  const edits: ActivityItem[] = (uc.query?.usercontribs || []).map((c: any) => ({
    id: `${w.wiki}:e${c.revid}`, wiki: w.wiki, url: w.url, at: String(c.timestamp), kind: c.new ? 'new' : 'edit', action: c.new ? 'new' : 'edit',
    title: String(c.title), comment: String(c.comment || ''), revid: Number(c.revid) || null, delta: typeof c.sizediff === 'number' ? c.sizediff : null, minor: !!c.minor,
  }));
  const logs: ActivityItem[] = (le.query?.logevents || []).filter((l: any) => !(l.type === 'create' && l.action === 'create')).map((l: any) => ({
    id: `${w.wiki}:l${l.logid}`, wiki: w.wiki, url: w.url, at: String(l.timestamp), kind: 'log', action: `${l.type}/${l.action}`,
    title: String(l.title || ''), comment: String(l.comment || ''), revid: null, delta: null, minor: false,
  }));
  return [...edits, ...logs];
}

export async function crossWikiActivity(wikis: { wiki: string; url: string }[], user: string, since: Date, limit = 100): Promise<{ items: ActivityItem[]; errors: { wiki: string; message: string }[] }> {
  const errors: { wiki: string; message: string }[] = [];
  const lists = await pmap(wikis, 4, async (w) => {
    try { return await activityOn(w, user, since, limit); } catch (e) { errors.push({ wiki: w.wiki, message: (e as Error).message }); return []; }
  });
  const items = lists.flat().sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return { items, errors };
}

const xtCache = new TtlCache<unknown>(10 * 60_000);
let xtChain: Promise<unknown> = Promise.resolve();

export async function xtoolsApi(path: string): Promise<any | null> {
  const url = `${XTOOLS}/${path.replace(/^\/+/, '')}`;
  const hit = xtCache.get(url);
  if (hit !== undefined) return hit;
  const run = xtChain.then(async () => {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': config.userAgent, Accept: 'application/json' }, signal: AbortSignal.timeout(45_000) });
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      return data && typeof data === 'object' && !(data as any).error ? data : null;
    } catch {
      return null;
    } finally {
      await new Promise((r) => setTimeout(r, 300));
    }
  });
  xtChain = run.catch(() => undefined);
  const out = await run;
  if (out) xtCache.set(url, out);
  return out;
}

export interface LogRow { at: string; by: string; action: string; comment: string; params: Record<string, unknown> }
export interface TopPage { title: string; ns: number; count: number }
export interface UserSummary {
  wiki: string; url: string; name: string; id: number; editcount: number; registration: string | null; gender: string;
  groups: string[]; block: { by: string; reason: string; expiry: string; partial: boolean } | null;
  sample: { edits: number; complete: boolean; first: string | null; latest: string | null };
  namespaces: Record<string, number>; nsSource: 'xtools' | 'sample';
  live: number | null; deleted: number | null;
  topPages: TopPage[]; timecard: number[][]; months: Record<string, number>;
  created: number; minor: number; withSummary: number; reverted: number; uniquePages: number; bytesAdded: number; bytesRemoved: number;
  rights: LogRow[]; blocks: LogRow[];
}

const IMPLICIT = new Set(['*', 'user', 'autoconfirmed']);
const logRow = (l: any): LogRow => ({ at: String(l.timestamp), by: String(l.user || ''), action: String(l.action || ''), comment: String(l.comment || ''), params: l.params && typeof l.params === 'object' ? l.params : {} });

export function contribStats(rows: any[]): Pick<UserSummary, 'namespaces' | 'topPages' | 'timecard' | 'months' | 'created' | 'minor' | 'withSummary' | 'reverted' | 'uniquePages' | 'bytesAdded' | 'bytesRemoved'> {
  const namespaces: Record<string, number> = {};
  const months: Record<string, number> = {};
  const timecard = Array.from({ length: 7 }, () => Array(24).fill(0) as number[]);
  const pages = new Map<string, TopPage>();
  let created = 0, minor = 0, withSummary = 0, reverted = 0, bytesAdded = 0, bytesRemoved = 0;
  for (const r of rows) {
    const ts = String(r.timestamp);
    const ns = String(r.ns ?? 0);
    namespaces[ns] = (namespaces[ns] || 0) + 1;
    months[ts.slice(0, 7)] = (months[ts.slice(0, 7)] || 0) + 1;
    const d = new Date(ts);
    if (!Number.isNaN(d.getTime())) timecard[d.getUTCDay()][d.getUTCHours()]++;
    const p = pages.get(String(r.title)) || { title: String(r.title), ns: Number(r.ns) || 0, count: 0 };
    p.count++;
    pages.set(p.title, p);
    const c = typeof r.comment === 'string' ? r.comment.trim() : '';
    if (c && !/^\/\*.*\*\/$/.test(c)) withSummary++;
    if (r.new) created++;
    if (r.minor) minor++;
    const diff = Number(r.sizediff) || 0;
    if (diff > 0) bytesAdded += diff; else bytesRemoved -= diff;
    if (Array.isArray(r.tags) && r.tags.includes('mw-reverted')) reverted++;
  }
  const topPages = [...pages.values()].sort((a, b) => b.count - a.count || a.title.localeCompare(b.title)).slice(0, 25);
  return { namespaces, topPages, timecard, months, created, minor, withSummary, reverted, uniquePages: pages.size, bytesAdded, bytesRemoved };
}

export class NoSuchUser extends Error {}

export async function userSummary(w: { wiki: string; url: string }, user: string, cap = 5000): Promise<UserSummary> {
  const api = apiFromUrl(w.url);
  const u = await call(api, { action: 'query', list: 'users', ususers: user, usprop: 'editcount|registration|groups|blockinfo|gender' });
  const row = u.query?.users?.[0];
  if (!row || row.missing !== undefined || row.invalid !== undefined || !row.userid) throw new NoSuchUser(user);
  const name = String(row.name);
  const host = hostFromUrl(w.url);
  const who = encodeURIComponent(name.replace(/ /g, '_'));
  const rows: any[] = [];
  const [contribs, rights, blocks, nsx, simple] = await Promise.all([
    paged(api, { list: 'usercontribs', ucuser: name, uclimit: 500, ucprop: 'ids|title|timestamp|comment|sizediff|flags|tags' }, 'usercontribs', cap, (r) => rows.push(r)),
    call(api, { action: 'query', list: 'logevents', letype: 'rights', letitle: `User:${name}`, lelimit: 50, leprop: 'user|timestamp|comment|details|type' }).catch(() => null),
    call(api, { action: 'query', list: 'logevents', letype: 'block', letitle: `User:${name}`, lelimit: 50, leprop: 'user|timestamp|comment|details|type' }).catch(() => null),
    host ? xtoolsApi(`user/namespace_totals/${host}/${who}`) : Promise.resolve(null),
    host ? xtoolsApi(`user/simple_editcount/${host}/${who}`) : Promise.resolve(null),
  ]);
  const stats = contribStats(rows);
  const xtNs = nsx?.namespace_totals && typeof nsx.namespace_totals === 'object' ? nsx.namespace_totals as Record<string, unknown> : null;
  const namespaces = xtNs ? Object.fromEntries(Object.entries(xtNs).map(([k, v]) => [k, Number(v) || 0]).filter(([, v]) => (v as number) > 0)) : stats.namespaces;
  return {
    wiki: w.wiki, url: w.url, name, id: Number(row.userid), editcount: Number(row.editcount) || 0, registration: row.registration ? String(row.registration) : null, gender: String(row.gender || 'unknown'),
    groups: (row.groups || []).map(String).filter((g: string) => !IMPLICIT.has(g)),
    block: row.blockid ? { by: String(row.blockedby || ''), reason: String(row.blockreason || ''), expiry: String(row.blockexpiry || ''), partial: !!row.blockpartial } : null,
    sample: { edits: rows.length, complete: !contribs.capped, first: rows.length ? String(rows[rows.length - 1].timestamp) : null, latest: rows.length ? String(rows[0].timestamp) : null },
    ...stats,
    namespaces, nsSource: xtNs ? 'xtools' : 'sample',
    live: simple && typeof simple.live_edit_count === 'number' ? simple.live_edit_count : null,
    deleted: simple && typeof simple.deleted_edit_count === 'number' ? simple.deleted_edit_count : null,
    rights: (rights?.query?.logevents || []).map(logRow),
    blocks: (blocks?.query?.logevents || []).map(logRow),
  };
}

export interface GlobalEdit { wiki: string; url: string; title: string; at: string; revid: number; comment: string; delta: number | null }

export async function globalContribs(accounts: GlobalAccount[], user: string, wikis = 10, per = 20): Promise<GlobalEdit[]> {
  const top = accounts.filter((a) => a.editcount > 0).slice(0, wikis);
  const lists = await pmap(top, 4, async (a) => {
    try {
      const d = await call(apiFromUrl(a.url), { action: 'query', list: 'usercontribs', ucuser: user, uclimit: per, ucprop: 'ids|title|timestamp|comment|sizediff' });
      return (d.query?.usercontribs || []).map((c: any): GlobalEdit => ({ wiki: a.wiki, url: a.url, title: String(c.title), at: String(c.timestamp), revid: Number(c.revid), comment: String(c.comment || ''), delta: typeof c.sizediff === 'number' ? c.sizediff : null }));
    } catch {
      return [] as GlobalEdit[];
    }
  });
  return lists.flat().sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, wikis * per);
}
