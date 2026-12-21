import { allOn, localize, RULE_ORDER, RULES, type LocalizeResult, type RuleId, type RuleInfo } from './bnlocalize';
import { TtlCache } from './cache';
import { call } from './http';
import type { SiteInfo } from './sites';
import { applyTypoFixes, compileTypos, findTypos, maskProtected, parseTypoList, type CompiledTypo, type TypoMatch, type TypoRule } from './typofix';

export { applyTypoFixes, compileTypos, findTypos, maskProtected as maskTypoProtected, parseTypoList };
export type { CompiledTypo, TypoMatch, TypoRule };
export type BnRuleId = RuleId;
export type BnRuleInfo = RuleInfo;
export type BnLocalizeResult = LocalizeResult;
export const BN_RULES: RuleInfo[] = RULES;
export const BN_RULE_ORDER: RuleId[] = RULE_ORDER;
export const localizeBn = localize;
export const allBnRules = allOn;
export const isBnRuleId = (v: unknown): v is RuleId => typeof v === 'string' && (RULE_ORDER as string[]).includes(v);

export interface TypoList { wiki: string; page: string; revid: number | null; rules: TypoRule[]; compiled: CompiledTypo[]; skipped: { word: string; error: string }[] }
export interface TypoListSource { wiki: string; page?: string | null }

const listPageCache = new TtlCache<string | null>(6 * 60 * 60_000);
const listCache = new TtlCache<TypoList>(60 * 60_000);

export async function typoListPage(site: SiteInfo): Promise<string | null> {
  const hit = listPageCache.get(site.dbname);
  if (hit !== undefined) return hit;
  const d = await call(site.api, { action: 'query', list: 'allpages', apnamespace: 4, apprefix: 'AutoWikiBrowser/Typos', aplimit: 20 });
  const page = ((d.query?.allpages || []) as { title: string }[]).map((p) => p.title).find((t) => /:AutoWikiBrowser\/Typos$/.test(t)) ?? null;
  listPageCache.set(site.dbname, page);
  return page;
}

export async function loadTypoList(site: SiteInfo, page?: string | null, refresh = false): Promise<TypoList | null> {
  const title = page?.trim() || (await typoListPage(site));
  if (!title) return null;
  const key = `${site.dbname}|${title}`;
  const hit = refresh ? undefined : listCache.get(key);
  if (hit) return hit;
  const d = await call(site.api, { action: 'query', titles: title, prop: 'revisions', rvprop: 'content|ids', rvslots: 'main', redirects: 1 });
  const p = d.query?.pages?.[0];
  if (!p || p.missing || p.invalid) return null;
  const rev = p.revisions?.[0];
  const rules = parseTypoList(rev?.slots?.main?.content ?? rev?.content ?? '');
  const { compiled, skipped } = compileTypos(rules);
  const list: TypoList = { wiki: site.dbname, page: p.title, revid: rev?.revid ?? null, rules, compiled, skipped: skipped.map((s) => ({ word: s.rule.word, error: s.error })) };
  listCache.set(key, list);
  return list;
}

export const MAX_USER_TYPO_RULES = 500;

export function readUserTypoRules(v: unknown): TypoRule[] {
  if (v === undefined || v === null || v === '') return [];
  const raw: unknown[] = typeof v === 'string' ? v.split('\n') : Array.isArray(v) ? v : [];
  const out: TypoRule[] = [];
  for (const item of raw) {
    let find = '';
    let replace = '';
    let word = '';
    if (typeof item === 'string') {
      const line = item.trim();
      if (!line || line.startsWith('#')) continue;
      const i = line.indexOf('=>');
      if (i < 0) throw new Error(`A rule needs "find => replace": ${line.slice(0, 60)}`);
      find = line.slice(0, i).trim();
      replace = line.slice(i + 2).trim();
    } else if (item && typeof item === 'object') {
      const o = item as Record<string, unknown>;
      find = typeof o.find === 'string' ? o.find : '';
      replace = typeof o.replace === 'string' ? o.replace : '';
      word = typeof o.word === 'string' ? o.word : '';
    }
    if (!find) continue;
    if (find.length > 500 || replace.length > 500) throw new Error('A rule is too long.');
    out.push({ word: word || find, find, replace });
    if (out.length > MAX_USER_TYPO_RULES) throw new Error(`Give at most ${MAX_USER_TYPO_RULES} rules.`);
  }
  const { skipped } = compileTypos(out);
  if (skipped.length) throw new Error(`Bad rule "${skipped[0].rule.find}": ${skipped[0].error}`);
  return out;
}

