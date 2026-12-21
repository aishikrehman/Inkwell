
export interface TypoRule { word: string; find: string; replace: string }
export interface CompiledTypo { i: number; word: string; re: RegExp; replace: string; ascii: boolean }
export interface TypoMatch { start: number; end: number; from: string; to: string; word: string; rule: number }

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (s: string) => s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, e: string) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return ENT[e.toLowerCase()] ?? _;
});
export function parseTypoList(wikitext: string): TypoRule[] {
  const text = wikitext.replace(/<!--[\s\S]*?-->/g, '');
  const out: TypoRule[] = [];
  for (const m of text.matchAll(/<Typo\b([^>]*?)\/?>/g)) {
    const attrs: Record<string, string> = {};
    for (const a of m[1].matchAll(/(\w+)\s*=\s*"([^"]*)"/g)) attrs[a[1].toLowerCase()] = unescapeXml(a[2]);
    if (attrs.disabled !== undefined) continue;
    if (attrs.find && attrs.replace !== undefined) out.push({ word: attrs.word || attrs.find, find: attrs.find, replace: attrs.replace });
  }
  return out;
}

const W = '\\p{L}\\p{M}\\p{Nd}\\p{Pc}';
const B = `(?:(?<![${W}])(?=[${W}])|(?<=[${W}])(?![${W}]))`;
const NB = `(?:(?<=[${W}])(?=[${W}])|(?<![${W}])(?![${W}]))`;
const SYNTAX = new Set('^$\\.*+?()[]{}|/'.split(''));

const NAW = '[^\\x00-\\x7F\\p{P}\\p{Z}\\p{S}\\p{C}]';
const isWordCh = (ch: string) => /[\p{L}\p{M}\p{Nd}\p{Pc}]/u.test(ch);
const QUANT = new Set(['*', '+', '?', '{']);
export const isAsciiPattern = (src: string) => !/[^\x00-\x7F]/.test(src);
export function dotNetToJsAscii(src: string): string {
  let out = '';
  let inClass = false;
  const groups: { at: number; look: boolean }[] = [];
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '\\') {
      const n = src[i + 1] ?? '';
      i++;
      out += inClass ? c + n : n === 'A' ? '^' : n === 'z' || n === 'Z' ? '$' : c + n;
      continue;
    }
    if (inClass) { if (c === ']') inClass = false; out += c; continue; }
    if (c === '[') { inClass = true; out += c; if (src[i + 1] === '^') { out += '^'; i++; } if (src[i + 1] === ']') { out += '\\]'; i++; } continue; }
    if (c === '(') {
      const rest = src.slice(i + 1);
      groups.push({ at: out.length, look: /^\?<?[=!]/.test(rest) });
      if (rest.startsWith('?>')) { out += '(?:'; i += 2; continue; }
      if (/^\?[imsx-]+\)/.test(rest)) throw new Error('inline flags');
      if (rest.startsWith("?'")) throw new Error("(?'name')");
      if (rest.startsWith('?#')) { groups.pop(); i = src.indexOf(')', i); continue; }
      out += c;
      continue;
    }
    if (c === ')') {
      const g = groups.pop();
      if (g?.look && (src[i + 1] === '?' || src[i + 1] === '*')) { out = out.slice(0, g.at); i++; if (src[i + 1] === '?') i++; continue; }
      out += c;
      continue;
    }
    if (c === '+' && /[*+?}]/.test(src[i - 1] ?? '') && src[i - 2] !== '\\') continue;
    out += c;
  }
  return out;
}

