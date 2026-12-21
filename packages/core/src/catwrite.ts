import { authedCall, csrfToken, setSitelink, type Token } from './auth';
import { config } from './config';
import { call, chunks, WikiError } from './http';
import { splitTitle, type SiteInfo } from './sites';

async function labelIfMissing(token: Token, qid: string, lang: string, label: string): Promise<void> {
  const d = await call(config.wikidataApi, { action: 'wbgetentities', ids: qid, props: 'labels', languages: lang });
  if (d.entities?.[qid]?.labels?.[lang]) return;
  const csrf = await csrfToken(config.wikidataApi, token);
  await authedCall(config.wikidataApi, { action: 'wbsetlabel', id: qid, language: lang, value: label, assert: 'user', token: csrf }, token, true);
}

export async function linkToItem(token: Token, target: SiteInfo, title: string, qid: string): Promise<void> {
  await setSitelink(token, qid, target.dbname, title);
  try { await labelIfMissing(token, qid, target.lang, splitTitle(target, title).rest); } catch {}
}

export async function createItem(token: Token, source: SiteInfo, target: SiteInfo, sourceTitle: string, localTitle: string): Promise<string> {
  const csrf = await csrfToken(config.wikidataApi, token);
  const labels: Record<string, { language: string; value: string }> = {
    [source.lang]: { language: source.lang, value: splitTitle(source, sourceTitle).rest },
    [target.lang]: { language: target.lang, value: splitTitle(target, localTitle).rest },
  };
  const data = {
    labels,
    sitelinks: { [source.dbname]: { site: source.dbname, title: sourceTitle }, [target.dbname]: { site: target.dbname, title: localTitle } },
  };
  const d = await authedCall(config.wikidataApi, { action: 'wbeditentity', new: 'item', data: JSON.stringify(data), assert: 'user', token: csrf }, token, true);
  const id = d.entity?.id;
  if (!id) throw new WikiError('wikidata', 'Wikidata did not return a new item.');
  return id;
}
export async function watchPages(target: SiteInfo, token: Token, titles: string[], unwatch: boolean): Promise<number> {
  if (!titles.length) return 0;
  const t = await authedCall(target.api, { action: 'query', meta: 'tokens', type: 'watch' }, token);
  const wt = t.query?.tokens?.watchtoken;
  if (!wt) throw new WikiError('notoken', 'No watch token.');
  let n = 0;
  for (const part of chunks(titles, 50)) {
    const d = await authedCall(target.api, { action: 'watch', titles: part.join('|'), unwatch: unwatch || undefined, token: wt }, token, true);
    n += (d.watch || []).filter((w: any) => (unwatch ? w.unwatched !== undefined : w.watched !== undefined)).length;
  }
  return n;
}
