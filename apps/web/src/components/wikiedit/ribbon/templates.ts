import type { Span } from './types';

export interface TemplateArg { name: string; value: string; positional: boolean }
export interface ParsedTemplate { name: string; params: TemplateArg[] }
export type TemplateFormat = 'inline' | 'block' | string | null;

const TAGS = ['nowiki', 'pre', 'ref', 'math', 'gallery', 'syntaxhighlight', 'source', 'poem', 'score', 'chem', 'ce', 'timeline', 'graph', 'templatedata', 'templatestyles', 'mapframe', 'maplink', 'references', 'imagemap', 'inputbox', 'categorytree', 'hiero', 'indicator', 'section', 'charinsert', 'langconvert'];
const TAG_OPEN = new RegExp(`^<(${TAGS.join('|')})(\\s[^>]*)?(/?)>`, 'i');

const MAGIC = new Set([
  'subst', 'safesubst', 'msg', 'msgnw', 'raw', 'int', 'ns', 'nse', 'urlencode', 'anchorencode', 'fullurl', 'fullurle', 'localurl', 'localurle', 'canonicalurl', 'canonicalurle',
  'filepath', 'lc', 'lcfirst', 'uc', 'ucfirst', 'formatnum', 'padleft', 'padright', 'plural', 'grammar', 'gender', 'bidi', 'tag', 'displaytitle', 'defaultsort', 'defaultsortkey',
  'defaultcategorysort', 'pagesincategory', 'pagesize', 'protectionlevel', 'protectionexpiry', 'special', 'speciale', 'numberingroup', 'numberinggroup', 'language', 'dir',
  'pagename', 'pagenamee', 'fullpagename', 'fullpagenamee', 'basepagename', 'basepagenamee', 'subpagename', 'subpagenamee', 'rootpagename', 'rootpagenamee', 'talkpagename',
  'talkpagenamee', 'subjectpagename', 'subjectpagenamee', 'articlepagename', 'articlepagenamee', 'namespace', 'namespacee', 'namespacenumber', 'talkspace', 'talkspacee',
  'subjectspace', 'subjectspacee', 'articlespace', 'articlespacee', 'pageid', 'revisionid', 'revisionuser', 'revisionday', 'revisiontimestamp', 'cascadingsources',
  'localtime', 'currenttime', 'noexternallanglinks', 'formatdate', 'switch', 'invoke', 'expr', 'if', 'ifeq', 'iferror', 'ifexist', 'ifexpr', 'time', 'timel', 'rel2abs',
  'titleparts', 'len', 'pos', 'rpos', 'sub', 'count', 'replace', 'explode', 'urldecode', 'property', 'statements', 'lst', 'lsth', 'lstx', 'section', 'babel', 'useliquidthreads',
]);

