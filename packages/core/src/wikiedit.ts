import { authedCall, csrfToken, type Token } from './auth';
import { pageChanged } from './cache';
import { config } from './config';
import { call, WikiError } from './http';
import type { SiteInfo } from './sites';

export { SUMMARY_SUFFIX, withSuffix } from './edittext';

export interface EditPage {
  title: string;
  exists: boolean;
  text: string;
  revid: number;
  timestamp: string | null;
  starttimestamp: string;
  qid: string | null;
  redirect: boolean;
  contentmodel: string;
  rtl: boolean;
  lang: string;
  protection: { type: string; level: string }[];
  ns: number;
}

export async function loadForEdit(site: SiteInfo, title: string): Promise<EditPage> {
  const d = await call(site.api, {
    action: 'query', titles: title, prop: 'revisions|pageprops|info', rvprop: 'content|ids|timestamp', rvslots: 'main', ppprop: 'wikibase_item',
    inprop: 'protection', curtimestamp: true, meta: 'siteinfo', siprop: 'general',
  });
  const p = d.query?.pages?.[0];
  if (!p || p.invalid) throw new WikiError('invalidtitle', p?.invalidreason || `${title} is not a valid title.`);
  const general = d.query?.general || {};
  const rtl = general.rtl === true || general.rtl === '';
  const lang = String(general.lang || site.lang);
  const starttimestamp = String(d.curtimestamp || new Date().toISOString().replace(/\.\d+Z$/, 'Z'));
  const protection = (p.protection || []).filter((x: any) => x.type === 'edit' || x.type === 'create').map((x: any) => ({ type: String(x.type), level: String(x.level) }));
  if (p.missing) {
    return { title: p.title, exists: false, text: '', revid: 0, timestamp: null, starttimestamp, qid: null, redirect: false, contentmodel: p.contentmodel || 'wikitext', rtl, lang, protection, ns: Number(p.ns) || 0 };
  }
  const rev = p.revisions?.[0];
  if (!rev) throw new WikiError('norevision', `No revision for ${title}`);
  return {
    title: p.title, exists: true, text: rev.slots?.main?.content ?? '', revid: rev.revid, timestamp: rev.timestamp, starttimestamp,
    qid: p.pageprops?.wikibase_item || null, redirect: p.redirect === true, contentmodel: p.contentmodel || 'wikitext', rtl, lang, protection, ns: Number(p.ns) || 0,
  };
}

export async function suggestTitles(site: SiteInfo, q: string, limit = 10): Promise<string[]> {
  const s = q.trim();
  if (!s) return [];
  const d = await call(site.api, { action: 'opensearch', search: s, limit, namespace: '*', redirects: 'return' });
  return Array.isArray(d) && Array.isArray(d[1]) ? (d[1] as unknown[]).map(String) : [];
}

export type WatchMode = 'watch' | 'unwatch' | 'preferences' | 'nochange';

export interface SaveInput {
  title: string;
  text: string;
  summary: string;
  minor?: boolean;
  watch?: WatchMode;
  isNew?: boolean;
  baseRevid?: number;
  basetimestamp?: string;
  starttimestamp?: string;
}

export interface SaveResult { revid: number | null; nochange: boolean; title: string; timestamp: string | null }

export async function saveEdit(site: SiteInfo, token: Token, input: SaveInput): Promise<SaveResult> {
  const csrf = await csrfToken(site.api, token);
  const d = await authedCall(site.api, {
    action: 'edit',
    title: input.title,
    text: input.text,
    summary: input.summary,
    minor: input.minor || undefined,
    notminor: input.minor ? undefined : true,
    watchlist: input.watch || 'preferences',
    createonly: input.isNew || undefined,
    nocreate: input.isNew ? undefined : true,
    baserevid: input.isNew ? undefined : input.baseRevid,
    basetimestamp: input.isNew ? undefined : input.basetimestamp,
    starttimestamp: input.starttimestamp,
    assert: 'user',
    token: csrf,
  }, token, true);
  const e = d.edit || {};
  if (e.result !== 'Success') throw new WikiError(e.captcha ? 'captcha' : 'editfailed', e.info || 'Edit failed');
  pageChanged(site.api, e.title || input.title);
  return { revid: e.newrevid ?? null, nochange: e.nochange !== undefined, title: e.title || input.title, timestamp: e.newtimestamp ?? null };
}

export async function compareTexts(site: SiteInfo, title: string, from: { revid?: number; text?: string }, to: string): Promise<string> {
  const base = from.revid ? { fromrev: from.revid } : { fromslots: 'main', 'fromtext-main': from.text ?? '', 'fromcontentmodel-main': 'wikitext', fromtitle: title || 'Diff' };
  const d = await call(site.api, { action: 'compare', ...base, toslots: 'main', 'totext-main': to, 'tocontentmodel-main': 'wikitext', totitle: title || 'Diff', topst: true, prop: 'diff' }, { post: true });
  return d.compare?.body || '';
}

export interface PageItem { qid: string | null; label: string | null; description: string | null; sitelinks: { site: string; title: string; url: string | null }[] }

export async function pageItem(site: SiteInfo, title: string): Promise<PageItem> {
  const d = await call(site.api, { action: 'query', titles: title, prop: 'pageprops', ppprop: 'wikibase_item', redirects: true });
  const qid: string | null = d.query?.pages?.[0]?.pageprops?.wikibase_item || null;
  if (!qid) return { qid: null, label: null, description: null, sitelinks: [] };
  const w = await call(config.wikidataApi, { action: 'wbgetentities', ids: qid, props: 'labels|descriptions|sitelinks/urls', languages: site.lang, languagefallback: true });
  const e = w.entities?.[qid] || {};
  const sitelinks = Object.values<any>(e.sitelinks || {}).map((s) => ({ site: String(s.site), title: String(s.title), url: s.url ? String(s.url) : null })).sort((a, b) => a.site.localeCompare(b.site));
  return { qid, label: e.labels?.[site.lang]?.value ?? Object.values<any>(e.labels || {})[0]?.value ?? null, description: e.descriptions?.[site.lang]?.value ?? Object.values<any>(e.descriptions || {})[0]?.value ?? null, sitelinks };
}
