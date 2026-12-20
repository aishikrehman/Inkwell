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

function cut(text: string, link: CatLink): string {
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
