import { ALL_FIXES, type FixOptions, type MtEngine } from '@wi/shared';
import { analyze } from './analyze';
import { applyRules, RULE_PACKS, validateRules, type ApplyOptions, type ApplyResult, type Rule } from './batchedit';
import type { CatOp } from './categories';
import type { TidyOptions } from './catsync';
import { applyLinkChoices, type LinkChoice } from './disambig';
import { citeTemplatesFor, editTextCategories, tagAliasesFor, textDisambigLinks, textRedirectLinks, toolSummary, withSuffix, type ToolUse } from './edittext';
import { baseName, replaceFile } from './fileusage';
import { applyRefs, proposeRefs } from './reffill';
import { NS, nsName, siteInfo, type SiteInfo } from './sites';
import { applyTags, findTagTemplates, normalizeTagSet, type TagSet } from './tagger';
import { translateWikitext } from './translate';
import { interlanguageTemplates } from './wrappers';
import { checkTypos, applyTypoPlan, readBnRules, readSpellingChoices, readTypoPicks, readUserTypoRules, typoSummary, type TypoListSource } from './typos';
import { normalizeInfoboxMapping, proposeInfobox } from './infobox';

export const TRANSFORMS = [
  { id: 'linkfixer', source: true, options: ['extraWrappers', ...(Object.keys(ALL_FIXES) as (keyof FixOptions)[])] },
  { id: 'kitcat', source: false, options: ['ops', 'tidy'] },
  { id: 'reffill', source: false, options: ['picks', 'accessDate'] },
  { id: 'tagger', source: false, options: ['set', 'add', 'remove', 'date', 'group'] },
  { id: 'disambig', source: false, options: ['choices'] },
  { id: 'batchedit', source: false, options: ['rules', 'pack'] },
  { id: 'translate', source: true, options: ['engine', 'from', 'to'] },
  { id: 'fileusage', source: false, options: ['from', 'to'] },
  { id: 'redirects', source: false, options: ['choices'] },
  { id: 'typos', source: false, options: ['lists', 'rules', 'typos', 'spelling', 'localize', 'ignore'] },
  { id: 'infobox', source: false, options: ['mapping', 'qid'] },
] as const;

export type TransformId = (typeof TRANSFORMS)[number]['id'];
export const TRANSFORM_IDS: TransformId[] = TRANSFORMS.map((t) => t.id);
export const isTransformId = (v: unknown): v is TransformId => typeof v === 'string' && (TRANSFORM_IDS as string[]).includes(v);

export interface TransformChange { kind: string; from: string; to: string; label?: string }
export interface TransformResult { text: string; changes: TransformChange[]; summary: string; notes: string[]; data?: unknown }
export interface TransformInput extends TransformContext { title: string; text: string; options: Record<string, unknown> }
export type RuleRunner = (text: string, rules: Rule[], opts: ApplyOptions) => ApplyResult;
export interface TransformContext { target: SiteInfo; source?: SiteInfo | null; title?: string; runRules?: RuleRunner }

export class TransformInputError extends Error {
  constructor(message: string, public code = 'badinput') {
    super(message);
  }
}

export const MAX_TRANSFORM_TEXT = 2 * 1024 * 1024;
export const MAX_TRANSLATE_TEXT = 50_000;

const fail = (message: string, code?: string): never => { throw new TransformInputError(message, code); };
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

function strings(v: unknown, max: number, len = 255): string[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) fail('Give a list of names.');
  const out = [...new Set((v as unknown[]).filter((x): x is string => typeof x === 'string').map((x) => x.replace(/_/g, ' ').trim()).filter(Boolean))];
  if (out.length > max) fail(`Give at most ${max} names.`);
  if (out.some((x) => x.length > len)) fail('A name is too long.');
  return out;
}

export function readFixOptions(v: unknown): FixOptions {
  const o = obj(v);
  const out = { ...ALL_FIXES };
  for (const k of Object.keys(ALL_FIXES) as (keyof FixOptions)[]) if (typeof o[k] === 'boolean') out[k] = o[k] as boolean;
  return out;
}

