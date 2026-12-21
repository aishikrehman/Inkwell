import { authedCall, csrfToken, type Token } from './auth';
import { pmap } from './cache';
import { apiOf, wiki as wikiRef } from './sites';

export type NoteKind = 'mention' | 'talk' | 'thanks' | 'reverted' | 'linked' | 'other';
export interface InboxNote {
  key: string; wiki: string; url: string; id: number; type: string; category: string; section: string; kind: NoteKind;
  at: string; title: string; agent: string; read: boolean; revid: number | null; header: string; body: string; link: string; bundled: number;
}
export interface InboxError { wiki: string; message: string; code: string }

const ENTITIES: Record<string, string> = { '&nbsp;': ' ', '&quot;': '"', '&#039;': "'", '&#39;': "'", '&lt;': '<', '&gt;': '>', '&amp;': '&' };
export const plainText = (html: unknown) =>
  typeof html === 'string' ? html.replace(/<[^>]*>/g, '').replace(/&(nbsp|quot|#0?39|lt|gt|amp);/g, (m) => ENTITIES[m] ?? m).replace(/\s+/g, ' ').trim() : '';

export function noteKind(type: string, category: string): NoteKind {
  if (category.startsWith('mention') || type.startsWith('mention') || type === 'flow-mention') return 'mention';
  if (category === 'edit-user-talk' || type === 'edit-user-talk') return 'talk';
  if (category === 'reverted' || type === 'reverted') return 'reverted';
  if (category.includes('thank') || type.includes('thank')) return 'thanks';
  if (type === 'page-linked' || category === 'article-linked') return 'linked';
  return 'other';
}

export function toNote(n: any, wiki: string, url: string): InboxNote {
  const m = n['*'] && typeof n['*'] === 'object' ? n['*'] : {};
  const type = String(n.type || '');
  const category = String(n.category || '');
  let link = typeof m.links?.primary?.url === 'string' ? m.links.primary.url : '';
  if (link.startsWith('//')) link = `https:${link}`;
  else if (link.startsWith('/')) link = `${url}${link}`;
  return {
    key: `n:${wiki}:${n.id}`, wiki, url, id: Number(n.id) || 0, type, category, section: String(n.section || 'alert'), kind: noteKind(type, category),
    at: String(n.timestamp?.utciso8601 || ''), title: String(n.title?.full || ''), agent: String(n.agent?.name || ''), read: n.read !== undefined && n.read !== false,
    revid: typeof n.revid === 'number' ? n.revid : null, header: plainText(m.header) || plainText(m.compactHeader), body: plainText(m.body),
    link: /^https?:\/\//.test(link) ? link : '', bundled: Array.isArray(n.bundledIds) ? n.bundledIds.length : 0,
  };
}

async function urlOf(dbname: string): Promise<string | null> {
  try { return (await wikiRef(dbname)).url; } catch { return null; }
}

async function notesOn(api: string, token: Token, notwikis: string, filter: string, summary: boolean): Promise<any> {
  const d = await authedCall(api, {
    action: 'query', meta: 'notifications', notprop: 'list|count', notformat: 'model', notlimit: 50, notwikis, notfilter: filter, notunreadfirst: 1, notbundle: 1, notcrosswikisummary: summary || undefined,
  }, token);
  return d.query?.notifications || {};
}

const FILTERS = { unread: '!read', all: '!read|read' } as const;

export async function crossWikiNotifications(home: { wiki: string; url: string }, token: Token, filter: keyof typeof FILTERS = 'all', maxWikis = 30): Promise<{ notes: InboxNote[]; unread: number; errors: InboxError[] }> {
  const f = FILTERS[filter] || FILTERS.all;
  const notes = new Map<string, InboxNote>();
  const sources = new Set<string>();
  const errors: InboxError[] = [];
  const urls = new Map<string, string>([[home.wiki, home.url]]);
  const take = async (list: any[], fallback: string) => {
    for (const n of list) {
      if (n.type === 'foreign') { for (const db of Object.keys(n.sources || {})) sources.add(db); continue; }
      const db = String(n.wiki || fallback);
      if (!urls.has(db)) urls.set(db, (await urlOf(db)) || '');
      const note = toNote(n, db, urls.get(db) || '');
      if (note.id) notes.set(note.key, note);
    }
  };
  let count = 0;
  const homeApi = `${home.url}/w/api.php`;
  try {
    const r = await notesOn(homeApi, token, '*', f, true);
    count = Number(r.rawcount) || 0;
    await take(r.list || [], home.wiki);
  } catch {
    const r = await notesOn(homeApi, token, home.wiki, f, true);
    count = Number(r.rawcount) || 0;
    await take(r.list || [], home.wiki);
  }
  const have = new Set([...notes.values()].map((n) => n.wiki));
  const rest = [...sources].filter((db) => !have.has(db)).slice(0, maxWikis);
  await pmap(rest, 4, async (db) => {
    const url = urls.get(db) || (await urlOf(db));
    if (!url) return;
    urls.set(db, url);
    try {
      const r = await notesOn(`${url}/w/api.php`, token, db, f, false);
      await take(r.list || [], db);
    } catch (e) {
      errors.push({ wiki: db, message: (e as Error).message, code: (e as { code?: string }).code || 'error' });
    }
  });
  const list = [...notes.values()].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return { notes: list, unread: Math.max(count, list.filter((n) => !n.read).length), errors };
}

export async function markNotesRead(wikiName: string, token: Token, ids: number[] | 'all'): Promise<void> {
  const api = apiOf(await wikiRef(wikiName));
  const csrf = await csrfToken(api, token);
  await authedCall(api, { action: 'echomarkread', ...(ids === 'all' ? { all: 1 } : { list: ids.join('|') }), token: csrf }, token, true);
}

export interface WatchRow {
  key: string; wiki: string; url: string; type: 'edit' | 'new' | 'log'; ns: number; title: string; revid: number; oldRevid: number; user: string;
  at: string; comment: string; delta: number | null; unread: boolean; minor: boolean; bot: boolean; logType: string; logAction: string;
}

export function toWatchRow(r: any, wiki: string, url: string): WatchRow {
  const type = r.type === 'new' ? 'new' : r.type === 'log' ? 'log' : 'edit';
  const delta = typeof r.oldlen === 'number' && typeof r.newlen === 'number' ? r.newlen - r.oldlen : null;
  const revid = Number(r.revid) || 0;
  return {
    key: revid ? `w:${wiki}:${revid}` : `w:${wiki}:${r.logid || `${r.title}:${r.timestamp}`}`, wiki, url, type, ns: Number(r.ns) || 0, title: String(r.title || ''),
    revid, oldRevid: Number(r.old_revid) || 0, user: String(r.user || ''), at: String(r.timestamp || ''), comment: String(r.comment || ''), delta,
    unread: !!r.notificationtimestamp, minor: !!r.minor, bot: !!r.bot, logType: String(r.logtype || ''), logAction: String(r.logaction || ''),
  };
}

export async function watchlistOn(w: { wiki: string; url: string }, token: Token, hours: number, limit = 250): Promise<WatchRow[]> {
  const end = new Date(Date.now() - hours * 3_600_000).toISOString();
  const d = await authedCall(`${w.url}/w/api.php`, {
    action: 'query', list: 'watchlist', wlend: end, wllimit: limit, wltype: 'edit|new|log',
    wlprop: 'ids|title|flags|user|comment|timestamp|sizes|loginfo|notificationtimestamp',
  }, token);
  return (d.query?.watchlist || []).map((r: any) => toWatchRow(r, w.wiki, w.url));
}

export async function crossWikiWatchlist(wikis: { wiki: string; url: string }[], token: Token, hours: number): Promise<{ rows: WatchRow[]; errors: InboxError[] }> {
  const errors: InboxError[] = [];
  const lists = await pmap(wikis, 4, async (w) => {
    try { return await watchlistOn(w, token, hours); } catch (e) {
      errors.push({ wiki: w.wiki, message: (e as Error).message, code: (e as { code?: string }).code || 'error' });
      return [];
    }
  });
  return { rows: lists.flat().sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)), errors };
}

export async function markWatchSeen(wikiName: string, token: Token, titles: string[] | 'all'): Promise<void> {
  const api = apiOf(await wikiRef(wikiName));
  const csrf = await csrfToken(api, token);
  await authedCall(api, { action: 'setnotificationtimestamp', ...(titles === 'all' ? { entirewatchlist: 1 } : { titles: titles.join('|') }), token: csrf }, token, true);
}