export interface TypoHit extends TypoMatch { source: string; before: string; after: string }

export function typoHits(text: string, lists: { source: string; compiled: CompiledTypo[] }[], ignore?: Set<string>): TypoHit[] {
  const masked = maskProtected(text);
  const all: (TypoMatch & { source: string; order: number })[] = [];
  lists.forEach((l, order) => {
    for (const m of findTypos(text, l.compiled, { masked, ignore, limitMs: 4000 })) all.push({ ...m, source: l.source, order });
  });
  all.sort((a, b) => a.start - b.start || a.order - b.order);
  const out: TypoHit[] = [];
  let end = -1;
  for (const h of all) {
    if (h.start < end) continue;
    end = h.end;
    const { order: _o, ...rest } = h;
    out.push({ ...rest, ...around(text, h.start, h.end) });
  }
  return out;
}

function around(text: string, start: number, end: number, n = 40): { before: string; after: string } {
  const a = Math.max(0, start - n);
  const b = Math.min(text.length, end + n);
  return {
    before: (a > 0 ? '…' : '') + text.slice(a, start).replace(/\s+/g, ' '),
    after: text.slice(end, b).replace(/\s+/g, ' ') + (b < text.length ? '…' : ''),
  };
}

const MASK_TAGS = ['ref', 'nowiki', 'pre', 'math', 'code', 'syntaxhighlight', 'source', 'gallery', 'score', 'timeline', 'chem', 'ce', 'mapframe', 'maplink', 'graph', 'templatedata', 'imagemap', 'references', 'hiero', 'poem', 'blockquote'];

export function proseMask(text: string): Uint8Array {
  const m = new Uint8Array(text.length);
  const mark = (a: number, b: number) => m.fill(1, Math.max(0, a), Math.min(b, text.length));
  const re = (r: RegExp) => { for (const x of text.matchAll(r)) mark(x.index!, x.index! + x[0].length); };
  re(/<!--[\s\S]*?(?:-->|$)/g);
  for (const t of MASK_TAGS) {
    re(new RegExp(`<${t}\\b[^>]*\\/>`, 'gi'));
    re(new RegExp(`<${t}\\b(?:[^>]*[^/>])?>[\\s\\S]*?(?:<\\/${t}\\s*>|$)`, 'gi'));
  }
  re(/<[^>\n]+>/g);
  for (const [open, close] of [['{{', '}}'], ['[[', ']]']] as const) {
    let i = 0;
    while (i < text.length - 1) {
      if (!m[i] && text.startsWith(open, i)) {
        let depth = 0;
        let j = i;
        while (j < text.length) {
          if (text.startsWith(open, j)) { depth++; j += 2; continue; }
          if (text.startsWith(close, j)) { depth--; j += 2; if (depth === 0) break; continue; }
          j++;
        }
        mark(i, j);
        i = j;
      } else i++;
    }
  }
  re(/\[(?:https?:)?\/\/[^\]\n]*\]/g);
  re(/\bhttps?:\/\/[^\s<>\]|]+/g);
  re(/__[A-Z]+__/g);
  re(/^\{\|.*$|^\|-.*$/gm);
  re(/^ .*$/gm);
  return m;
}

export interface FoldOptions { nukta?: boolean; aggressive?: boolean }

const BANGLA = /[\u0980-\u09FF]/;

