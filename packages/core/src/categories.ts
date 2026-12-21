import type { SiteInfo } from './sites';

export interface CatSyntax { pattern: string; prefix: string; firstLetter: boolean }
export interface CatLink { name: string; sortkey: string | null; prefix: string; start: number; end: number; raw: string }

export type CatOp =
  | { op: 'add'; name: string; sortkey?: string | null }
  | { op: 'remove'; name: string }
  | { op: 'rename'; from: string; to: string }
  | { op: 'sortkey'; name: string; sortkey: string | null };

export interface CatApplied { text: string; applied: CatOp[]; skipped: CatOp[] }

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function catSyntax(site: Pick<SiteInfo, 'namespaces' | 'lookup'>): CatSyntax {
  const ns = site.namespaces.get(14);
  const names = new Set<string>(['category']);
  if (ns) {
    names.add(ns.name.toLowerCase());
    if (ns.canonical) names.add(ns.canonical.toLowerCase());
  }
  for (const [k, id] of site.lookup) if (id === 14) names.add(k.toLowerCase());
  const alts = [...names].filter(Boolean).sort((a, b) => b.length - a.length).map((n) => esc(n).replace(/ /g, '[ _]+'));
  return { pattern: `(?:${alts.join('|')})`, prefix: ns?.name || 'Category', firstLetter: ns ? ns.firstLetter : true };
}

export function normCat(syn: CatSyntax, input: string): string {
  let s = input.replace(/_/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\[\[|\]\]$/g, '').trim().replace(/^:/, '');
  const m = s.match(new RegExp(`^${syn.pattern}\\s*:\\s*`, 'iu'));
  if (m) s = s.slice(m[0].length);
  s = s.split('|')[0].trim();
  if (syn.firstLetter && s) s = s[0].toUpperCase() + s.slice(1);
  return s;
}

export function catTitle(syn: CatSyntax, name: string): string {
  return `${syn.prefix}:${normCat(syn, name)}`;
}

function mask(text: string): string {
  return text.replace(/<!--[\s\S]*?(?:-->|$)|<nowiki\b[^>]*>[\s\S]*?<\/nowiki>|<pre\b[^>]*>[\s\S]*?<\/pre>|<syntaxhighlight\b[^>]*>[\s\S]*?<\/syntaxhighlight>/gi, (m) => ' '.repeat(m.length));
}

export function parseCategories(syn: CatSyntax, text: string): CatLink[] {
  const re = new RegExp(`\\[\\[[ \\t]*(${syn.pattern})[ \\t]*:[ \\t]*([^\\[\\]|{}<>\\n]+?)[ \\t]*(?:\\|([^\\[\\]\\n]*))?\\]\\]`, 'giu');
  const out: CatLink[] = [];
  const masked = mask(text);
  for (const m of masked.matchAll(re)) {
    const start = m.index!;
    const end = start + m[0].length;
    out.push({ name: normCat(syn, m[2]), sortkey: m[3] === undefined ? null : m[3], prefix: m[1], start, end, raw: text.slice(start, end) });
  }
  return out;
}

function cut(text: string, link: { start: number; end: number }): string {
  const lineStart = text.lastIndexOf('\n', link.start - 1) + 1;
  const nl = text.indexOf('\n', link.end);
  const lineEnd = nl === -1 ? text.length : nl;
  if (!text.slice(lineStart, link.start).trim() && !text.slice(link.end, lineEnd).trim()) {
    if (nl !== -1) return text.slice(0, lineStart) + text.slice(nl + 1);
    return text.slice(0, lineStart).replace(/\n$/, '');
  }
  return text.slice(0, link.start) + text.slice(link.end);
}

function build(link: Pick<CatLink, 'prefix' | 'name' | 'sortkey'>): string {
  return `[[${link.prefix}:${link.name}${link.sortkey === null ? '' : '|' + link.sortkey}]]`;
}

function insert(syn: CatSyntax, text: string, lines: string[]): string {
  if (!lines.length) return text;
  const links = parseCategories(syn, text);
  if (!links.length) return text.replace(/\s+$/, '') + (text.trim() ? '\n\n' : '') + lines.join('\n');
  const last = links[links.length - 1];
  const nl = text.indexOf('\n', last.end);
  if (nl === -1) return text + '\n' + lines.join('\n');
  return text.slice(0, nl) + '\n' + lines.join('\n') + text.slice(nl);
}