const VARIABLES = new Set([
  '!', '=', 'PAGENAME', 'PAGENAMEE', 'FULLPAGENAME', 'FULLPAGENAMEE', 'BASEPAGENAME', 'BASEPAGENAMEE', 'SUBPAGENAME', 'SUBPAGENAMEE', 'ROOTPAGENAME', 'ROOTPAGENAMEE',
  'TALKPAGENAME', 'TALKPAGENAMEE', 'SUBJECTPAGENAME', 'ARTICLEPAGENAME', 'NAMESPACE', 'NAMESPACEE', 'NAMESPACENUMBER', 'TALKSPACE', 'SUBJECTSPACE', 'ARTICLESPACE',
  'SITENAME', 'SERVER', 'SERVERNAME', 'SCRIPTPATH', 'STYLEPATH', 'CURRENTVERSION', 'CONTENTLANGUAGE', 'CONTENTLANG', 'PAGEID', 'PAGELANGUAGE', 'DIRECTIONMARK', 'DIRMARK',
  'CURRENTYEAR', 'CURRENTMONTH', 'CURRENTMONTH1', 'CURRENTMONTH2', 'CURRENTMONTHNAME', 'CURRENTMONTHNAMEGEN', 'CURRENTMONTHABBREV', 'CURRENTDAY', 'CURRENTDAY2', 'CURRENTDOW',
  'CURRENTDAYNAME', 'CURRENTTIME', 'CURRENTHOUR', 'CURRENTWEEK', 'CURRENTTIMESTAMP', 'LOCALYEAR', 'LOCALMONTH', 'LOCALMONTH1', 'LOCALMONTH2', 'LOCALMONTHNAME', 'LOCALMONTHNAMEGEN',
  'LOCALMONTHABBREV', 'LOCALDAY', 'LOCALDAY2', 'LOCALDOW', 'LOCALDAYNAME', 'LOCALTIME', 'LOCALHOUR', 'LOCALWEEK', 'LOCALTIMESTAMP', 'REVISIONID', 'REVISIONDAY', 'REVISIONDAY2',
  'REVISIONMONTH', 'REVISIONMONTH1', 'REVISIONYEAR', 'REVISIONTIMESTAMP', 'REVISIONUSER', 'REVISIONSIZE', 'NUMBEROFPAGES', 'NUMBEROFARTICLES', 'NUMBEROFFILES', 'NUMBEROFEDITS',
  'NUMBEROFUSERS', 'NUMBEROFADMINS', 'NUMBEROFACTIVEUSERS', '__NOTOC__', 'NOTOC', 'TOC', 'FORCETOC', 'NOEDITSECTION', 'NOGALLERY', 'NEWSECTIONLINK', 'NONEWSECTIONLINK',
]);

function skipTag(text: string, i: number): number {
  if (text.startsWith('<!--', i)) {
    const e = text.indexOf('-->', i + 4);
    return e < 0 ? text.length : e + 3;
  }
  const m = TAG_OPEN.exec(text.slice(i, i + 300));
  if (!m) return i;
  if (m[3]) return i + m[0].length;
  const close = new RegExp(`</${m[1]}\\s*>`, 'i');
  const rest = text.slice(i + m[0].length);
  const c = close.exec(rest);
  return c ? i + m[0].length + c.index + c[0].length : text.length;
}

function run(text: string, i: number, ch: string): number {
  let n = 0;
  while (text[i + n] === ch) n++;
  return n;
}

export interface Brace { from: number; to: number; kind: 'template' | 'argument' }

export function braces(text: string): Brace[] {
  const out: Brace[] = [];
  const stack: { pos: number; count: number }[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '<') {
      const j = skipTag(text, i);
      if (j > i) { i = j; continue; }
      i++;
      continue;
    }
    if (ch === '{') {
      const n = run(text, i, '{');
      if (n >= 2) stack.push({ pos: i, count: n });
      i += n;
      continue;
    }
    if (ch === '}') {
      let m = run(text, i, '}');
      const start = i;
      i += m;
      let at = start;
      while (m >= 2 && stack.length) {
        const top = stack[stack.length - 1];
        const k = Math.min(top.count, m, 3);
        if (k < 2) { stack.pop(); continue; }
        out.push({ from: top.pos + top.count - k, to: at + k, kind: k === 3 ? 'argument' : 'template' });
        top.count -= k;
        m -= k;
        at += k;
        if (top.count < 2) stack.pop();
      }
      continue;
    }
    i++;
  }
  return out;
}

function splitTop(inner: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let link = 0;
  let last = 0;
  let i = 0;
  while (i < inner.length) {
    const ch = inner[i];
    if (ch === '<') {
      const j = skipTag(inner, i);
      i = j > i ? j : i + 1;
      continue;
    }
    if (ch === '{' || ch === '}') {
      const n = run(inner, i, ch);
      if (n >= 2) depth = ch === '{' ? depth + n : Math.max(0, depth - n);
      i += n;
      continue;
    }
    if (ch === '[' && inner[i + 1] === '[') { link++; i += 2; continue; }
    if (ch === ']' && inner[i + 1] === ']' && link > 0) { link--; i += 2; continue; }
    if (ch === '|' && depth === 0 && link === 0) {
      parts.push(inner.slice(last, i));
      last = i + 1;
    }
    i++;
  }
  parts.push(inner.slice(last));
  return parts;
}

