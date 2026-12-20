import vm from 'node:vm';
import { catSyntax, normCat } from './categories';
import { WikiError } from './http';
import { readPage } from './pages';
import type { SiteInfo } from './sites';

export type RuleKind = 'plain' | 'regex' | 'dupcats';

export interface Rule {
  name?: string;
  kind: RuleKind;
  find?: string;
  replace?: string;
  flags?: string;
  enabled?: boolean;
  mainOnly?: boolean;
}

export interface RulePack { id: string; name: string; rules: Rule[] }

export interface ApplyOptions { site?: Pick<SiteInfo, 'namespaces' | 'lookup'> }

export interface RuleHit { index: number; name: string; count: number; blocked?: boolean; error?: string }

export interface ApplyResult { text: string; changed: boolean; hits: RuleHit[] }

export type ProtectKind = 'comments' | 'nowiki' | 'code' | 'templates' | 'refs' | 'tags' | 'links' | 'urls';

export interface Range { start: number; end: number }

export const MAIN_TEXT_KINDS: ProtectKind[] = ['comments', 'nowiki', 'code', 'templates', 'tags', 'links', 'urls'];

const CODE_TAGS = ['pre', 'math', 'syntaxhighlight', 'source', 'code', 'score', 'chem', 'ce', 'timeline', 'graph', 'mapframe', 'maplink', 'templatedata', 'hiero', 'inputbox', 'categorytree', 'gallery', 'poem'];

function tagRanges(text: string, tags: string[], out: Range[]): void {
  const re = new RegExp(`<(${tags.join('|')})(\\s[^>]*)?(?:/>|>([\\s\\S]*?)</\\1\\s*>)`, 'gi');
  for (const m of text.matchAll(re)) out.push({ start: m.index!, end: m.index! + m[0].length });
}

function templateRanges(text: string, out: Range[]): void {
  let depth = 0;
  let start = -1;
  for (let i = 0; i < text.length - 1; i++) {
    if (text[i] === '{' && text[i + 1] === '{') {
      if (depth === 0) start = i;
      depth++;
      i++;
    } else if (text[i] === '}' && text[i + 1] === '}' && depth > 0) {
      depth--;
      i++;
      if (depth === 0) out.push({ start, end: i + 1 });
    }
  }
  if (depth > 0 && start >= 0) out.push({ start, end: text.length });
}

function merged(list: Range[]): Range[] {
  const sorted = list.filter((r) => r.end > r.start).sort((a, b) => a.start - b.start || b.end - a.end);
  const out: Range[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else out.push({ ...r });
  }
  return out;
}