export function applyCatOps(syn: CatSyntax, text: string, ops: CatOp[]): CatApplied {
  let out = text;
  const applied: CatOp[] = [];
  const skipped: CatOp[] = [];
  const adds: string[] = [];
  const addNames: string[] = [];
  const has = (name: string) => addNames.includes(name) || parseCategories(syn, out).some((l) => l.name === name);
  for (const op of ops) {
    if (op.op === 'add') {
      const name = normCat(syn, op.name);
      if (!name || has(name)) { skipped.push(op); continue; }
      adds.push(build({ prefix: syn.prefix, name, sortkey: op.sortkey ?? null }));
      addNames.push(name);
      applied.push(op);
    } else if (op.op === 'remove') {
      const name = normCat(syn, op.name);
      const hits = parseCategories(syn, out).filter((l) => l.name === name);
      if (!hits.length) { skipped.push(op); continue; }
      for (const l of hits.reverse()) out = cut(out, l);
      applied.push(op);
    } else if (op.op === 'rename') {
      const from = normCat(syn, op.from);
      const to = normCat(syn, op.to);
      const hits = parseCategories(syn, out).filter((l) => l.name === from);
      if (!hits.length || !to || from === to) { skipped.push(op); continue; }
      const exists = has(to);
      for (const [i, l] of [...hits.entries()].reverse()) {
        if (exists || i > 0) out = cut(out, l);
        else out = out.slice(0, l.start) + build({ prefix: l.prefix, name: to, sortkey: l.sortkey }) + out.slice(l.end);
      }
      applied.push(op);
    } else {
      const name = normCat(syn, op.name);
      const hits = parseCategories(syn, out).filter((l) => l.name === name);
      const key = op.sortkey === null || op.sortkey === '' ? null : op.sortkey;
      if (!hits.length || hits.every((l) => l.sortkey === key)) { skipped.push(op); continue; }
      for (const l of [...hits].reverse()) out = out.slice(0, l.start) + build({ prefix: l.prefix, name: l.name, sortkey: key }) + out.slice(l.end);
      applied.push(op);
    }
  }
  return { text: insert(syn, out, adds), applied, skipped };
}

export interface MagicWord { aliases: string[]; caseSensitive: boolean }
export interface DefaultSort { key: string; word: string; start: number; end: number }
export interface SortCatOptions { eponym?: string | null; lang?: string; keepInPlace?: boolean; magic?: MagicWord | null; below?: string[] }

export const DEFAULTSORT_FALLBACK: MagicWord = { aliases: ['DEFAULTSORT:', 'DEFAULTSORTKEY:', 'DEFAULTCATEGORYSORT:'], caseSensitive: true };

function outsideTemplates(text: string): (i: number) => boolean {
  const masked = mask(text);
  const depth = new Int32Array(masked.length + 1);
  let d = 0;
  for (let i = 0; i < masked.length; i++) {
    depth[i] = d;
    if (masked[i] === '{' && masked[i + 1] === '{') { d++; depth[i + 1] = d; i++; continue; }
    if (masked[i] === '}' && masked[i + 1] === '}' && d > 0) { d--; depth[i + 1] = d; i++; continue; }
  }
  depth[masked.length] = d;
  const hidden: [number, number][] = [];
  for (const m of masked.matchAll(/<(includeonly|onlyinclude|noinclude)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi)) hidden.push([m.index!, m.index! + m[0].length]);
  return (i: number) => depth[i] === 0 && !hidden.some(([a, b]) => i >= a && i < b);
}

export function topCategories(syn: CatSyntax, text: string): CatLink[] {
  const ok = outsideTemplates(text);
  return parseCategories(syn, text).filter((l) => ok(l.start));
}

function collator(lang?: string): Intl.Collator {
  try {
    return new Intl.Collator(lang || undefined, { sensitivity: 'base', numeric: true });
  } catch {
    return new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
  }
}

function stripTail(s: string): string {
  let out = s.replace(/<!--[\s\S]*?-->/g, '');
  for (let prev = ''; prev !== out;) { prev = out; out = out.replace(/\{\{[^{}]*\}\}/g, ''); }
  return out.replace(/\[\[[^\]:|]+:[^\]]*\]\]/g, '').trim();
}

function stubTemplates(text: string, below: string[]): number[] {
  const ok = outsideTemplates(text);
  const masked = mask(text);
  const extra = new Set(below.map((n) => n.replace(/_/g, ' ').trim().toLowerCase()).filter(Boolean));
  const out: number[] = [];
  for (const m of masked.matchAll(/\{\{\s*([^{}|\n]+?)\s*(?=\||\}\})/g)) {
    if (!ok(m.index!)) continue;
    const name = m[1].replace(/_/g, ' ').replace(/^[^:]*:/, (p) => (/^\s*template\s*:/i.test(p) ? '' : p)).trim().toLowerCase();
    if (/-stub$/.test(name) || extra.has(name)) out.push(m.index!);
  }
  return out;
}