export function foldWord(w: string, opts: FoldOptions = {}): string {
  if (!BANGLA.test(w)) return w.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[-‐‑'’]/g, '').normalize('NFC');
  let s = w.normalize('NFC')
    .replace(/[‌‍]/g, '')
    .replace(/ত্(?=$|[^\u0995-\u09B9])/g, 'ৎ')
    .replace(/ী/g, 'ি')
    .replace(/ূ/g, 'ু')
    .replace(/ঈ/g, 'ই')
    .replace(/ঊ/g, 'উ')
    .replace(/ঙ্([ক-ঘ])/g, 'ং$1')
    .replace(/্$/, '');
  if (opts.nukta !== false) s = s.replace(/য়/g, 'য').replace(/ড়/g, 'র').replace(/ঢ়/g, 'ঢ');
  if (opts.aggressive) s = s.replace(/ণ/g, 'ন').replace(/[শষ]/g, 'স').replace(/য(?!়)/g, 'জ');
  return s;
}

export interface SpellingForm { text: string; count: number; sample: string }
export interface SpellingGroup { key: string; forms: SpellingForm[]; total: number; sameLook: boolean }

const WORD = /[\p{L}\p{M}‌‍][\p{L}\p{M}‌‍'’-]*[\p{L}\p{M}]|[\p{L}]/gu;

function words(text: string, mask: Uint8Array): { start: number; end: number; w: string }[] {
  const out: { start: number; end: number; w: string }[] = [];
  for (const x of text.matchAll(WORD)) {
    let w = x[0];
    let s = x.index!;
    const lead = w.length - w.replace(/^[‌‍]+/, '').length;
    w = w.slice(lead).replace(/[‌‍]+$/, '');
    s += lead;
    const e = s + w.length;
    if (w.length < 2) continue;
    let masked = false;
    for (let i = s; i < e; i++) if (mask[i]) { masked = true; break; }
    if (!masked) out.push({ start: s, end: e, w });
  }
  return out;
}

export function spellingGroups(text: string, opts: FoldOptions = {}): SpellingGroup[] {
  const mask = proseMask(text);
  const byKey = new Map<string, Map<string, { start: number; end: number }[]>>();
  for (const { start, end, w } of words(text, mask)) {
    const k = foldWord(w, opts);
    if (k.length < 2) continue;
    let forms = byKey.get(k);
    if (!forms) byKey.set(k, (forms = new Map()));
    const occ = forms.get(w) || [];
    occ.push({ start, end });
    forms.set(w, occ);
  }
  const out: SpellingGroup[] = [];
  for (const [key, forms] of byKey) {
    if (forms.size < 2) continue;
    const list = [...forms.entries()].map(([t, occ]) => ({ text: t, count: occ.length, sample: text.slice(Math.max(0, occ[0].start - 30), occ[0].end + 30).replace(/\s+/g, ' ') }))
      .sort((a, b) => b.count - a.count || a.text.localeCompare(b.text));
    const sameLook = new Set(list.map((f) => f.text.normalize('NFKD').replace(/[‌‍]/g, ''))).size === 1;
    out.push({ key, forms: list, total: list.reduce((n, f) => n + f.count, 0), sameLook });
  }
  return out.sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));
}

export interface SpellingChoice { forms: string[]; to: string }

export function readSpellingChoices(v: unknown): SpellingChoice[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > 1000) throw new Error('Give at most 1000 spelling choices.');
  return v.flatMap((x): SpellingChoice[] => {
    const o = x && typeof x === 'object' ? (x as Record<string, unknown>) : {};
    const to = typeof o.to === 'string' ? o.to.trim() : '';
    const forms = Array.isArray(o.forms) ? o.forms.filter((f): f is string => typeof f === 'string' && !!f.trim() && f.length <= 100) : [];
    if (!to || to.length > 100 || !forms.length) return [];
    return [{ forms: [...new Set(forms)].slice(0, 50), to }];
  });
}

export function applySpelling(text: string, choices: SpellingChoice[]): { text: string; count: number } {
  const map = new Map<string, string>();
  for (const c of choices) for (const f of c.forms) if (f !== c.to) map.set(f, c.to);
  if (!map.size) return { text, count: 0 };
  const hits = words(text, proseMask(text)).filter((w) => map.has(w.w));
  let out = text;
  for (const h of hits.reverse()) out = out.slice(0, h.start) + map.get(h.w)! + out.slice(h.end);
  return { text: out, count: hits.length };
}

export interface TypoPick { start: number; end: number; from: string; to: string }

export function readTypoPicks(v: unknown): TypoPick[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > 5000) throw new Error('Give at most 5000 typo fixes.');
  return v.map((x) => {
    const o = x && typeof x === 'object' ? (x as Record<string, unknown>) : {};
    const start = Number(o.start);
    const end = Number(o.end);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || typeof o.from !== 'string' || typeof o.to !== 'string' || o.to.length > 1000) throw new Error('Bad typo fix.');
    return { start, end, from: o.from, to: o.to };
  });
}

export function readBnRules(v: unknown): RuleId[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new Error('Give a list of localisation rules.');
  return RULE_ORDER.filter((r) => v.includes(r));
}

export interface TypoPlan { typos?: TypoPick[]; spelling?: SpellingChoice[]; localize?: RuleId[] }
export interface TypoPlanResult { text: string; typos: number; spelling: number; localized: number; skipped: number; counts: Partial<Record<RuleId, number>> }

