import type { FastifyInstance } from 'fastify';
import { prisma } from '@wi/db';
import { WikiError, crossWikiNotifications, crossWikiWatchlist, globalUser, markNotesRead, markWatchSeen, wiki as wikiRef } from '@wi/core';
import { HttpError, bad, body, names, tokenOf } from '../http';
import { accountsOf, homeOf, mySettings, nameOf } from './me';

const MAX_WATCH_WIKIS = 15;
const GRANT = /^(mwoauth|permissiondenied|readapidenied|notloggedin|mustbeloggedin)/;

const friendly = (e: { wiki: string; message: string; code: string }) =>
  GRANT.test(e.code) ? { ...e, message: 'No permission: log in again, or open this wiki once while logged in.', code: 'grant' } : e;

function idList(v: unknown): number[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.map(Number).filter((x) => Number.isInteger(x) && x > 0))].slice(0, 50);
}

async function wikiName(v: unknown): Promise<string> {
  const db = typeof v === 'string' ? v.trim() : '';
  if (!db) throw bad('Give a wiki.');
  return (await wikiRef(db)).dbname;
}

function snoozeKey(v: unknown): string {
  const k = typeof v === 'string' ? v.trim() : '';
  if (!/^[nw]:[a-z0-9_]{2,64}:[^\s]{1,120}$/i.test(k)) throw bad('Bad item.');
  return k;
}

export default async function inboxRoutes(app: FastifyInstance) {
  const login = { config: { login: true } };

  app.get('/api/inbox', login, async (req) => {
    const user = nameOf(req);
    const token = await tokenOf(req);
    const q = req.query as Record<string, string>;
    const hours = Math.min(Math.max(Number(q.hours) || 72, 1), 720);
    const filter = q.filter === 'unread' ? 'unread' : 'all';
    const userId = req.session.userId!;
    const g = await globalUser(user).catch(() => null);
    const home = homeOf(g);
    const settings = await mySettings(userId);
    const accounts = accountsOf(g);
    const urlOf = async (db: string) => accounts.find((a) => a.wiki === db)?.url || (await wikiRef(db).then((w) => w.url).catch(() => ''));
    const watchNames = settings.watchWikis.length ? settings.watchWikis : [home.wiki];
    const watchWikis = (await Promise.all(watchNames.map(async (db) => ({ wiki: db, url: await urlOf(db) })))).filter((w) => w.url);
    await prisma.inboxSnooze.deleteMany({ where: { userId, until: { lt: new Date() } } });
    const [notes, watch, snoozes] = await Promise.all([
      crossWikiNotifications(home, token, filter).catch((e) => ({ notes: [], unread: 0, errors: [{ wiki: home.wiki, message: (e as Error).message, code: e instanceof WikiError ? e.code : 'error' }] })),
      crossWikiWatchlist(watchWikis, token, hours),
      prisma.inboxSnooze.findMany({ where: { userId }, select: { key: true, until: true } }),
    ]);
    return {
      home: home.wiki,
      hours,
      notes: notes.notes,
      unread: notes.unread,
      watch: watch.rows,
      watchWikis: watchWikis.map((w) => w.wiki),
      accounts: accounts.map((a) => ({ wiki: a.wiki, url: a.url, editcount: a.editcount })),
      snoozes: Object.fromEntries(snoozes.map((s) => [s.key, s.until.toISOString()])),
      errors: [...notes.errors.map((e) => friendly({ ...e })), ...watch.errors.map((e) => friendly({ ...e }))],
    };
  });

  app.post('/api/inbox/read', login, async (req) => {
    nameOf(req);
    const b = body(req);
    const wiki = await wikiName(b.wiki);
    const ids = b.all === true ? 'all' : idList(b.ids);
    if (ids !== 'all' && !ids.length) throw bad('Give notification ids, or all.');
    await markNotesRead(wiki, await tokenOf(req), ids);
    return { ok: true };
  });

  app.post('/api/inbox/seen', login, async (req) => {
    nameOf(req);
    const b = body(req);
    const wiki = await wikiName(b.wiki);
    const titles = b.all === true ? 'all' : names(b.titles, 50);
    if (titles !== 'all' && !titles.length) throw bad('Give page titles, or all.');
    await markWatchSeen(wiki, await tokenOf(req), titles);
    return { ok: true };
  });

  app.post('/api/inbox/snooze', login, async (req) => {
    nameOf(req);
    const b = body(req);
    const key = snoozeKey(b.key);
    const userId = req.session.userId!;
    if (b.until === null || b.until === undefined || b.until === '') {
      await prisma.inboxSnooze.deleteMany({ where: { userId, key } });
      return { ok: true };
    }
    const until = new Date(String(b.until));
    if (Number.isNaN(until.getTime()) || until.getTime() <= Date.now()) throw bad('Pick a time in the future.');
    if (until.getTime() > Date.now() + 366 * 86_400_000) throw bad('Snooze for at most a year.');
    await prisma.inboxSnooze.upsert({ where: { userId_key: { userId, key } }, create: { userId, key, until }, update: { until } });
    return { ok: true, until: until.toISOString() };
  });

  app.post('/api/inbox/wikis', login, async (req) => {
    nameOf(req);
    const raw = body(req).wikis;
    if (!Array.isArray(raw)) throw bad('Give a list of wikis.');
    const list = [...new Set(raw.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean))];
    if (list.length > MAX_WATCH_WIKIS) throw new HttpError(400, `Choose at most ${MAX_WATCH_WIKIS} wikis.`, 'toomany');
    const checked = await Promise.all(list.map(wikiName));
    const userId = req.session.userId!;
    const json = JSON.stringify(checked);
    await prisma.meSettings.upsert({ where: { userId }, create: { userId, watchWikis: json }, update: { watchWikis: json } });
    return { wikis: checked };
  });
}