function topEquals(part: string): number {
  let depth = 0;
  let link = 0;
  let i = 0;
  while (i < part.length) {
    const ch = part[i];
    if (ch === '<') {
      const j = skipTag(part, i);
      i = j > i ? j : i + 1;
      continue;
    }
    if (ch === '{' || ch === '}') {
      const n = run(part, i, ch);
      if (n >= 2) depth = ch === '{' ? depth + n : Math.max(0, depth - n);
      i += n;
      continue;
    }
    if (ch === '[' && part[i + 1] === '[') { link++; i += 2; continue; }
    if (ch === ']' && part[i + 1] === ']' && link > 0) { link--; i += 2; continue; }
    if (ch === '=' && depth === 0 && link === 0) return i;
    i++;
  }
  return -1;
}

export function cleanName(name: string): string {
  return name.replace(/<!--[\s\S]*?-->/g, '').replace(/^\s*(safesubst|subst)\s*:/i, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
}

export function isTemplateCall(src: string): boolean {
  const inner = src.slice(2, -2);
  const head = cleanName(splitTop(inner)[0] || '');
  if (!head || head.startsWith('#')) return false;
  if (VARIABLES.has(head)) return false;
  const colon = head.indexOf(':');
  if (colon > 0) {
    const prefix = head.slice(0, colon).trim().toLowerCase();
    if (MAGIC.has(prefix)) return false;
  }
  return true;
}

export function templateAt(text: string, pos: number): Span | null {
  let best: Brace | null = null;
  for (const b of braces(text)) {
    if (b.kind !== 'template' || pos < b.from || pos > b.to) continue;
    if (!isTemplateCall(text.slice(b.from, b.to))) continue;
    if (!best || b.to - b.from < best.to - best.from) best = b;
  }
  return best ? { from: best.from, to: best.to } : null;
}

export function parseTemplate(src: string): ParsedTemplate {
  const s = src.trim();
  const inner = s.startsWith('{{') && s.endsWith('}}') ? s.slice(2, -2) : s;
  const parts = splitTop(inner);
  const params: TemplateArg[] = [];
  let n = 0;
  for (const part of parts.slice(1)) {
    const eq = topEquals(part);
    if (eq < 0) {
      n++;
      params.push({ name: String(n), value: part, positional: true });
    } else {
      params.push({ name: part.slice(0, eq).trim(), value: part.slice(eq + 1).trim(), positional: false });
    }
  }
  return { name: (parts[0] || '').trim(), params };
}

export function detectFormat(src: string): 'inline' | 'block' {
  const parts = splitTop(src.trim().slice(2, -2));
  return parts.length > 1 && parts.slice(0, -1).every((p) => /\n\s*$/.test(p)) ? 'block' : 'inline';
}

const FORMAT = /^(\n)?(\{\{ *_+)(\n? *\|\n? *_+ *= *)(_+)(\n? *\}\})(\n)?$/;
const PRESETS: Record<string, string> = { inline: '{{_|_=_}}', block: '{{_\n| _ = _\n}}' };

export function writeTemplate(name: string, params: TemplateArg[], format: TemplateFormat): string {
  const f = FORMAT.exec(PRESETS[format || 'inline'] || format || '') || FORMAT.exec(PRESETS.inline)!;
  const [, , start, paramPart, , end] = f;
  const pipe = paramPart.slice(0, paramPart.indexOf('|') + 1);
  const nameSlot = /_+/.exec(paramPart)!;
  const block = /\n/.test(paramPart) || /\n/.test(end);
  let out = start.replace(/_+/, name.trim());
  let counter = 0;
  for (const p of params) {
    if (p.positional && p.name === String(counter + 1) && topEquals(p.value) < 0) {
      counter++;
      out += pipe + (block ? p.value.trim() : p.value);
      continue;
    }
    const value = p.positional ? p.value.trim() : p.value;
    out += paramPart.slice(0, nameSlot.index) + p.name.padEnd(nameSlot[0].length === 1 ? 0 : nameSlot[0].length) + paramPart.slice(nameSlot.index + nameSlot[0].length) + value;
  }
  return out + end;
}