export function applyTypoPlan(text: string, plan: TypoPlan): TypoPlanResult {
  const picks = (plan.typos || []).filter((p) => text.slice(p.start, p.end) === p.from);
  const sorted = [...picks].sort((a, b) => a.start - b.start);
  const clean: TypoPick[] = [];
  let end = -1;
  for (const p of sorted) if (p.start >= end) { clean.push(p); end = p.end; }
  let out = applyTypoFixes(text, clean.map((p) => ({ ...p, word: '', rule: 0 })));
  const sp = applySpelling(out, plan.spelling || []);
  out = sp.text;
  let localized = 0;
  const counts: Partial<Record<RuleId, number>> = {};
  if (plan.localize?.length) {
    const enabled = Object.fromEntries(plan.localize.map((r) => [r, true])) as Partial<Record<RuleId, boolean>>;
    const r = localize(out, enabled);
    out = r.text;
    for (const id of plan.localize) if (r.counts[id]) { counts[id] = r.counts[id]; localized += r.counts[id]; }
  }
  return { text: out, typos: clean.length, spelling: sp.count, localized, skipped: (plan.typos?.length || 0) - clean.length, counts };
}

const SUMMARY: Record<string, { typos: string; spelling: string; localize: string; none: string }> = {
  en: { typos: '{n} typos fixed', spelling: 'spelling made consistent ({n})', localize: 'localised digits, dates and punctuation ({n})', none: 'Typo fixes' },
  bn: { typos: '{n}টি বানান ভুল ঠিক', spelling: 'বানানে সমতা ({n})', localize: 'সংখ্যা, তারিখ ও যতিচিহ্ন বাংলায় ({n})', none: 'বানান সংশোধন' },
};

const bnNum = (n: number) => String(n).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[+d]);

export function typoSummary(lang: string, r: Pick<TypoPlanResult, 'typos' | 'spelling' | 'localized'>): string {
  const s = SUMMARY[lang] || SUMMARY.en;
  const n = (v: number) => (lang === 'bn' ? bnNum(v) : String(v));
  const parts = [
    r.typos ? s.typos.replace('{n}', n(r.typos)) : '',
    r.spelling ? s.spelling.replace('{n}', n(r.spelling)) : '',
    r.localized ? s.localize.replace('{n}', n(r.localized)) : '',
  ].filter(Boolean);
  if (!parts.length) return s.none;
  const joined = parts.join(lang === 'bn' ? '; ' : '; ');
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

export interface TypoCheckOptions { lists?: TypoListSource[]; userRules?: TypoRule[]; fold?: FoldOptions; localize?: RuleId[] | 'all' | null; ignore?: string[] }
export interface TypoCheck {
  hits: TypoHit[];
  groups: SpellingGroup[];
  localize: { rules: { id: RuleId; label: string; hint: string; count: number; samples: { before: string; after: string }[] }[] } | null;
  lists: { wiki: string; page: string | null; revid: number | null; rules: number; skipped: number; error?: string }[];
}

export async function checkTypos(target: SiteInfo, text: string, opts: TypoCheckOptions, siteOf: (dbname: string) => Promise<SiteInfo>): Promise<TypoCheck> {
  const sources = opts.lists?.length ? opts.lists : [{ wiki: target.dbname, page: null }];
  const lists: TypoCheck['lists'] = [];
  const compiled: { source: string; compiled: CompiledTypo[] }[] = [];
  if (opts.userRules?.length) compiled.push({ source: 'mine', compiled: compileTypos(opts.userRules).compiled });
  for (const s of sources.slice(0, 5)) {
    try {
      const site = s.wiki === target.dbname ? target : await siteOf(s.wiki);
      const l = await loadTypoList(site, s.page);
      if (!l) { lists.push({ wiki: s.wiki, page: s.page || null, revid: null, rules: 0, skipped: 0, error: 'nolist' }); continue; }
      lists.push({ wiki: l.wiki, page: l.page, revid: l.revid, rules: l.compiled.length, skipped: l.skipped.length });
      compiled.push({ source: `${l.wiki}:${l.page}`, compiled: l.compiled });
    } catch (e) {
      lists.push({ wiki: s.wiki, page: s.page || null, revid: null, rules: 0, skipped: 0, error: (e as Error).message });
    }
  }
  const hits = typoHits(text, compiled, opts.ignore?.length ? new Set(opts.ignore) : undefined);
  const groups = spellingGroups(text, opts.fold);
  const wantLocal = opts.localize === 'all' ? RULE_ORDER : opts.localize === null ? null : opts.localize ?? (target.lang === 'bn' ? RULE_ORDER : null);
  let localizeOut: TypoCheck['localize'] = null;
  if (wantLocal) {
    const rules = RULES.filter((r) => wantLocal.includes(r.id)).map((r) => {
      const one = localize(text, { [r.id]: true });
      return { ...r, count: one.counts[r.id], samples: one.samples[r.id] };
    });
    localizeOut = { rules };
  }
  return { hits, groups, localize: localizeOut, lists };
}
