import { call, WikiError } from './http';
import type { SiteInfo } from './sites';

export interface PageText { title: string; ns: number; text: string; revid: number; qid: string | null; timestamp: string }

export async function readPage(site: SiteInfo, title: string, follow = false): Promise<PageText | null> {
  const d = await call(site.api, { action: 'query', titles: title, prop: 'revisions|pageprops', rvprop: 'content|ids|timestamp', rvslots: 'main', ppprop: 'wikibase_item', redirects: follow || undefined });
  const p = d.query?.pages?.[0];
  if (!p || p.missing || p.invalid) return null;
  const rev = p.revisions?.[0];
  if (!rev) throw new WikiError('norevision', `No revision for ${title}`);
  return { title: p.title, ns: p.ns, text: rev.slots.main.content, revid: rev.revid, qid: p.pageprops?.wikibase_item || null, timestamp: rev.timestamp };
}

export async function renderPreview(site: SiteInfo, title: string, text: string): Promise<string> {
  const d = await call(site.api, { action: 'parse', title: title || 'Preview', text, contentmodel: 'wikitext', prop: 'text', disablelimitreport: true, pst: true }, { post: true });
  const server = site.server.startsWith('//') ? 'https:' + site.server : site.server;
  return String(d.parse.text).replace(/(href|src)="\/(?!\/)/g, `$1="${server}/`).replace(/<a /g, '<a target="_blank" rel="noopener" ');
}

export async function diff(site: SiteInfo, title: string, text: string): Promise<string> {
  const d = await call(site.api, { action: 'compare', fromtitle: title, totext: text, tocontentmodel: 'wikitext', topst: true, prop: 'diff' }, { post: true });
  return d.compare?.body || '';
}