export function readCatOps(v: unknown): CatOp[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) fail('Give a list of category changes.');
  const list = v as unknown[];
  if (list.length > 100) fail('Give at most 100 category changes.');
  return list.map((raw): CatOp => {
    const o = obj(raw);
    const name = str(o.name, 255);
    const key = typeof o.sortkey === 'string' && o.sortkey ? o.sortkey.slice(0, 255) : null;
    if (o.op === 'add' && name) return { op: 'add', name, sortkey: key };
    if (o.op === 'remove' && name) return { op: 'remove', name };
    if (o.op === 'rename' && str(o.from, 255) && str(o.to, 255)) return { op: 'rename', from: str(o.from, 255), to: str(o.to, 255) };
    if (o.op === 'sortkey' && name) return { op: 'sortkey', name, sortkey: key };
    return fail('Bad category change.');
  });
}

export function readTidy(v: unknown): TidyOptions | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const out: TidyOptions = { sort: o.sort === true, keepInPlace: o.keepInPlace === true, removeRed: o.removeRed === true };
  if (Array.isArray(o.below)) out.below = o.below.filter((x): x is string => typeof x === 'string').map((x) => x.trim().slice(0, 255)).filter(Boolean).slice(0, 50);
  if (o.defaultsort === null || typeof o.defaultsort === 'string') out.defaultsort = typeof o.defaultsort === 'string' ? o.defaultsort.slice(0, 255) : null;
  return out.sort || out.removeRed || out.defaultsort !== undefined ? out : null;
}

export function readLinkChoices(v: unknown): LinkChoice[] {
  if (!Array.isArray(v)) fail('Give a list of link choices.');
  const list = v as unknown[];
  if (list.length > 2000) fail('Too many link choices.');
  return list.map((raw): LinkChoice => {
    const o = obj(raw);
    const start = Number(o.start);
    const end = Number(o.end);
    const action = o.action === 'unlink' || o.action === 'retarget' ? o.action : 'keep';
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || typeof o.raw !== 'string') fail('Bad link choice.');
    if (action === 'retarget' && (typeof o.to !== 'string' || !o.to.trim() || o.to.length > 255)) fail('Give a target for each retargeted link.');
    return { start, end, raw: o.raw as string, action, to: typeof o.to === 'string' ? o.to : undefined };
  });
}

export function readRefPicks(v: unknown): { raw: string; replacement: string }[] {
  if (!Array.isArray(v) || v.length > 100) fail('Give at most 100 references.');
  return (v as unknown[]).map((x) => {
    const o = obj(x);
    const raw = typeof o.raw === 'string' ? o.raw : '';
    const replacement = typeof o.replacement === 'string' ? o.replacement.trim() : '';
    if (!raw || raw.length > 4000 || !replacement || replacement.length > 8000) fail('Bad reference change.');
    if (!/^<ref\b/i.test(replacement) || !/<\/ref\s*>$/i.test(replacement)) fail('A new reference must start with <ref> and end with </ref>.', 'badref');
    return { raw, replacement };
  });
}

export function readRules(o: Record<string, unknown>): Rule[] {
  if (o.rules === undefined && typeof o.pack === 'string') {
    const pack = RULE_PACKS.find((p) => p.id === o.pack);
    return pack ? pack.rules : fail('Unknown rule pack.', 'badrules');
  }
  try {
    return validateRules(o.rules);
  } catch (e) {
    return fail((e as Error).message, 'badrules');
  }
}

export function readEngine(v: unknown, fallback: MtEngine): MtEngine {
  if (v === undefined || v === null || v === '') return fallback;
  if (v === 'none' || v === 'mint' || v === 'google') return v;
  return fail('Unknown translation engine.');
}


const done = (lang: string, text: string, changes: TransformChange[], use: ToolUse, notes: string[] = [], data?: unknown): TransformResult =>
  ({ text, changes, summary: withSuffix(toolSummary(lang, use)), notes, ...(data !== undefined && { data }) });