export function dotNetToJs(src: string): string {
  let out = '';
  let inClass = false;
  const ascii = isAsciiPattern(src);
  let prev: 'word' | 'non' | null = null;
  const groups: { at: number; look: boolean }[] = [];
  const boundary = (i: number): [string, number, typeof prev] => {
    if (prev === 'word') return [`(?![${W}])`, 0, null];
    if (prev === 'non') return [`(?=[${W}])`, 0, null];
    let tok = '';
    let ch = '';
    let len = 0;
    const n = src[i + 1];
    if (n === '\\' && src[i + 2] && /[^0-9a-zA-Z]/.test(src[i + 2])) { tok = `\\${src[i + 2]}`; ch = src[i + 2]; len = 2; }
    else if (n === '\\' && src[i + 2] === 's') { tok = '\\s'; ch = ' '; len = 2; }
    else if (n && !SYNTAX.has(n) && n !== '\\' && n !== ']') { tok = n; ch = n; len = 1; }
    if (tok && !QUANT.has(src[i + 1 + len] ?? '')) {
      const w = isWordCh(ch);
      return [w ? `${tok}(?<![${W}]${tok})` : `${tok}(?<=[${W}]${tok})`, len, w ? 'word' : 'non'];
    }
    return [ascii ? `\\b(?<!${NAW})(?!${NAW})` : B, 0, null];
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '\\') {
      const n = src[i + 1];
      if (n === undefined) throw new Error('trailing \\');
      if (n === 'b' && !inClass) {
        const [s, skip, kind] = boundary(i + 1);
        out += s;
        i += 1 + skip;
        prev = kind;
        continue;
      }
      i++;
      prev = inClass ? prev : (/[^0-9a-zA-Z]/.test(n) ? (isWordCh(n) ? 'word' : 'non') : n === 's' ? 'non' : n === 'w' ? 'word' : null);
      if (!inClass && QUANT.has(src[i + 1] ?? '')) prev = null;
      if (n === 'b') out += '\\x08';
      else if (n === 'B') out += inClass ? 'B' : NB;
      else if (n === 'w') out += inClass ? W : `[${W}]`;
      else if (n === 'W') { if (inClass) throw new Error('\\W in class'); out += `[^${W}]`; }
      else if (n === 'd') out += inClass ? '\\p{Nd}' : '\\p{Nd}';
      else if (n === 'D') { if (inClass) throw new Error('\\D in class'); out += '\\P{Nd}'; }
      else if (n === 'A') out += '(?<![\\s\\S])';
      else if (n === 'z' || n === 'Z') out += '(?![\\s\\S])';
      else if (/[0-9a-zA-Z]/.test(n)) {
        if (n === 'k' && src[i + 1] === '<') { out += '\\k'; }
        else out += `\\${n}`;
      } else if (SYNTAX.has(n) || (inClass && n === '-')) out += `\\${n}`;
      else out += n;
      continue;
    }
    if (inClass) {
      if (c === ']') inClass = false;
      out += c;
      continue;
    }
    prev = null;
    if (c === '[') {
      inClass = true;
      out += c;
      if (src[i + 1] === '^') { out += '^'; i++; }
      if (src[i + 1] === ']') { out += '\\]'; i++; }
      continue;
    }
    if (c === '(') {
      const rest = src.slice(i + 1);
      const look = /^\?<?[=!]/.test(rest);
      groups.push({ at: out.length, look });
      if (rest.startsWith('?')) {
        const r2 = rest.slice(1);
        if (r2.startsWith('>')) { out += '(?:'; i += 2; continue; }
        if (/^[imsx-]+\)/.test(r2)) throw new Error('inline flags');
        if (r2.startsWith("'")) throw new Error("(?'name')");
        if (r2.startsWith('#')) { groups.pop(); i = src.indexOf(')', i); continue; }
      }
      out += c;
      continue;
    }
    if (c === ')') {
      const g = groups.pop();
      if (g?.look && (src[i + 1] === '?' || src[i + 1] === '*')) {
        out = out.slice(0, g.at);
        i++;
        if (src[i + 1] === '?') i++;
        continue;
      }
      out += c;
      continue;
    }
    if (c === '+' && /[*+?}]/.test(src[i - 1] ?? '') && src[i - 2] !== '\\') continue;
    if (!SYNTAX.has(c) && !QUANT.has(src[i + 1] ?? '')) prev = isWordCh(c) ? 'word' : 'non';
    out += c;
  }
  return out;
}

