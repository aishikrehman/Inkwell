import * as lib from '../lib';
import { GLOBAL, key } from './names';
import type { Page, SaveInput, SaveResult, SiteSettings, Source } from './types';

let localApi: any = null;
export function api(): any {
  return (localApi ||= new mw.Api({ ajax: { headers: { 'Api-User-Agent': `${GLOBAL}-gadget` } } }));
}

export function wrap<T = any>(jq: any): Promise<T> {
  return new Promise((resolve, reject) => {
    jq.then(resolve, (code: string, data: any) => {
      let info = data && data.error && data.error.info;
      if (!info && data && data.errors && data.errors[0]) info = data.errors[0].text || data.errors[0].html;
      if (!info && data && data.exception) info = data.exception;
      const err = new Error(info || code || 'error') as Error & { code?: string };
      err.code = code;
      reject(err);
    });
  });
}

const foreigns = new Map<string, any>();

export async function foreign(db: string): Promise<any> {
  const page = mw.config.get('wgDBname');
  if (db === page) return api();
  const hit = foreigns.get(db);
  if (hit) return hit;
  await mw.loader.using('mediawiki.ForeignApi');
  const w = await lib.wiki(db);
  const base = w.url.startsWith('//') ? 'https:' + w.url : w.url;
  const f = new mw.ForeignApi(`${base}/w/api.php`, { anonymous: false });
  foreigns.set(db, f);
  return f;
}

export function registerCurrentWiki(p: Page): void {
  const server = String(mw.config.get('wgCanonicalServer') || mw.config.get('wgServer') || '');
  const url = server.startsWith('//') ? 'https:' + server : server;
  lib.addWikis([
    { dbname: p.db, url, lang: p.contentLang, name: String(mw.config.get('wgSiteName') || p.db) },
    { dbname: 'wikidatawiki', url: 'https://www.wikidata.org', lang: 'en', name: 'Wikidata' },
    { dbname: 'commonswiki', url: 'https://commons.wikimedia.org', lang: 'en', name: 'Wikimedia Commons' },
    { dbname: 'metawiki', url: 'https://meta.wikimedia.org', lang: 'en', name: 'Meta-Wiki' },
  ]);
}

const LIST_KEY = key('wikis');
const DAY = 24 * 3600 * 1000;
let listPromise: Promise<{ dbname: string; url: string; lang: string; name: string }[]> | null = null;

export function wikiList(): Promise<{ dbname: string; url: string; lang: string; name: string }[]> {
  if (listPromise) return listPromise;
  try {
    const raw = mw.storage.get(LIST_KEY);
    const cached = raw ? JSON.parse(raw) : null;
    if (cached && Date.now() - cached.at < DAY && Array.isArray(cached.list)) {
      lib.addWikis(cached.list, true);
      return (listPromise = Promise.resolve(cached.list));
    }
  } catch {}
  listPromise = lib.wikis().then((m) => {
    const list = [...m.values()].sort((a, b) => a.dbname.localeCompare(b.dbname));
    try { mw.storage.set(LIST_KEY, JSON.stringify({ at: Date.now(), list })); } catch {}
    return list;
  });
  listPromise.catch(() => { listPromise = null; });
  return listPromise;
}

export async function readPage(title: string): Promise<Source & { model: string }> {
  const d = await wrap(api().get({ action: 'query', prop: 'revisions', titles: title, rvprop: ['content', 'ids', 'timestamp'], rvslots: 'main', formatversion: 2 }));
  const page = d.query.pages[0];
  if (page.missing || !page.revisions) throw new Error(`${page.title}: missing`);
  const rev = page.revisions[0];
  return { title: page.title, text: rev.slots.main.content, revid: rev.revid, timestamp: rev.timestamp, fromEditor: false, model: rev.slots.main.contentmodel };
}

export async function save(input: SaveInput): Promise<SaveResult> {
  const p: Record<string, unknown> = {
    action: 'edit', title: input.title, summary: input.summary, formatversion: 2, assert: mw.config.get('wgUserName') ? 'user' : undefined,
    watchlist: 'nochange', minor: input.minor || undefined, createonly: input.createOnly || undefined, baserevid: input.baseRevid || undefined,
  };
  if (input.appendText !== undefined) p.appendtext = input.appendText;
  else p.text = input.text;
  if (input.section) p.section = input.section;
  if (input.sectionTitle) p.sectiontitle = input.sectionTitle;
  if (input.baseRevid) p.nocreate = true;
  const d = await wrap(api().postWithEditToken(p));
  const e = d.edit || {};
  if (e.result !== 'Success') throw new Error(e.info || (e.captcha ? 'CAPTCHA' : 'Edit failed'));
  return { revid: e.newrevid ?? null, nochange: !!e.nochange, title: e.title || input.title };
}

export async function diff(oldText: string, newText: string): Promise<string> {
  await mw.loader.using('mediawiki.diff.styles').catch(() => null);
  const d = await wrap(api().post({
    action: 'compare', prop: 'diff', difftype: 'table', formatversion: 2,
    fromslots: 'main', 'fromtext-main': oldText, 'fromcontentmodel-main': 'wikitext',
    toslots: 'main', 'totext-main': newText, 'tocontentmodel-main': 'wikitext',
  }));
  return '<table class="diff diff-type-table"><colgroup><col class="diff-marker"><col class="diff-content"><col class="diff-marker"><col class="diff-content"></colgroup><tbody>' + (d.compare.body || '') + '</tbody></table>';
}

export async function loadSettings(): Promise<SiteSettings> {
  const empty = lib.emptySiteConfig();
  try {
    const url = mw.util.getUrl(lib.SITE_CONFIG_PAGE, { action: 'raw', ctype: 'application/json', maxage: 600, smaxage: 600 });
    const res = await window.fetch(url, { credentials: 'same-origin' });
    if (!res.ok) return empty;
    return lib.parseSiteConfig(await res.text()).config;
  } catch {
    return empty;
  }
}
