import type { FastifyInstance, FastifyRequest } from 'fastify';
import { prisma } from '@wi/db';
import {
  COMMONS_API, TtlCache, apiFromUrl, badgesFrom, countList, crossWikiActivity, crossWikiDays, globalUser, shiftDay, streakOf, todayKey, tzOffset, yearsSince,
  type CrossWikiDays, type GlobalAccount, type GlobalUser,
} from '@wi/core';
import { HttpError, bad, body } from '../http';

const YEAR_DAYS = 371;
const DEFAULT_WIKIS = 8;
const heatCache = new TtlCache<CrossWikiDays>(5 * 60_000);
const countCache = new TtlCache<{ articles: { n: number; capped: boolean } | null; uploads: { n: number; capped: boolean } | null }>(30 * 60_000);

export const nameOf = (req: FastifyRequest) => {
  const u = req.session.username;
  if (!u || !req.session.userId) throw new HttpError(401, 'Log in first.', 'login');
  return u;
};

export async function mySettings(userId: number): Promise<{ dailyGoal: number; watchWikis: string[] }> {
  const s = await prisma.meSettings.findUnique({ where: { userId } });
  let watch: string[] = [];
  try { watch = JSON.parse(s?.watchWikis || '[]'); } catch { watch = []; }
  return { dailyGoal: s?.dailyGoal ?? 5, watchWikis: Array.isArray(watch) ? watch.filter((w): w is string => typeof w === 'string') : [] };
}

export const accountsOf = (g: GlobalUser | null): GlobalAccount[] => g?.accounts || [];

export function homeOf(g: GlobalUser | null): { wiki: string; url: string } {
  const list = accountsOf(g);
  const home = list.find((a) => a.wiki === g?.home) || list[0];
  return home ? { wiki: home.wiki, url: home.url } : { wiki: 'metawiki', url: 'https://meta.wikimedia.org' };
}

function pickWikis(g: GlobalUser | null, raw: unknown, max = 12): { wiki: string; url: string }[] {
  const list = accountsOf(g);
  const want = typeof raw === 'string' && raw.trim() ? raw.split(',').map((s) => s.trim()).filter(Boolean) : null;
  const chosen = want ? list.filter((a) => want.includes(a.wiki)) : list.filter((a) => a.editcount > 0).slice(0, DEFAULT_WIKIS);
  return chosen.slice(0, max).map((a) => ({ wiki: a.wiki, url: a.url }));
}

function yearStart(offset: number): Date {
  const first = shiftDay(todayKey(offset), -YEAR_DAYS);
  return new Date(Date.parse(`${first}T00:00:00Z`) - offset * 60_000);
}

async function heat(user: string, g: GlobalUser | null, wikisRaw: unknown, offset: number, force = false): Promise<CrossWikiDays> {
  const wikis = pickWikis(g, wikisRaw);
  const key = `${user}|${offset}|${wikis.map((w) => w.wiki).join(',')}`;
  const hit = force ? undefined : heatCache.get(key);
  if (hit) return hit;
  const r = await crossWikiDays(user, wikis, yearStart(offset), offset);
  heatCache.set(key, r);
  return r;
}

async function siteStats(userId: number, offset: number) {
  const since = yearStart(offset);
  const [total, tools, wikis, recent, rows] = await Promise.all([
    prisma.edit.count({ where: { userId } }),
    prisma.edit.groupBy({ by: ['tool'], where: { userId }, _count: { _all: true } }),
    prisma.edit.groupBy({ by: ['wiki'], where: { userId } }),
    prisma.edit.findMany({ where: { userId }, orderBy: { id: 'desc' }, take: 8, select: { id: true, tool: true, wiki: true, title: true, revid: true, createdAt: true } }),
    prisma.edit.findMany({ where: { userId, createdAt: { gte: since } }, select: { createdAt: true }, take: 50_000 }),
  ]);
  const days: Record<string, number> = {};
  for (const r of rows) {
    const k = new Date(r.createdAt.getTime() + offset * 60_000).toISOString().slice(0, 10);
    days[k] = (days[k] || 0) + 1;
  }
  return {
    total,
    tools: tools.map((t) => ({ tool: t.tool, n: t._count._all })).sort((a, b) => b.n - a.n),
    wikis: wikis.length,
    days,
    recent: recent.map((r) => ({ id: r.id, tool: r.tool, wiki: r.wiki, title: r.title, revid: r.revid, at: r.createdAt.toISOString() })),
  };
}

const publicAccounts = (g: GlobalUser | null) => accountsOf(g).map((a) => ({ wiki: a.wiki, url: a.url, editcount: a.editcount }));