export function protectedRanges(text: string, kinds: ProtectKind[]): Range[] {
  const want = new Set(kinds);
  const out: Range[] = [];
  if (want.has('comments')) for (const m of text.matchAll(/<!--[\s\S]*?(?:-->|$)/g)) out.push({ start: m.index!, end: m.index! + m[0].length });
  if (want.has('nowiki')) tagRanges(text, ['nowiki'], out);
  if (want.has('code')) tagRanges(text, CODE_TAGS, out);
  if (want.has('refs')) tagRanges(text, ['ref'], out);
  if (want.has('templates')) templateRanges(text, out);
  if (want.has('tags')) for (const m of text.matchAll(/<\/?[a-zA-Z][^<>]*>/g)) out.push({ start: m.index!, end: m.index! + m[0].length });
  if (want.has('links')) {
    for (const m of text.matchAll(/\[\[([^\[\]|\n]*)(\||\]\])/g)) out.push({ start: m.index!, end: m.index! + 2 + m[1].length + (m[2] === ']]' ? 0 : 1) });
    for (const m of text.matchAll(/\[\[[^\[\]|\n]*\]\]/g)) out.push({ start: m.index!, end: m.index! + m[0].length });
  }
  if (want.has('urls')) for (const m of text.matchAll(/(?:https?:)?\/\/[^\s\[\]<>"|{}]+/gi)) out.push({ start: m.index!, end: m.index! + m[0].length });
  return merged(out);
}

const OPEN = '\uE000';
const CLOSE = '\uE001';
const digit = (d: string) => String.fromCharCode(0xe010 + Number(d));
const token = (n: number) => OPEN + String(n).split('').map(digit).join('') + CLOSE;
const TOKEN_RE = /\uE000([\uE010-\uE019]+)\uE001/g;
const tokenIndex = (s: string) => Number(s.split('').map((c) => c.charCodeAt(0) - 0xe010).join(''));

export interface Masked { text: string; parts: string[] }

export function mask(text: string, ranges: Range[]): Masked {
  const parts: string[] = [];
  let out = '';
  let at = 0;
  for (const r of ranges) {
    out += text.slice(at, r.start) + token(parts.length);
    parts.push(text.slice(r.start, r.end));
    at = r.end;
  }
  return { text: out + text.slice(at), parts };
}

export function unmask(text: string, parts: string[]): string | null {
  const seen = new Set<number>();
  let ok = true;
  const out = text.replace(TOKEN_RE, (_m, d: string) => {
    const i = tokenIndex(d);
    if (seen.has(i) || i >= parts.length) ok = false;
    seen.add(i);
    return parts[i] ?? '';
  });
  if (!ok || seen.size !== parts.length || /[\uE000\uE001]/.test(out)) return null;
  return out;
}

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function compileRule(rule: Rule): RegExp {
  const find = rule.find ?? '';
  if (!find) throw new Error('The rule has nothing to find.');
  if (rule.kind === 'plain') return new RegExp(escRe(find), 'g' + (/i/.test(rule.flags || '') ? 'i' : ''));
  const flags = [...new Set(('g' + (rule.flags || '')).replace(/[^gimsu]/g, '').split(''))].join('');
  return new RegExp(find, flags.includes('u') ? flags : flags + 'u');
}

const unescapeReplace = (s: string) => s.replace(/\\(n|t|\\)/g, (_m, c: string) => (c === 'n' ? '\n' : c === 't' ? '\t' : '\\'));

function replaceAll(text: string, rule: Rule): { text: string; count: number } {
  const re = compileRule(rule);
  let count = 0;
  if (rule.kind === 'plain') {
    const rep = rule.replace ?? '';
    return { text: text.replace(re, () => { count++; return rep; }), count };
  }
  const rep = unescapeReplace(rule.replace ?? '');
  const out = text.replace(re, (...args: unknown[]) => {
    count++;
    const groups = typeof args[args.length - 1] === 'object' ? (args[args.length - 1] as Record<string, string> | undefined) : undefined;
    const hasGroups = groups !== undefined;
    const caps = args.slice(1, hasGroups ? -3 : -2) as (string | undefined)[];
    const match = args[0] as string;
    const offset = args[hasGroups ? args.length - 3 : args.length - 2] as number;
    const whole = args[hasGroups ? args.length - 2 : args.length - 1] as string;
    return rep.replace(/\$(\$|&|`|'|\d{1,2}|<([^>]*)>)/g, (m, c: string, name?: string) => {
      if (c === '$') return '$';
      if (c === '&') return match;
      if (c === '`') return whole.slice(0, offset);
      if (c === "'") return whole.slice(offset + match.length);
      if (name !== undefined) return groups?.[name] ?? '';
      const n = Number(c);
      if (n >= 1 && n <= caps.length) return caps[n - 1] ?? '';
      if (c.length === 2 && Number(c[0]) >= 1 && Number(c[0]) <= caps.length) return (caps[Number(c[0]) - 1] ?? '') + c[1];
      return m;
    });
  });
  return { text: out, count };
}

export function removeDuplicateCategories(text: string, site: Pick<SiteInfo, 'namespaces' | 'lookup'>): { text: string; count: number } {
  const syn = catSyntax(site);
  const skip = protectedRanges(text, ['comments', 'nowiki', 'code']);
  const inSkip = (i: number) => skip.some((r) => i >= r.start && i < r.end);
  const re = new RegExp(`\\[\\[\\s*${syn.pattern}\\s*:([^\\[\\]|\\n]+)(?:\\|([^\\[\\]\\n]*))?\\]\\]`, 'giu');
  const seen = new Set<string>();
  const drop: Range[] = [];
  for (const m of text.matchAll(re)) {
    if (inSkip(m.index!)) continue;
    const name = normCat(syn, m[1]);
    if (!name) continue;
    if (!seen.has(name)) { seen.add(name); continue; }
    let start = m.index!;
    let end = start + m[0].length;
    const lineStart = text.lastIndexOf('\n', start - 1) + 1;
    const nl = text.indexOf('\n', end);
    const lineEnd = nl < 0 ? text.length : nl;
    if (!text.slice(lineStart, start).trim() && !text.slice(end, lineEnd).trim()) {
      start = lineStart;
      end = nl < 0 ? lineEnd : nl + 1;
      if (nl < 0 && start > 0) start--;
    }
    drop.push({ start, end });
  }
  let out = text;
  for (const r of drop.reverse()) out = out.slice(0, r.start) + out.slice(r.end);
  return { text: out, count: drop.length };
}

export function ruleName(rule: Rule, index: number): string {
  if (rule.name?.trim()) return rule.name.trim();
  if (rule.kind === 'dupcats') return 'duplicate categories';
  return `${rule.find ?? ''} → ${rule.replace ?? ''}`.slice(0, 80) || `rule ${index + 1}`;
}

export function applyRules(text: string, rules: Rule[], opts: ApplyOptions = {}): ApplyResult {
  let cur = text;
  const hits: RuleHit[] = [];
  rules.forEach((rule, index) => {
    if (rule.enabled === false) return;
    const name = ruleName(rule, index);
    try {
      if (rule.kind === 'dupcats') {
        if (!opts.site) throw new Error('Site information is needed for this rule.');
        const r = removeDuplicateCategories(cur, opts.site);
        if (r.count) hits.push({ index, name, count: r.count });
        cur = r.text;
        return;
      }
      if (!rule.mainOnly) {
        const r = replaceAll(cur, rule);
        if (r.count && r.text !== cur) hits.push({ index, name, count: r.count });
        cur = r.text;
        return;
      }
      if (/[\uE000\uE001]/.test(cur)) { hits.push({ index, name, count: 0, blocked: true }); return; }
      const m = mask(cur, protectedRanges(cur, MAIN_TEXT_KINDS));
      const r = replaceAll(m.text, rule);
      if (!r.count || r.text === m.text) return;
      const back = unmask(r.text, m.parts);
      if (back === null) { hits.push({ index, name, count: 0, blocked: true }); return; }
      hits.push({ index, name, count: r.count });
      cur = back;
    } catch (e) {
      hits.push({ index, name, count: 0, error: e instanceof Error ? e.message : String(e) });
    }
  });
  return { text: cur, changed: cur !== text, hits };
}

export function applyRulesLimited(text: string, rules: Rule[], opts: ApplyOptions = {}, timeoutMs = 3000): ApplyResult {
  const box = { run: () => applyRules(text, rules, opts), out: null as ApplyResult | null };
  try {
    vm.runInNewContext('box.out = box.run()', { box }, { timeout: timeoutMs });
  } catch (e) {
    if ((e as { code?: string })?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' || /timed out/i.test(String((e as Error)?.message))) throw new Error('The rules took too long on this page (a regular expression may be too slow).');
    throw e;
  }
  return box.out!;
}

export function validateRules(input: unknown, max = 100): Rule[] {
  const list = Array.isArray(input) ? input : input && typeof input === 'object' && Array.isArray((input as { rules?: unknown }).rules) ? (input as { rules: unknown[] }).rules : null;
  if (!list) throw new Error('Give a list of rules.');
  if (list.length > max) throw new Error(`Give at most ${max} rules.`);
  return list.map((raw, i): Rule => {
    const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const kind: RuleKind = o.kind === 'regex' || o.kind === 'dupcats' ? o.kind : 'plain';
    const str = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : '');
    const rule: Rule = {
      name: str(o.name, 120) || undefined,
      kind,
      find: str(o.find, 1000),
      replace: str(o.replace, 2000),
      flags: str(o.flags, 8).replace(/[^gimsu]/g, ''),
      enabled: o.enabled !== false,
      mainOnly: o.mainOnly === true,
    };
    if (kind !== 'dupcats' && !rule.find) throw new Error(`Rule ${i + 1} has nothing to find.`);
    if (kind === 'regex') {
      try { compileRule(rule); } catch { throw new Error(`Rule ${i + 1} is not a valid regular expression.`); }
    }
    return rule;
  });
}

export const RULE_PACKS: RulePack[] = [
  {
    id: 'typography',
    name: 'Typography',
    rules: [
      { name: 'curly double quotes', kind: 'regex', find: '[“”„‟]', replace: '"', mainOnly: true },
      { name: 'curly single quotes', kind: 'regex', find: '[‘’‚‛]', replace: "'", mainOnly: true },
      { name: 'double spaces', kind: 'regex', find: '(?<=\\S) {2,}(?=\\S)', replace: ' ', mainOnly: true },
      { name: 'space before comma', kind: 'regex', find: '(?<=[^\\s\\d]) +(?=,(?:\\s|$))', replace: '', mainOnly: true },
    ],
  },
  {
    id: 'dashes',
    name: 'Dashes',
    rules: [
      { name: 'en dash in number ranges', kind: 'regex', find: '(?<![\\w/.:\\-–])(\\d{1,4}) ?- ?(\\d{1,4})(?![\\w/.:\\-–])', replace: '$1–$2', mainOnly: true },
      { name: 'double hyphen to em dash', kind: 'regex', find: '(?<=\\S) ?--(?!-) ?(?=\\S)', replace: '—', mainOnly: true },
    ],
  },
  {
    id: 'whitespace',
    name: 'Whitespace',
    rules: [
      { name: 'trailing spaces', kind: 'regex', find: '[ \\t]+$', replace: '', flags: 'm' },
      { name: 'extra blank lines', kind: 'regex', find: '\\n{3,}', replace: '\\n\\n' },
      { name: 'trailing blank lines', kind: 'regex', find: '\\s+$', replace: '' },
    ],
  },
  {
    id: 'categories',
    name: 'Categories',
    rules: [{ name: 'duplicate categories', kind: 'dupcats' }],
  },
];

export interface BatchPage { title: string; revid: number; timestamp: string; oldText: string; text: string; changed: boolean; hits: RuleHit[] }

export async function batchEditPage(site: SiteInfo, title: string, rules: Rule[]): Promise<BatchPage | null> {
  const page = await readPage(site, title);
  if (!page) return null;
  const r = applyRulesLimited(page.text, rules, { site });
  return { title: page.title, revid: page.revid, timestamp: page.timestamp, oldText: page.text, text: r.text, changed: r.changed, hits: r.hits };
}

export async function readRulesPage(site: SiteInfo, title: string): Promise<{ title: string; name: string | null; rules: Rule[] }> {
  const page = await readPage(site, title, true);
  if (!page) throw new WikiError('missingtitle', 'The rules page does not exist.');
  let data: unknown;
  try {
    data = JSON.parse(page.text);
  } catch {
    throw new WikiError('badjson', 'The rules page is not valid JSON.');
  }
  const name = data && typeof data === 'object' && typeof (data as { name?: unknown }).name === 'string' ? (data as { name: string }).name.slice(0, 120) : null;
  return { title: page.title, name, rules: validateRules(data) };
}