export function compileTypos(rules: TypoRule[]): { compiled: CompiledTypo[]; skipped: { rule: TypoRule; error: string }[] } {
  const compiled: CompiledTypo[] = [];
  const skipped: { rule: TypoRule; error: string }[] = [];
  rules.forEach((r, i) => {
    try {
      const ascii = isAsciiPattern(r.find);
      const re = ascii ? new RegExp(dotNetToJsAscii(r.find), 'g') : new RegExp(dotNetToJs(r.find), 'gu');
      compiled.push({ i, word: r.word, re, ascii, replace: r.replace.replace(/\$\{(\w+)\}/g, (_, g: string) => (/^\d+$/.test(g) ? `$${g}` : `$<${g}>`)) });
    } catch (err) {
      skipped.push({ rule: r, error: err instanceof Error ? err.message : String(err) });
    }
  });
  return { compiled, skipped };
}
export function expandReplacement(tpl: string, m: RegExpExecArray): string {
  return tpl.replace(/\$(\$|&|`|'|<(\w+)>|(\d{1,2}))/g, (all, tok: string, name?: string, num?: string) => {
    if (tok === '$') return '$';
    if (tok === '&') return m[0];
    if (tok === '`' || tok === "'") return '';
    if (name) return m.groups?.[name] ?? '';
    if (num) {
      let n = Number(num);
      if (n >= m.length && num.length === 2) { n = Number(num[0]); return (m[n] ?? '') + num[1]; }
      return n < m.length ? (m[n] ?? '') : all;
    }
    return all;
  });
}

const PROTECT: RegExp[] = [
  /<!--[\s\S]*?(?:-->|$)/g,
  /<(nowiki|pre|math|chem|ce|code|syntaxhighlight|source|score|graph|timeline|templatedata|mapframe|gallery|poem|blockquote|imagemap|hiero|tt|kbd|samp|var)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
  /<[a-z][^<>]*\/?>|<\/[a-z]+\s*>/gi,
  /\{\{[^{}]*(?:\{\{[^{}]*(?:\{\{[^{}]*\}\}[^{}]*)*\}\}[^{}]*)*\}\}/g,
  /\[\[(?:[^\]|:]*:)[^\]]*\]\]/g,
  /\[\[[^\]|]*\|/g,
  /\[\[[^\]|]*\]\]/g,
  /\b(?:https?:)?\/\/[^\s\]|<>{}]+/gi,
  /^\{\|.*$|^\|-.*$/gm,
];
export function maskProtected(text: string): string {
  let t = text;
  for (const re of PROTECT) t = t.replace(re, (s) => s.replace(/[^\n]/g, ''));
  return t;
}

const nonAsciiWord = (ch: string | undefined) => !!ch && ch > '\x7F' && isWordCh(ch);
export function findTypos(text: string, rules: CompiledTypo[], opts: { ignore?: Set<string>; limitMs?: number; masked?: string } = {}): TypoMatch[] {
  const masked = opts.masked ?? maskProtected(text);
  const started = Date.now();
  const hits: TypoMatch[] = [];
  for (const r of rules) {
    r.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    let guard = 0;
    while ((m = r.re.exec(masked))) {
      if (m[0] === '') { r.re.lastIndex++; continue; }
      if (++guard > 500) break;
      if (m[0].includes('')) continue;
      if (r.ascii) {
        const s = m.index;
        const e = s + m[0].length;
        if ((/\w/.test(masked[s]) && nonAsciiWord(masked[s - 1])) || (/\w/.test(masked[e - 1]) && nonAsciiWord(masked[e]))) continue;
      }
      const to = expandReplacement(r.replace, m);
      if (to === m[0]) continue;
      const from = text.slice(m.index, m.index + m[0].length);
      if (opts.ignore?.has(`${from}\u0000${to}`)) continue;
      hits.push({ start: m.index, end: m.index + m[0].length, from, to, word: r.word, rule: r.i });
    }
    if (opts.limitMs && Date.now() - started > opts.limitMs) break;
  }
  hits.sort((a, b) => a.start - b.start || a.rule - b.rule);
  const out: TypoMatch[] = [];
  let end = -1;
  for (const h of hits) if (h.start >= end) { out.push(h); end = h.end; }
  return out;
}
export function applyTypoFixes(text: string, matches: TypoMatch[]): string {
  let out = text;
  for (const m of [...matches].sort((a, b) => b.start - a.start)) {
    if (out.slice(m.start, m.end) === m.from) out = out.slice(0, m.start) + m.to + out.slice(m.end);
  }
  return out;
}
export function fixAllTypos(text: string, rules: CompiledTypo[]): { content: string; fixed: TypoMatch[] } {
  const fixed = findTypos(text, rules);
  return { content: fixed.length ? applyTypoFixes(text, fixed) : text, fixed };
}
