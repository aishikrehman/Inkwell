import { call } from './http';
import { config } from './config';
import { sitelinks } from './resolve';
import { NS, splitTitle, type SiteInfo } from './sites';

const ANCHOR = { site: 'enwiki', title: 'Template:Interlanguage link' };
let anchorQid: Promise<string | null> | null = null;
const cache = new Map<string, { at: number; names: Promise<string[]> }>();

function qidOfAnchor(): Promise<string | null> {
  anchorQid ||= call(config.wikidataApi, { action: 'wbgetentities', sites: ANCHOR.site, titles: ANCHOR.title, props: 'info' })
    .then((d) => Object.keys(d.entities || {}).find((k) => /^Q\d+$/.test(k)) || null)
    .catch(() => { anchorQid = null; return null; });
  return anchorQid;
}

async function load(site: SiteInfo): Promise<string[]> {
  const qid = await qidOfAnchor();
  if (!qid) return [];
  const local = (await sitelinks([qid], site.dbname)).get(qid);
  if (!local) return [];
  const data = await call(site.api, { action: 'query', titles: local, prop: 'redirects', rdnamespace: NS.template, rdlimit: 'max' });
  const page = data.query?.pages?.[0];
  const names = [local, ...(page?.redirects || []).map((r: any) => r.title)];
  return [...new Set(names.map((n) => splitTitle(site, n).rest))];
}

export function interlanguageTemplates(site: SiteInfo): Promise<string[]> {
  const hit = cache.get(site.dbname);
  if (hit && Date.now() - hit.at < 24 * 3600 * 1000) return hit.names;
  const names = load(site).catch(() => [] as string[]);
  cache.set(site.dbname, { at: Date.now(), names });
  return names;
}