export function sortCategories(syn: CatSyntax, text: string, opts: SortCatOptions = {}): { text: string; changed: boolean } {
  const links = topCategories(syn, text);
  if (!links.length) return { text, changed: false };
  const eponym = opts.eponym ? normCat(syn, opts.eponym) : '';
  const coll = collator(opts.lang);
  const order = (a: CatLink, b: CatLink) => (a.name === eponym ? 0 : 1) - (b.name === eponym ? 0 : 1) || coll.compare(a.name, b.name) || a.start - b.start;
  if (opts.keepInPlace) {
    const sorted = [...links].sort(order);
    let out = text;
    for (let i = links.length - 1; i >= 0; i--) out = out.slice(0, links[i].start) + sorted[i].raw + out.slice(links[i].end);
    return { text: out, changed: out !== text };
  }
  const unique = new Map<string, CatLink>();
  for (const l of links) {
    const had = unique.get(l.name);
    if (!had || (had.sortkey === null && l.sortkey !== null)) unique.set(l.name, l);
  }
  const block = [...unique.values()].sort(order).map((l) => l.raw).join('\n');
  const ok = outsideTemplates(text);
  const ds = opts.magic ? parseDefaultSort(opts.magic, text).filter((d) => ok(d.start)).pop() : undefined;
  const mark = '\u0000';
  const anchor = ds ? ds.end : links[links.length - 1].end;
  let out = text.slice(0, anchor) + mark + text.slice(anchor);
  const from = links[0].start;
  for (const l of topCategories(syn, out).reverse()) out = cut(out, l);
  let at = out.indexOf(mark);
  const stub = stubTemplates(out, opts.below || []).find((s) => s < at && !stripTail(out.slice(s, at).replace(mark, '')));
  if (stub !== undefined) {
    out = out.replace(/\n[ \t]*\u0000[ \t]*(?=\n|$)/, '').replace(mark, '');
    const lineStart = out.lastIndexOf('\n', stub - 1) + 1;
    out = out.slice(0, lineStart) + mark + '\n' + out.slice(lineStart);
    at = lineStart;
  }
  const before = out.slice(0, at);
  const after = out.slice(at + 1);
  const lead = before.slice(before.lastIndexOf('\n') + 1).trim() ? '\n' : '';
  const nl = after.indexOf('\n');
  const tail = after.slice(0, nl === -1 ? after.length : nl).trim() ? '\n' : '';
  const rest = tail ? after : after.replace(/^[ \t]*\n(?:[ \t]*\n)+/, '\n');
  out = before + lead + block + tail + rest;
  const start = Math.min(from, at);
  out = out.slice(0, start) + out.slice(start).replace(/\n{3,}/g, '\n\n');
  return { text: out, changed: out !== text };
}

export function magicNames(m: MagicWord): string[] {
  return [...new Set(m.aliases.map((a) => a.replace(/:$/, '')).filter(Boolean))];
}

function magicRegex(m: MagicWord): RegExp {
  const alts = magicNames(m).sort((a, b) => b.length - a.length).map(esc).join('|');
  return new RegExp(`\\{\\{\\s*(${alts})\\s*:\\s*([^{}|]*?)\\s*(?:\\|[^{}]*)?\\}\\}`, m.caseSensitive ? 'gu' : 'giu');
}

export function parseDefaultSort(m: MagicWord, text: string): DefaultSort[] {
  if (!magicNames(m).length) return [];
  const masked = mask(text);
  return [...masked.matchAll(magicRegex(m))].map((x) => {
    const wordAt = x.index! + x[0].indexOf(x[1]);
    let keyAt = masked.indexOf(':', wordAt + x[1].length) + 1;
    while (/\s/.test(masked[keyAt] || '')) keyAt++;
    return { word: text.slice(wordAt, wordAt + x[1].length), key: text.slice(keyAt, keyAt + x[2].length), start: x.index!, end: x.index! + x[0].length };
  });
}

export function setDefaultSort(syn: CatSyntax, m: MagicWord, text: string, key: string | null): { text: string; changed: boolean } {
  const found = parseDefaultSort(m, text);
  const want = key === null ? '' : key.replace(/[{}|\n]/g, '').trim();
  let out = text;
  if (!want) {
    for (const d of [...found].reverse()) out = cut(out, d);
    return { text: out, changed: out !== text };
  }
  if (found.length) {
    for (const d of found.slice(1).reverse()) out = cut(out, d);
    const first = found[0];
    out = out.slice(0, first.start) + `{{${first.word}:${want}}}` + out.slice(first.end);
    return { text: out, changed: out !== text };
  }
  const line = `{{${magicNames(m)[0] || 'DEFAULTSORT'}:${want}}}`;
  const cats = topCategories(syn, out);
  if (!cats.length) return { text: out.replace(/\s+$/, '') + (out.trim() ? '\n\n' : '') + line, changed: true };
  const lineStart = out.lastIndexOf('\n', cats[0].start - 1) + 1;
  return { text: out.slice(0, lineStart) + line + '\n' + out.slice(lineStart), changed: true };
}

export function removeTopCategories(syn: CatSyntax, text: string, names: string[]): string {
  const drop = new Set(names.map((n) => normCat(syn, n)));
  let out = text;
  for (const l of topCategories(syn, text).filter((x) => drop.has(x.name)).reverse()) out = cut(out, l);
  return out;
}
