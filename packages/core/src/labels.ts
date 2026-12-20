import { call, chunks, WikiError } from './http';
import { authedCall, csrfToken, type Token } from './auth';
import { config } from './config';
import type { SiteInfo } from './sites';

export type TermField = 'labels' | 'descriptions' | 'aliases';

export interface ItemTerms {
  id: string;
  revid: number;
  missing?: boolean;
  labels: Record<string, string>;
  descriptions: Record<string, string>;
  aliases: Record<string, string[]>;
  sitelinks: Record<string, string>;
}

export interface TermChanges {
  labels?: Record<string, string>;
  descriptions?: Record<string, string>;
  aliases?: Record<string, string[]>;
}

export interface TermLanguage { code: string; name: string; autonym: string }

export const MAX_TERM = 250;
export const MAX_IDS = 500;

export function parseIds(text: string): string[] {
  const out = new Set<string>();
  for (const m of String(text || '').matchAll(/\bQ[1-9]\d{0,11}\b/gi)) out.add(m[0].toUpperCase());
  return [...out];
}

export const isLangCode = (s: string) => /^[a-z]{1,8}(-[a-z0-9]{1,8}){0,3}$/i.test(s);

export function wikipediaOf(lang: string): string {
  return `${lang.toLowerCase().replace(/-/g, '_')}wiki`;
}

export function stripDisambiguation(title: string): string {
  const t = title.replace(/_/g, ' ').trim();
  const out = t.replace(/\s*[（(][^()（）]*[)）]\s*$/u, '').trim();
  return out || t;
}

export async function itemsOfPages(site: SiteInfo, titles: string[]): Promise<{ title: string; qid: string | null }[]> {
  const found = new Map<string, string | null>();
  for (const part of chunks(titles, 50)) {
    const d = await call(site.api, { action: 'query', prop: 'pageprops', ppprop: 'wikibase_item', redirects: true, titles: part.join('|') });
    const q = d.query || {};
    const rename = new Map<string, string>();
    for (const n of q.normalized || []) rename.set(n.from, n.to);
    for (const r of q.redirects || []) rename.set(r.from, r.to);
    const byTitle = new Map<string, string | null>();
    for (const p of q.pages || []) byTitle.set(p.title, p.pageprops?.wikibase_item || null);
    for (const t of part) {
      let f = t;
      for (let i = 0; i < 5 && rename.has(f); i++) f = rename.get(f)!;
      found.set(t, byTitle.get(f) ?? null);
    }
  }
  return titles.map((title) => ({ title, qid: found.get(title) ?? null }));
}

export async function loadTerms(ids: string[], languages: string[]): Promise<ItemTerms[]> {
  const langs = [...new Set(languages)].filter(isLangCode);
  const sites = langs.map(wikipediaOf);
  const out: ItemTerms[] = [];
  for (const part of chunks(ids, 50)) {
    const d = await call(config.wikidataApi, {
      action: 'wbgetentities',
      ids: part.join('|'),
      props: 'info|labels|descriptions|aliases|sitelinks',
      languages: langs.join('|') || undefined,
      sitefilter: sites.join('|') || undefined,
    });
    for (const id of part) {
      const e = d.entities?.[id];
      if (!e || e.missing !== undefined) {
        out.push({ id, revid: 0, missing: true, labels: {}, descriptions: {}, aliases: {}, sitelinks: {} });
        continue;
      }
      const pick = (o: Record<string, { value: string }> | undefined) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, v.value]));
      const aliases: Record<string, string[]> = {};
      for (const [k, list] of Object.entries<{ value: string }[]>(e.aliases || {})) aliases[k] = list.map((a) => a.value);
      const sitelinks: Record<string, string> = {};
      for (const lang of langs) {
        const s = e.sitelinks?.[wikipediaOf(lang)];
        if (s?.title) sitelinks[lang] = s.title;
      }
      out.push({ id: e.id || id, revid: e.lastrevid || 0, labels: pick(e.labels), descriptions: pick(e.descriptions), aliases, sitelinks });
    }
  }
  return out;
}

export function sitelinkSuggestions(item: ItemTerms, languages: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const lang of languages) {
    const t = item.sitelinks[lang];
    if (!t || item.labels[lang] || t.includes(':')) continue;
    const s = stripDisambiguation(t);
    if (s && s.length <= MAX_TERM) out[lang] = s;
  }
  return out;
}

let languageCache: { at: number; list: TermLanguage[] } | null = null;