export default async function meRoutes(app: FastifyInstance) {
  const login = { config: { login: true } };

  app.get('/api/me/summary', login, async (req) => {
    const user = nameOf(req);
    const offset = tzOffset((req.query as Record<string, string>).tz);
    const [g, settings, site] = await Promise.all([globalUser(user).catch(() => null), mySettings(req.session.userId!), siteStats(req.session.userId!, offset)]);
    return {
      user,
      global: g ? { editcount: g.editcount, registration: g.registration, home: g.home, groups: g.groups, locked: g.locked } : null,
      accounts: publicAccounts(g),
      goal: settings.dailyGoal,
      site,
    };
  });

  app.get('/api/me/heatmap', login, async (req) => {
    const user = nameOf(req);
    const q = req.query as Record<string, string>;
    const offset = tzOffset(q.tz);
    const g = await globalUser(user).catch(() => null);
    const [r, settings] = await Promise.all([heat(user, g, q.wikis, offset, q.refresh === '1'), mySettings(req.session.userId!)]);
    const today = todayKey(offset);
    return { today, days: r.days, byWiki: r.byWiki, wikis: r.wikis, goal: settings.dailyGoal, streak: streakOf(r.days, 1, today), goalStreak: streakOf(r.days, settings.dailyGoal, today) };
  });

  app.get('/api/me/achievements', login, async (req) => {
    const user = nameOf(req);
    const offset = tzOffset((req.query as Record<string, string>).tz);
    const userId = req.session.userId!;
    const g = await globalUser(user).catch(() => null);
    const home = homeOf(g);
    const [days, settings, site] = await Promise.all([heat(user, g, undefined, offset), mySettings(userId), siteStats(userId, offset)]);
    let counts = countCache.get(user);
    if (!counts) {
      const [articles, uploads] = await Promise.all([
        countList(apiFromUrl(home.url), { list: 'usercontribs', ucuser: user, ucshow: 'new', ucnamespace: 0, uclimit: 500, ucprop: 'ids' }, 'usercontribs', 2500).catch(() => null),
        countList(COMMONS_API, { list: 'logevents', letype: 'upload', leuser: user, lelimit: 500, leprop: 'ids' }, 'logevents', 2500).catch(() => null),
      ]);
      counts = { articles, uploads };
      countCache.set(user, counts);
    }
    const today = todayKey(offset);
    const any = streakOf(days.days, 1, today);
    const goal = streakOf(days.days, settings.dailyGoal, today);
    const accounts = accountsOf(g);
    const facts = {
      globalEdits: g?.editcount ?? 0,
      wikisEdited: accounts.filter((a) => a.editcount > 0).length,
      wikidataEdits: accounts.find((a) => a.wiki === 'wikidatawiki')?.editcount ?? 0,
      articles: counts.articles?.n ?? null, articlesCapped: !!counts.articles?.capped,
      uploads: counts.uploads?.n ?? null, uploadsCapped: !!counts.uploads?.capped,
      bestStreak: any.best, activeDays: any.active, goalBest: goal.best,
      years: yearsSince(g?.registration ?? null),
      siteEdits: site.total, siteTools: site.tools.length, siteWikis: site.wikis,
    };
    return { home: home.wiki, facts, badges: badgesFrom(facts) };
  });

  app.get('/api/me/activity', login, async (req) => {
    const user = nameOf(req);
    const q = req.query as Record<string, string>;
    const hours = Math.min(Math.max(Number(q.days) || 2, 1), 14) * 24;
    const g = await globalUser(user).catch(() => null);
    const wikis = pickWikis(g, q.wikis, 10).slice(0, q.wikis ? 10 : 5);
    const since = new Date(Date.now() - hours * 3_600_000);
    const [r, site] = await Promise.all([
      crossWikiActivity(wikis, user, since, 100),
      prisma.edit.findMany({ where: { userId: req.session.userId!, createdAt: { gte: since } }, select: { wiki: true, revid: true, tool: true }, take: 5000 }),
    ]);
    const tools = new Map(site.filter((e) => e.revid).map((e) => [`${e.wiki}:${e.revid}`, e.tool]));
    return {
      wikis: wikis.map((w) => w.wiki),
      items: r.items.slice(0, 300).map((i) => ({ ...i, tool: i.revid ? tools.get(`${i.wiki}:${i.revid}`) || null : null })),
      errors: r.errors,
    };
  });

  app.post('/api/me/goal', login, async (req) => {
    nameOf(req);
    const n = Number(body(req).dailyGoal);
    if (!Number.isInteger(n) || n < 1 || n > 500) throw bad('Give a goal between 1 and 500 edits a day.');
    const userId = req.session.userId!;
    await prisma.meSettings.upsert({ where: { userId }, create: { userId, dailyGoal: n }, update: { dailyGoal: n } });
    return { goal: n };
  });
}
