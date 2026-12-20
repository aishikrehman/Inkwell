import { authedCall, csrfToken, type Token } from './auth';
import { call, chunks, WikiError } from './http';
import { config } from './config';

export interface ItemView {
  id: string;
  missing: boolean;
  redirectTo: string | null;
  lastrevid: number | null;
  modified: string | null;
  labels: Record<string, string>;
  descriptions: Record<string, string>;
  aliases: Record<string, string[]>;
  sitelinks: Record<string, string>;
  statements: number;
  properties: number;
  labelCount: number;
  descriptionCount: number;
  linksTo: string[];
}

export interface FullItem extends ItemView {
  allDescriptions: Record<string, string>;
  claimsTo: Record<string, string[]>;
}

export interface SitelinkConflict { site: string; a: string; b: string }
export interface DescriptionConflict { lang: string; a: string; b: string }

export interface MergeCheck {
  a: ItemView;
  b: ItemView;
  keep: string;
  sitelinkConflicts: SitelinkConflict[];
  descriptionConflicts: DescriptionConflict[];
  aLinksB: string[];
  bLinksA: string[];
  sharedSitelinks: string[];
  problems: string[];
}

export interface MergeOptions { ignoreDescriptions?: boolean; ignoreSitelinks?: boolean; redirect?: boolean; summary?: string }
export interface MergeResult { from: string; to: string; redirected: boolean; revid: number | null }

export const QID_RE = /^Q[1-9]\d*$/;

export function normQid(v: string): string | null {
  const m = /(?:^|[^A-Za-z0-9])(Q[1-9]\d*)\b/i.exec(` ${v.trim()}`);
  return m ? m[1].toUpperCase() : null;
}

export function qnum(id: string): number {
  return Number(id.replace(/^Q/i, '')) || Number.MAX_SAFE_INTEGER;
}

export function parsePairs(text: string): { pairs: [string, string][]; bad: string[] } {
  const pairs: [string, string][] = [];
  const bad: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const ids = (line.match(/Q[1-9]\d*/gi) || []).map((x) => x.toUpperCase());
    if (ids.length !== 2 || ids[0] === ids[1]) { bad.push(line); continue; }
    const key = [...ids].sort().join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push([ids[0], ids[1]]);
  }
  return { pairs, bad };
}

function itemTargets(claims: Record<string, any[]>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [prop, list] of Object.entries(claims || {})) {
    for (const c of list || []) {
      const ids: string[] = [];
      const v = c?.mainsnak?.datavalue;
      if (v?.type === 'wikibase-entityid' && v.value?.id) ids.push(v.value.id);
      for (const qs of Object.values<any[]>(c?.qualifiers || {})) for (const q of qs || []) if (q?.datavalue?.type === 'wikibase-entityid' && q.datavalue.value?.id) ids.push(q.datavalue.value.id);
      for (const id of ids) (out[id] ||= []).includes(prop) || out[id].push(prop);
    }
  }
  return out;
}

function pick<T>(all: Record<string, T>, langs: string[]): Record<string, T> {
  const out: Record<string, T> = {};
  for (const l of langs) if (all[l] !== undefined) out[l] = all[l];
  return out;
}

export function toFull(id: string, e: any, langs: string[]): FullItem {
  if (!e || e.missing !== undefined) {
    return { id, missing: true, redirectTo: null, lastrevid: null, modified: null, labels: {}, descriptions: {}, aliases: {}, sitelinks: {}, statements: 0, properties: 0, labelCount: 0, descriptionCount: 0, linksTo: [], allDescriptions: {}, claimsTo: {} };
  }
  const labels: Record<string, string> = {};
  for (const [l, v] of Object.entries<any>(e.labels || {})) labels[l] = v.value;
  const descriptions: Record<string, string> = {};
  for (const [l, v] of Object.entries<any>(e.descriptions || {})) descriptions[l] = v.value;
  const aliases: Record<string, string[]> = {};
  for (const [l, v] of Object.entries<any[]>(e.aliases || {})) aliases[l] = v.map((a) => a.value);
  const sitelinks: Record<string, string> = {};
  for (const [s, v] of Object.entries<any>(e.sitelinks || {})) sitelinks[s] = v.title;
  const claims = e.claims || {};
  const claimsTo = itemTargets(claims);
  return {
    id: e.id || id,
    missing: false,
    redirectTo: e.redirects?.to || (e.id && e.id !== id ? e.id : null),
    lastrevid: e.lastrevid ?? null,
    modified: e.modified ?? null,
    labels: pick(labels, langs),
    descriptions: pick(descriptions, langs),
    aliases: pick(aliases, langs),
    sitelinks,
    statements: Object.values<any[]>(claims).reduce((n, l) => n + (l?.length || 0), 0),
    properties: Object.keys(claims).length,
    labelCount: Object.keys(labels).length,
    descriptionCount: Object.keys(descriptions).length,
    linksTo: Object.keys(claimsTo),
    allDescriptions: descriptions,
    claimsTo,
  };
}

