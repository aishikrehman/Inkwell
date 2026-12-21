import { authedCall, csrfToken, type Token } from './auth';
import { config } from './config';
import { call, chunks, WikiError } from './http';
import { entityLabelsIn } from './lexemes';
import { NS, splitTitle, type SiteInfo } from './sites';

export interface SdcFile { title: string; mid: string | null; exists: boolean; thumb: string | null; depicts: string[]; captions: Record<string, string>; revid: number | null }
export interface SdcSuggestion { id: string; label: string; from: string }
export interface SdcPlan { mid: string; title: string; addDepicts: string[]; captions: Record<string, string>; keptCaptions: string[] }

const ITEM = /^Q[1-9]\d*$/;
const CATEGORY_ITEM = 'Q4167836';

export async function sdcFiles(site: SiteInfo, titles: string[], thumbWidth = 160): Promise<SdcFile[]> {
  const out = new Map<string, SdcFile>();
  const order: string[] = [];
  for (const part of chunks(titles, 50)) {
    const d = await call(site.api, { action: 'query', titles: part.join('|'), prop: 'imageinfo|info', iiprop: 'url', iiurlwidth: thumbWidth });
    const norm = new Map<string, string>((d.query?.normalized || []).map((n: any) => [n.from, n.to]));
    const pages = new Map<string, any>((d.query?.pages || []).map((p: any) => [p.title, p]));
    for (const t of part) {
      const title = norm.get(t) || t;
      const p = pages.get(title);
      const exists = !!p && !p.missing && !p.invalid && p.ns === NS.file;
      order.push(title);
      out.set(title, { title, mid: exists ? `M${p.pageid}` : null, exists, thumb: p?.imageinfo?.[0]?.thumburl || null, depicts: [], captions: {}, revid: null });
    }
  }
  const mids = [...out.values()].map((f) => f.mid).filter((x): x is string => !!x);
  const byMid = new Map([...out.values()].filter((f) => f.mid).map((f) => [f.mid!, f]));
  for (const part of chunks(mids, 50)) {
    const d = await call(site.api, { action: 'wbgetentities', ids: part.join('|'), props: 'info|labels|claims' });
    for (const [id, e] of Object.entries((d.entities || {}) as Record<string, any>)) {
      const f = byMid.get(id);
      if (!f) continue;
      const claims = e.statements || e.claims || {};
      f.depicts = (claims.P180 || []).map((c: any) => c.mainsnak?.datavalue?.value?.id).filter((x: unknown): x is string => typeof x === 'string');
      for (const [lang, l] of Object.entries((e.labels || {}) as Record<string, { value: string }>)) f.captions[lang] = l.value;
      f.revid = Number(e.lastrevid) || null;
    }
  }
  return [...new Set(order)].map((t) => out.get(t)!);
}

export async function sdcSuggestions(site: SiteInfo, titles: string[], lang: string): Promise<Record<string, SdcSuggestion[]>> {
  const cats = new Map<string, string[]>();
  for (const part of chunks(titles, 50)) {
    const d = await call(site.api, { action: 'query', titles: part.join('|'), prop: 'categories', clshow: '!hidden', cllimit: 'max' });
    for (const p of d.query?.pages || []) cats.set(p.title, (p.categories || []).map((c: any) => c.title));
  }
  const allCats = [...new Set([...cats.values()].flat())].slice(0, 500);
  const catItem = new Map<string, string>();
  for (const part of chunks(allCats, 50)) {
    const d = await call(site.api, { action: 'query', titles: part.join('|'), prop: 'pageprops', ppprop: 'wikibase_item' });
    for (const p of d.query?.pages || []) if (p.pageprops?.wikibase_item) catItem.set(p.title, p.pageprops.wikibase_item);
  }
  const items = [...new Set(catItem.values())];
  const topic = new Map<string, string>();
  for (const part of chunks(items, 50)) {
    const d = await call(config.wikidataApi, { action: 'wbgetentities', ids: part.join('|'), props: 'claims' });
    for (const id of part) {
      const c = d.entities?.[id]?.claims || {};
      const isCat = (c.P31 || []).some((x: any) => x.mainsnak?.datavalue?.value?.id === CATEGORY_ITEM);
      const main = (c.P301 || []).map((x: any) => x.mainsnak?.datavalue?.value?.id).find((x: unknown) => typeof x === 'string' && ITEM.test(x));
      if (main) topic.set(id, main);
      else if (!isCat) topic.set(id, id);
    }
  }
  const labels = await entityLabelsIn([...new Set(topic.values())], lang);
  const out: Record<string, SdcSuggestion[]> = {};
  for (const t of titles) {
    const seen = new Set<string>();
    out[t] = [];
    for (const cat of cats.get(t) || []) {
      const item = catItem.get(cat);
      const q = item ? topic.get(item) : undefined;
      if (!q || seen.has(q)) continue;
      seen.add(q);
      out[t].push({ id: q, label: labels[q] || q, from: splitTitle(site, cat).rest });
    }
  }
  return out;
}

export function planSdc(file: SdcFile, depicts: string[], captions: Record<string, string>, replaceCaptions = false): SdcPlan | null {
  if (!file.mid) return null;
  const have = new Set(file.depicts);
  const addDepicts = [...new Set(depicts.filter((q) => ITEM.test(q) && !have.has(q)))];
  const set: Record<string, string> = {};
  const keptCaptions: string[] = [];
  for (const [lang, raw] of Object.entries(captions)) {
    const v = raw.replace(/\s+/g, ' ').trim();
    if (!v || !/^[a-z]{2,3}(?:-[a-z0-9]+)*$/i.test(lang)) continue;
    if (file.captions[lang] === v) continue;
    if (file.captions[lang] && !replaceCaptions) { keptCaptions.push(lang); continue; }
    set[lang] = v.slice(0, 250);
  }
  if (!addDepicts.length && !Object.keys(set).length) return null;
  return { mid: file.mid, title: file.title, addDepicts, captions: set, keptCaptions };
}

export function sdcEditData(plan: SdcPlan): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  if (plan.addDepicts.length) {
    data.claims = plan.addDepicts.map((id) => ({
      type: 'statement',
      rank: 'normal',
      mainsnak: { snaktype: 'value', property: 'P180', datavalue: { type: 'wikibase-entityid', value: { 'entity-type': 'item', 'numeric-id': Number(id.slice(1)), id } } },
    }));
  }
  if (Object.keys(plan.captions).length) data.labels = Object.fromEntries(Object.entries(plan.captions).map(([language, value]) => [language, { language, value }]));
  return data;
}

export async function saveSdc(site: SiteInfo, token: Token, plan: SdcPlan, summary: string, baserevid?: number | null): Promise<{ revid: number | null }> {
  if (!/^M[1-9]\d*$/.test(plan.mid)) throw new WikiError('badid', 'Bad file id.');
  const csrf = await csrfToken(site.api, token);
  const d = await authedCall(site.api, {
    action: 'wbeditentity', id: plan.mid, data: JSON.stringify(sdcEditData(plan)), summary, assert: 'user', token: csrf, ...(baserevid ? { baserevid } : {}),
  }, token, true);
  return { revid: Number(d.entity?.lastrevid) || null };
}