export async function runTransform(id: TransformId, ctx: TransformContext, text: string, options: Record<string, unknown> = {}): Promise<TransformResult> {
  const { target } = ctx;
  const title = ctx.title || '';
  const o = options;
  const lang = target.lang;
  if (text.length > MAX_TRANSFORM_TEXT) fail('The text is too long.', 'toolong');
  switch (id) {
    case 'linkfixer': {
      const source = ctx.source || fail('Give the source wiki.', 'nosource');
      const auto = await interlanguageTemplates(target);
      const wrappers = [...new Set([...auto, ...strings(o.extraWrappers, 50)])];
      const r = await analyze(text, { source, target, wrappers }, readFixOptions(o));
      const notes = r.missing.length ? [`${r.missing.length} linked pages have a Wikidata item but no local page.`] : [];
      return done(lang, r.text, r.changes.map((c) => ({ kind: c.kind, from: c.from, to: c.to, ...(c.viaRedirect && { label: 'via redirect' }) })), { links: r.changes.length }, notes, { missing: r.missing });
    }
    case 'kitcat': {
      const ops = readCatOps(o.ops);
      const tidy = readTidy(o.tidy);
      if (!ops.length && !tidy) fail('Give category changes (ops) or tidy options.', 'noops');
      const r = await editTextCategories(target, title, text, ops, tidy);
      const changes: TransformChange[] = r.applied.map((op) => {
        if (op.op === 'add') return { kind: 'category', from: '', to: op.name };
        if (op.op === 'remove') return { kind: 'category', from: op.name, to: '' };
        if (op.op === 'rename') return { kind: 'category', from: op.from, to: op.to };
        return { kind: 'sortkey', from: op.name, to: op.name, label: op.sortkey ?? '' };
      });
      for (const red of r.red) changes.push({ kind: 'category', from: red, to: '', label: 'red category' });
      if (r.sorted) changes.push({ kind: 'sort', from: '', to: '' });
      if (r.defaultsort) changes.push({ kind: 'defaultsort', from: r.defaultsort.from ?? '', to: r.defaultsort.to ?? '' });
      const count = (k: CatOp['op']) => r.applied.filter((x) => x.op === k).length;
      const notes = r.skipped.map((s) => `Skipped: ${s.op} ${'name' in s ? s.name : `${s.from} → ${s.to}`}`);
      return done(lang, r.text, changes, {
        catsAdded: count('add'), catsRemoved: count('remove') + r.red.length, catsChanged: count('rename') + count('sortkey'), catsSorted: r.sorted, defaultsort: !!r.defaultsort,
      }, notes);
    }
    case 'reffill': {
      let picks: { raw: string; replacement: string }[];
      const notes: string[] = [];
      if (o.picks !== undefined) picks = readRefPicks(o.picks);
      else {
        const templates = await citeTemplatesFor(target);
        const refs = await proposeRefs(target, text, templates, { accessDate: str(o.accessDate, 40) || null, max: 50 });
        picks = refs.flatMap((r) => (r.replacement ? [{ raw: r.raw, replacement: r.replacement }] : []));
        for (const r of refs) if (r.error) notes.push(`${r.url}: ${r.error}`);
      }
      const r = applyRefs(text, picks);
      const changes = picks.filter((p) => p.raw !== p.replacement && text.includes(p.raw)).map((p) => ({ kind: 'ref', from: p.raw, to: p.replacement }));
      return done(lang, r.text, changes, { refs: r.applied }, notes);
    }
    case 'tagger': {
      const set: TagSet = o.set !== undefined ? normalizeTagSet(o.set) : (await findTagTemplates(await siteInfo('enwiki'), target)).set;
      if (!set.tags.length) fail('The tag set is empty.', 'emptyset');
      const aliases = await tagAliasesFor(target, set);
      const r = applyTags(target, text, set, aliases, { add: strings(o.add, 200), remove: strings(o.remove, 200), date: str(o.date, 100), group: o.group !== false });
      const changes = [...r.added.map((t) => ({ kind: 'tag', from: '', to: t })), ...r.removed.map((t) => ({ kind: 'tag', from: t, to: '' }))];
      const notes = r.skipped.length ? [`Skipped: ${r.skipped.join(', ')}`] : [];
      return done(lang, r.text, changes, { tagsAdded: r.added, tagsRemoved: r.removed }, notes, { present: r.present, grouped: r.grouped });
    }
    case 'disambig': {
      if (o.choices === undefined) {
        const found = await textDisambigLinks(target, text);
        const notes = found.links.length ? [`${found.links.length} links to ${found.dabs.length} disambiguation pages; send options.choices to fix them.`] : [];
        return done(lang, text, [], {}, notes, found);
      }
      const choices = readLinkChoices(o.choices);
      const r = applyLinkChoices(text, choices, target);
      const changes = choices.filter((c) => c.action !== 'keep').map((c) => ({ kind: 'link', from: c.raw, to: c.action === 'retarget' ? c.to! : '', label: c.action }));
      const notes = r.skipped ? [`${r.skipped} links had changed and were skipped.`] : [];
      return done(lang, r.text, changes, { dabs: r.retargeted + r.unlinked }, notes);
    }
    case 'batchedit': {
      const rules = readRules(o);
      const site = rules.some((r) => r.kind === 'dupcats' && r.enabled !== false) ? target : undefined;
      let r: ApplyResult;
      try {
        r = (ctx.runRules || applyRules)(text, rules, { site });
      } catch (e) {
        return fail((e as Error).message, 'slowrules');
      }
      const hit = r.hits.filter((h) => h.count > 0);
      const changes = hit.map((h) => ({ kind: 'rule', from: h.name, to: '', label: String(h.count) }));
      const notes = r.hits.flatMap((h) => (h.error ? [`${h.name}: ${h.error}`] : h.blocked ? [`${h.name}: skipped, it would change protected text.`] : []));
      return done(lang, r.text, changes, { rules: hit.map((h) => h.name) }, notes);
    }
    case 'translate': {
      if (!text.trim()) fail('Give some text to translate.', 'notext');
      if (text.length > MAX_TRANSLATE_TEXT) fail(`Give at most ${MAX_TRANSLATE_TEXT.toLocaleString('en')} characters to translate.`, 'toolong');
      const engine = readEngine(o.engine, 'mint');
      const from = str(o.from, 20) || ctx.source?.lang || fail('Give the source language (options.from) or the source wiki.', 'nosource');
      const to = str(o.to, 20) || lang;
      const out = await translateWikitext(text, { from, to, engine, keep: new Set(), categoryNs: nsName(target, NS.category) });
      const changed = out !== text;
      return done(lang, out, changed ? [{ kind: 'translate', from, to }] : [], { translated: changed ? 1 : 0 });
    }
    case 'fileusage': {
      const from = str(o.from, 255);
      const to = str(o.to, 255);
      if (!from || !to) fail('Give the old and new file names (options.from, options.to).', 'nofile');
      if (/[#<>[\]{}|\n]/.test(from + to)) fail('A file name has characters that cannot be in a file name.');
      const r = replaceFile(target, text, from, to);
      const changes = r.count ? [{ kind: 'file', from: baseName(target, from), to: baseName(target, to), label: String(r.count) }] : [];
      return done(lang, r.text, changes, { files: r.count });
    }
    case 'redirects': {
      const found = await textRedirectLinks(target, text, title);
      const choices: LinkChoice[] = o.choices !== undefined
        ? readLinkChoices(o.choices)
        : found.links.map((l) => ({ start: l.start, end: l.end, raw: l.raw, action: 'retarget', to: l.to }));
      const r = applyLinkChoices(text, choices, target);
      const changes = choices.filter((c) => c.action === 'retarget').map((c) => ({ kind: 'redirect', from: c.raw, to: c.to! }));
      const notes = r.skipped ? [`${r.skipped} links were skipped.`] : [];
      return done(lang, r.text, r.retargeted ? changes : [], { redirects: r.retargeted }, notes, { redirects: found.redirects });
    }
    case 'typos': {
      let rules: ReturnType<typeof readUserTypoRules>;
      try {
        rules = readUserTypoRules(o.rules);
      } catch (e) {
        return fail((e as Error).message, 'badrules');
      }
      let plan: Parameters<typeof applyTypoPlan>[1];
      try {
        plan = { spelling: readSpellingChoices(o.spelling), localize: readBnRules(o.localize), typos: o.typos !== undefined ? readTypoPicks(o.typos) : undefined };
      } catch (e) {
        return fail((e as Error).message);
      }
      const notes: string[] = [];
      if (!plan.typos) {
        const lists: TypoListSource[] = Array.isArray(o.lists)
          ? (o.lists as unknown[]).slice(0, 5).flatMap((x) => { const s = obj(x); return typeof s.wiki === 'string' && /^[a-z0-9_]{2,40}$/.test(s.wiki) ? [{ wiki: s.wiki, page: str(s.page, 255) || null }] : []; })
          : [];
        const found = await checkTypos(target, text, { lists, userRules: rules, localize: null, ignore: strings(o.ignore, 2000, 2000) }, siteInfo);
        for (const l of found.lists) if (l.error) notes.push(`${l.wiki}: ${l.error === 'nolist' ? 'no typo list' : l.error}`);
        plan.typos = found.hits.map((h) => ({ start: h.start, end: h.end, from: h.from, to: h.to }));
      }
      const r = applyTypoPlan(text, plan);
      const changes: TransformChange[] = [
        ...plan.typos.filter((p) => text.slice(p.start, p.end) === p.from).map((p) => ({ kind: 'typo', from: p.from, to: p.to })),
        ...(plan.spelling || []).map((c) => ({ kind: 'spelling', from: c.forms.filter((f) => f !== c.to).join(', '), to: c.to })),
        ...Object.entries(r.counts).map(([id, n]) => ({ kind: 'localize', from: id, to: '', label: String(n) })),
      ];
      if (r.text === text) return { text, changes: [], summary: withSuffix(typoSummary(lang, r)), notes };
      return { text: r.text, changes, summary: withSuffix(typoSummary(lang, r)), notes };
    }
    case 'infobox': {
      const mapping = normalizeInfoboxMapping(o.mapping);
      if (!Object.keys(mapping).length) fail('Give a mapping (options.mapping).', 'nomapping');
      const qid = typeof o.qid === 'string' && /^Q\d+$/.test(o.qid) ? o.qid : undefined;
      const r = await proposeInfobox(target, title, text, mapping, { qid });
      const changes = r.changes.map((c) => ({ kind: 'param', from: c.from, to: c.to, label: `${c.param} ← ${c.property}` }));
      const notes = r.status === 'ok' || r.status === 'nothing' ? r.skipped.filter((s) => s.reason !== 'filled').map((s) => `${s.param}: ${s.reason}`) : [r.status];
      const summary = lang === 'bn'
        ? `উইকিউপাত্ত থেকে তথ্যছকের ${changes.length.toLocaleString('bn')}টি খালি প্যারামিটার পূরণ`
        : `Filled ${changes.length} empty infobox ${changes.length === 1 ? 'parameter' : 'parameters'} from Wikidata`;
      return { text: changes.length ? r.text : text, changes, summary: withSuffix(r.qid ? `${summary} ([[d:${r.qid}|${r.qid}]])` : summary), notes, data: { qid: r.qid, template: r.template, skipped: r.skipped } };
    }
  }
  return fail('Unknown tool.', 'notool');
}

export function transformText(id: TransformId, input: TransformInput): Promise<TransformResult> {
  return runTransform(id, input, input.text, input.options);
}