export function viewOf(f: FullItem): ItemView {
  const { allDescriptions: _d, claimsTo: _c, ...view } = f;
  return view;
}

export function langList(lang: string): string[] {
  const l = (lang || '').trim().toLowerCase();
  return [...new Set([l, 'en'].filter(Boolean))];
}

export async function loadItems(ids: string[], lang: string): Promise<Map<string, FullItem>> {
  const langs = langList(lang);
  const out = new Map<string, FullItem>();
  for (const part of chunks([...new Set(ids)], 25)) {
    const d = await call(config.wikidataApi, { action: 'wbgetentities', ids: part.join('|'), props: 'info|labels|descriptions|aliases|sitelinks|claims' });
    const entities = d.entities || {};
    for (const id of part) {
      const e = entities[id] || Object.values<any>(entities).find((x) => x?.redirects?.from === id);
      out.set(id, toFull(id, e, langs));
    }
  }
  return out;
}

export function defaultKeep(a: string, b: string): string {
  return qnum(a) <= qnum(b) ? a : b;
}

export function compareItems(a: FullItem, b: FullItem): MergeCheck {
  const sitelinkConflicts: SitelinkConflict[] = [];
  const sharedSitelinks: string[] = [];
  for (const [site, ta] of Object.entries(a.sitelinks)) {
    const tb = b.sitelinks[site];
    if (tb === undefined) continue;
    if (tb === ta) sharedSitelinks.push(site);
    else sitelinkConflicts.push({ site, a: ta, b: tb });
  }
  const descriptionConflicts: DescriptionConflict[] = [];
  for (const [lang, da] of Object.entries(a.allDescriptions)) {
    const db = b.allDescriptions[lang];
    if (db !== undefined && db !== da) descriptionConflicts.push({ lang, a: da, b: db });
  }
  const aLinksB = a.claimsTo[b.id] || [];
  const bLinksA = b.claimsTo[a.id] || [];
  const problems: string[] = [];
  if (a.missing || b.missing) problems.push('missing');
  if (a.redirectTo || b.redirectTo) problems.push('redirect');
  if (!a.missing && !b.missing && a.id === b.id) problems.push('same');
  if (aLinksB.length || bLinksA.length) problems.push('linked');
  if (sitelinkConflicts.length) problems.push('sitelinks');
  if (descriptionConflicts.length) problems.push('descriptions');
  return {
    a: viewOf(a),
    b: viewOf(b),
    keep: defaultKeep(a.id, b.id),
    sitelinkConflicts,
    descriptionConflicts,
    aLinksB,
    bLinksA,
    sharedSitelinks,
    problems,
  };
}

export async function checkMerge(a: string, b: string, lang: string): Promise<MergeCheck> {
  const items = await loadItems([a, b], lang);
  return compareItems(items.get(a)!, items.get(b)!);
}

export function blocking(check: MergeCheck, opts: MergeOptions): string[] {
  return check.problems.filter((p) => {
    if (p === 'descriptions') return !opts.ignoreDescriptions;
    if (p === 'sitelinks') return !opts.ignoreSitelinks;
    return true;
  });
}

export function ignoreList(opts: MergeOptions): string | undefined {
  const list = [opts.ignoreDescriptions && 'description', opts.ignoreSitelinks && 'sitelink'].filter(Boolean);
  return list.length ? list.join('|') : undefined;
}

export async function mergeItems(token: Token, from: string, to: string, opts: MergeOptions = {}): Promise<MergeResult> {
  if (!QID_RE.test(from) || !QID_RE.test(to) || from === to) throw new WikiError('badinput', 'Give two different items.');
  const api = config.wikidataApi;
  const csrf = await csrfToken(api, token);
  const d = await authedCall(api, {
    action: 'wbmergeitems',
    fromid: from,
    toid: to,
    ignoreconflicts: ignoreList(opts),
    summary: opts.summary || undefined,
    assert: 'user',
    token: csrf,
  }, token, true);
  let redirected = !!d.redirected;
  const revid: number | null = d.to?.lastrevid ?? null;
  if (!redirected && opts.redirect) {
    try {
      const fresh = await csrfToken(api, token);
      await authedCall(api, { action: 'wbcreateredirect', from, to, summary: opts.summary || undefined, assert: 'user', token: fresh }, token, true);
      redirected = true;
    } catch {}
  }
  return { from, to, redirected, revid };
}