export async function termLanguages(uselang = 'en'): Promise<TermLanguage[]> {
  if (languageCache && Date.now() - languageCache.at < 24 * 3600 * 1000 && uselang === 'en') return languageCache.list;
  const d = await call(config.wikidataApi, { action: 'query', meta: 'wbcontentlanguages', wbclcontext: 'term', wbclprop: 'code|autonym|name', uselang });
  const list = Object.values<any>(d.query?.wbcontentlanguages || {})
    .map((l) => ({ code: String(l.code), name: String(l.name || l.code), autonym: String(l.autonym || '') }))
    .sort((a, b) => a.code.localeCompare(b.code));
  if (uselang === 'en') languageCache = { at: Date.now(), list };
  return list;
}

export function cleanTerm(v: string): string {
  return v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function cleanAliases(list: string[]): string[] {
  const out: string[] = [];
  for (const a of list) {
    const c = cleanTerm(a);
    if (c && !out.includes(c)) out.push(c);
  }
  return out;
}

export interface TermProblem { lang: string; field: TermField | 'both'; problem: 'same' | 'long' }

export function checkTerms(current: ItemTerms, changes: TermChanges): TermProblem[] {
  const problems: TermProblem[] = [];
  const langs = new Set([...Object.keys(changes.labels || {}), ...Object.keys(changes.descriptions || {}), ...Object.keys(changes.aliases || {})]);
  for (const lang of langs) {
    const label = changes.labels?.[lang] !== undefined ? cleanTerm(changes.labels[lang]) : current.labels[lang] || '';
    const desc = changes.descriptions?.[lang] !== undefined ? cleanTerm(changes.descriptions[lang]) : current.descriptions[lang] || '';
    if (label.length > MAX_TERM) problems.push({ lang, field: 'labels', problem: 'long' });
    if (desc.length > MAX_TERM) problems.push({ lang, field: 'descriptions', problem: 'long' });
    if (changes.aliases?.[lang]?.some((a) => cleanTerm(a).length > MAX_TERM)) problems.push({ lang, field: 'aliases', problem: 'long' });
    if (label && desc && label === desc) problems.push({ lang, field: 'both', problem: 'same' });
  }
  return problems;
}

export interface EditPlan {
  data: { labels?: Record<string, { language: string; value: string; remove?: '' }>; descriptions?: Record<string, { language: string; value: string; remove?: '' }>; aliases?: { language: string; value: string; add?: ''; remove?: '' }[] };
  count: number;
  languages: string[];
}

export function planTermEdit(current: ItemTerms, changes: TermChanges): EditPlan {
  const data: EditPlan['data'] = {};
  const langs = new Set<string>();
  let count = 0;
  for (const field of ['labels', 'descriptions'] as const) {
    for (const [lang, raw] of Object.entries(changes[field] || {})) {
      if (!isLangCode(lang)) continue;
      const v = cleanTerm(raw);
      const now = current[field][lang] || '';
      if (v === now) continue;
      data[field] ||= {};
      data[field]![lang] = v ? { language: lang, value: v } : { language: lang, value: '', remove: '' };
      langs.add(lang);
      count++;
    }
  }
  for (const [lang, raw] of Object.entries(changes.aliases || {})) {
    if (!isLangCode(lang)) continue;
    const want = cleanAliases(raw);
    const now = current.aliases[lang] || [];
    const ops: { language: string; value: string; add?: ''; remove?: '' }[] = [
      ...now.filter((a) => !want.includes(a)).map((value) => ({ language: lang, value, remove: '' as const })),
      ...want.filter((a) => !now.includes(a)).map((value) => ({ language: lang, value, add: '' as const })),
    ];
    if (!ops.length) continue;
    (data.aliases ||= []).push(...ops);
    langs.add(lang);
    count++;
  }
  return { data, count, languages: [...langs].sort() };
}

export async function saveTerms(token: Token, id: string, baseRevid: number | undefined, plan: EditPlan, summary: string): Promise<{ revid: number | null; nochange: boolean }> {
  if (!plan.count) return { revid: null, nochange: true };
  const api = config.wikidataApi;
  const csrf = await csrfToken(api, token);
  const d = await authedCall(api, {
    action: 'wbeditentity',
    id,
    data: JSON.stringify(plan.data),
    baserevid: baseRevid,
    summary,
    assert: 'user',
    token: csrf,
  }, token, true);
  if (!d.success) throw new WikiError('editfailed', 'Wikidata did not save the change.');
  const revid = d.entity?.lastrevid ?? null;
  return { revid, nochange: d.entity?.nochange !== undefined };
}
