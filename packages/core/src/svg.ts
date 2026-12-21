import { config } from './config';
import { call, WikiError } from './http';
import { NS, type SiteInfo } from './sites';

export interface XAttr { name: string; value: string; quote: '"' | "'" }
export interface XEl { type: 'el'; name: string; attrs: XAttr[]; children: XNode[]; selfClose: boolean; raw: string | null; line: number }
export interface XText { type: 'text'; raw: string }
export interface XOther { type: 'other'; kind: 'comment' | 'pi' | 'doctype' | 'cdata'; raw: string }
export type XNode = XEl | XText | XOther;
export interface XmlProblem { line: number; message: string }

const NAME_START = /[A-Za-z_:\u00C0-\uFFFF]/;
const NAME = /^[A-Za-z_:\u00C0-\uFFFF][\w.:\-\u00B7\u00C0-\uFFFF]*/;
const XML_ENTITIES = new Set(['amp', 'lt', 'gt', 'quot', 'apos']);

function lineFinder(src: string): (pos: number) => number {
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) starts.push(i + 1);
  return (pos) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

function checkAmps(s: string, line: number, entities: boolean, errors: XmlProblem[]): void {
  for (const m of s.matchAll(/&([^;\s<&]*)(;?)/g)) {
    const name = m[1];
    if (!m[2] || !name) { errors.push({ line, message: 'A bare “&” must be written as &amp;.' }); return; }
    if (/^#\d+$/.test(name) || /^#x[0-9a-fA-F]+$/.test(name) || XML_ENTITIES.has(name)) continue;
    if (!entities) { errors.push({ line, message: `Unknown entity &${name};` }); return; }
  }
}

export function parseXml(src: string): { nodes: XNode[]; errors: XmlProblem[] } {
  const errors: XmlProblem[] = [];
  const lineAt = lineFinder(src);
  const nodes: XNode[] = [];
  const stack: XEl[] = [];
  const push = (n: XNode) => (stack.length ? stack[stack.length - 1].children : nodes).push(n);
  let entities = false;
  let i = 0;
  while (i < src.length) {
    if (src[i] !== '<') {
      const next = src.indexOf('<', i);
      const end = next < 0 ? src.length : next;
      const raw = src.slice(i, end);
      checkAmps(raw, lineAt(i), entities, errors);
      push({ type: 'text', raw });
      i = end;
      continue;
    }
    const special: [string, string, XOther['kind']][] = [['<!--', '-->', 'comment'], ['<![CDATA[', ']]>', 'cdata'], ['<?', '?>', 'pi']];
    const sp = special.find(([open]) => src.startsWith(open, i));
    if (sp) {
      const end = src.indexOf(sp[1], i + sp[0].length);
      if (end < 0) { errors.push({ line: lineAt(i), message: `Unclosed ${sp[2] === 'pi' ? 'processing instruction' : sp[2]}.` }); push({ type: 'other', kind: sp[2], raw: src.slice(i) }); break; }
      push({ type: 'other', kind: sp[2], raw: src.slice(i, end + sp[1].length) });
      i = end + sp[1].length;
      continue;
    }
    if (/^<!DOCTYPE/i.test(src.slice(i, i + 9))) {
      let depth = 0;
      let j = i + 9;
      for (; j < src.length; j++) {
        const c = src[j];
        if (c === '[') depth++;
        else if (c === ']') depth--;
        else if (c === '>' && depth <= 0) break;
      }
      const raw = src.slice(i, j + 1);
      if (/<!ENTITY/i.test(raw)) entities = true;
      push({ type: 'other', kind: 'doctype', raw });
      i = j + 1;
      continue;
    }
    if (src.startsWith('</', i)) {
      const m = /^<\/([^\s>]+)\s*>/.exec(src.slice(i, i + 300));
      if (!m) { errors.push({ line: lineAt(i), message: 'Broken closing tag.' }); i += 2; continue; }
      const name = m[1];
      const at = stack.map((e) => e.name).lastIndexOf(name);
      if (at < 0) errors.push({ line: lineAt(i), message: `Closing tag </${name}> has no opening tag.` });
      else {
        if (at !== stack.length - 1) errors.push({ line: lineAt(i), message: `<${stack[stack.length - 1].name}> (line ${stack[stack.length - 1].line}) is not closed before </${name}>.` });
        stack.length = at;
      }
      i += m[0].length;
      continue;
    }
    if (!NAME_START.test(src[i + 1] || '')) {
      errors.push({ line: lineAt(i), message: 'A bare “<” must be written as &lt;.' });
      push({ type: 'text', raw: '&lt;' });
      i++;
      continue;
    }
    const start = i;
    const nm = NAME.exec(src.slice(i + 1, i + 200));
    const el: XEl = { type: 'el', name: nm![0], attrs: [], children: [], selfClose: false, raw: null, line: lineAt(i) };
    i += 1 + nm![0].length;
    let ok = false;
    while (i < src.length) {
      while (/\s/.test(src[i] || '')) i++;
      if (src.startsWith('/>', i)) { el.selfClose = true; i += 2; ok = true; break; }
      if (src[i] === '>') { i++; ok = true; break; }
      const an = NAME.exec(src.slice(i, i + 200));
      if (!an) { errors.push({ line: lineAt(i), message: `Bad attribute in <${el.name}>.` }); break; }
      i += an[0].length;
      while (/\s/.test(src[i] || '')) i++;
      if (src[i] !== '=') { errors.push({ line: lineAt(i), message: `Attribute “${an[0]}” in <${el.name}> has no value.` }); break; }
      i++;
      while (/\s/.test(src[i] || '')) i++;
      const q = src[i];
      if (q !== '"' && q !== "'") { errors.push({ line: lineAt(i), message: `The value of “${an[0]}” in <${el.name}> must be in quotes.` }); break; }
      const end = src.indexOf(q, i + 1);
      if (end < 0) { errors.push({ line: lineAt(i), message: `Unclosed quote in <${el.name}>.` }); i = src.length; break; }
      const value = src.slice(i + 1, end);
      if (value.includes('<')) errors.push({ line: lineAt(i), message: `“<” in the value of “${an[0]}” must be written as &lt;.` });
      checkAmps(value, lineAt(i), entities, errors);
      if (el.attrs.some((a) => a.name === an[0])) errors.push({ line: lineAt(i), message: `Attribute “${an[0]}” appears twice in <${el.name}>.` });
      el.attrs.push({ name: an[0], value, quote: q });
      i = end + 1;
    }
    if (!ok) {
      const gt = src.indexOf('>', i);
      i = gt < 0 ? src.length : gt + 1;
      el.selfClose = src[i - 2] === '/';
    } else el.raw = src.slice(start, i);
    push(el);
    if (!el.selfClose) stack.push(el);
  }
  for (const el of stack.reverse()) errors.push({ line: el.line, message: `<${el.name}> is never closed.` });
  const roots = nodes.filter((n): n is XEl => n.type === 'el');
  if (!roots.length) errors.push({ line: 1, message: 'There is no root element.' });
  else if (roots.length > 1) errors.push({ line: roots[1].line, message: 'There is more than one root element.' });
  if (nodes.some((n) => n.type === 'text' && n.raw.trim())) errors.push({ line: 1, message: 'There is text outside the root element.' });
  return { nodes, errors };
}

const attrText = (a: XAttr) => `${a.name}=${a.quote}${a.value}${a.quote}`;

export function serializeXml(nodes: XNode[]): string {
  let out = '';
  const walk = (list: XNode[]) => {
    for (const n of list) {
      if (n.type !== 'el') { out += n.raw; continue; }
      if (n.raw !== null) out += n.raw;
      else out += `<${n.name}${n.attrs.map((a) => ` ${attrText(a)}`).join('')}${n.selfClose ? '/>' : '>'}`;
      if (n.selfClose) continue;
      walk(n.children);
      out += `</${n.name}>`;
    }
  };
  walk(nodes);
  return out;
}

export function decodeXml(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e: string) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return String.fromCodePoint(cp); } catch { return ''; }
    }
    return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[e];
  });
}

export const encodeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const encodeAttr = (s: string) => encodeXml(s).replace(/"/g, '&quot;');

export const localName = (name: string) => name.slice(name.indexOf(':') + 1);
export const attr = (el: XEl, name: string): string | null => {
  const a = el.attrs.find((x) => x.name === name);
  return a ? decodeXml(a.value) : null;
};

export function setAttr(el: XEl, name: string, value: string | null): void {
  const at = el.attrs.findIndex((x) => x.name === name);
  if (value === null) { if (at >= 0) el.attrs.splice(at, 1); }
  else if (at >= 0) el.attrs[at] = { name, value: encodeAttr(value), quote: '"' };
  else el.attrs.push({ name, value: encodeAttr(value), quote: '"' });
  el.raw = null;
}

export function walkEls(nodes: XNode[], fn: (el: XEl, parents: XEl[]) => void, parents: XEl[] = []): void {
  for (const n of nodes) {
    if (n.type !== 'el') continue;
    fn(n, parents);
    walkEls(n.children, fn, [...parents, n]);
  }
}

export type IssueLevel = 'error' | 'warning' | 'info';
export interface SvgIssue { level: IssueLevel; code: string; message: string; line?: number }
export interface SvgInfo { bytes: number; width: string | null; height: string | null; viewBox: string | null; elements: number; texts: number; languages: string[]; fonts: string[] }
export interface SvgCheck { ok: boolean; issues: SvgIssue[]; info: SvgInfo }

export const SVG_NS = 'http://www.w3.org/2000/svg';
export const MAX_SVG_BYTES = 10 * 1024 * 1024;
const BIG_SVG_BYTES = 2 * 1024 * 1024;

export const LIBRSVG_FONTS = [
  'DejaVu Sans', 'DejaVu Sans Condensed', 'DejaVu Sans Mono', 'DejaVu Serif', 'DejaVu Serif Condensed',
  'Liberation Sans', 'Liberation Sans Narrow', 'Liberation Serif', 'Liberation Mono',
  'Linux Libertine', 'Linux Libertine O', 'Linux Biolinum', 'Linux Biolinum O',
  'Noto Sans', 'Noto Serif', 'Noto Sans Mono', 'Noto Sans Bengali', 'Noto Serif Bengali', 'Noto Sans Devanagari', 'Noto Sans Arabic', 'Noto Sans CJK SC', 'Noto Sans CJK JP',
  'Lohit Bengali', 'Lohit Devanagari', 'Lohit Tamil', 'Lohit Telugu', 'Lohit Gujarati', 'Lohit Kannada', 'Lohit Malayalam', 'Lohit Odia', 'Lohit Punjabi', 'Lohit Assamese',
  'FreeSans', 'FreeSerif', 'FreeMono', 'Open Sans', 'Ubuntu', 'Droid Sans', 'Droid Serif', 'Droid Sans Mono', 'Gentium', 'Gentium Plus', 'Cantarell', 'Source Sans Pro',
];
const GENERIC = new Set(['sans-serif', 'serif', 'monospace', 'cursive', 'fantasy', 'sans', 'inherit']);
export const FONT_SUBSTITUTES: Record<string, string> = {
  arial: 'Liberation Sans', helvetica: 'Liberation Sans', 'arial narrow': 'Liberation Sans Narrow', 'times new roman': 'Liberation Serif', times: 'Liberation Serif',
  'courier new': 'Liberation Mono', courier: 'Liberation Mono', verdana: 'DejaVu Sans', 'bitstream vera sans': 'DejaVu Sans', 'bitstream vera serif': 'DejaVu Serif', 'bitstream vera sans mono': 'DejaVu Sans Mono',
};
const KNOWN_FONTS = new Set(LIBRSVG_FONTS.map((f) => f.toLowerCase()));

function fontFamilies(value: string): string[] {
  return value.split(',').map((f) => f.trim().replace(/^['"]|['"]$/g, '').trim()).filter(Boolean);
}

function styleFonts(css: string): string[] {
  const out: string[] = [];
  for (const m of css.matchAll(/font-family\s*:\s*([^;}]+)/gi)) out.push(...fontFamilies(m[1]));
  for (const m of css.matchAll(/(?:^|[;{\s])font\s*:[^;}]*?\d(?:px|pt|em|%)?(?:\/[\d.]+\w*)?\s+([^;}]+)/gi)) out.push(...fontFamilies(m[1]));
  return out;
}

const EXTERNAL_URL = /url\(\s*['"]?\s*(?!#)([^)'"]*)/i;
const SAFE_DATA = /^data:image\/(png|gif|jpe?g);/i;
const FORBIDDEN = new Set(['script', 'foreignobject', 'iframe', 'object', 'embed', 'handler', 'listener', 'html', 'body']);

export function svgLanguages(nodes: XNode[]): string[] {
  const out = new Set<string>();
  walkEls(nodes, (el) => {
    const v = attr(el, 'systemLanguage');
    if (v) for (const l of v.split(',')) if (l.trim()) out.add(l.trim());
  });
  return [...out].sort();
}

export function validateSvg(src: string): SvgCheck {
  const issues: SvgIssue[] = [];
  const bytes = Buffer.byteLength(src, 'utf8');
  const { nodes, errors } = parseXml(src);
  for (const e of errors.slice(0, 20)) issues.push({ level: 'error', code: 'xml', message: e.message, line: e.line });
  const root = nodes.find((n): n is XEl => n.type === 'el');
  const info: SvgInfo = { bytes, width: null, height: null, viewBox: null, elements: 0, texts: 0, languages: [], fonts: [] };
  if (bytes > MAX_SVG_BYTES) issues.push({ level: 'error', code: 'size', message: `The file is ${(bytes / 1048576).toFixed(1)} MB; keep SVGs under ${MAX_SVG_BYTES / 1048576} MB.` });
  else if (bytes > BIG_SVG_BYTES) issues.push({ level: 'warning', code: 'size', message: `The file is ${(bytes / 1048576).toFixed(1)} MB; large SVGs may fail to render.` });
  if (!root) return { ok: false, issues, info };
  if (localName(root.name) !== 'svg') issues.push({ level: 'error', code: 'root', message: 'The root element must be <svg>.', line: root.line });
  if ((attr(root, root.name.includes(':') ? `xmlns:${root.name.split(':')[0]}` : 'xmlns') || '') !== SVG_NS) issues.push({ level: 'error', code: 'namespace', message: `The <svg> element needs xmlns="${SVG_NS}".`, line: root.line });
  info.width = attr(root, 'width');
  info.height = attr(root, 'height');
  info.viewBox = attr(root, 'viewBox');
  if (!info.viewBox && (!info.width || !info.height)) issues.push({ level: 'warning', code: 'size', message: 'Give the <svg> a width and height or a viewBox, or it may render at a wrong size.', line: root.line });
  if (/%$/.test(info.width || '') || /%$/.test(info.height || '')) issues.push({ level: 'warning', code: 'size', message: 'Width and height in % render at 512 px on the wiki; use absolute sizes.', line: root.line });
  for (const n of nodes) {
    if (n.type === 'other' && n.kind === 'pi' && /^<\?xml-stylesheet/i.test(n.raw)) issues.push({ level: 'error', code: 'stylesheet', message: 'External style sheets (<?xml-stylesheet?>) are not allowed.' });
    if (n.type === 'other' && n.kind === 'doctype' && /<!ENTITY/i.test(n.raw)) issues.push({ level: 'warning', code: 'entity', message: 'Custom entities in the DOCTYPE are often rejected by the upload check; remove them.' });
  }
  const fonts = new Map<string, number>();
  const addFonts = (list: string[], line: number) => { for (const f of list) if (!fonts.has(f)) fonts.set(f, line); };
  walkEls(nodes, (el) => {
    info.elements++;
    const ln = localName(el.name).toLowerCase();
    if (ln === 'text') info.texts++;
    if (FORBIDDEN.has(ln)) issues.push({ level: 'error', code: 'forbidden', message: `<${el.name}> is not allowed in uploaded SVGs.`, line: el.line });
    if (ln === 'flowroot') issues.push({ level: 'warning', code: 'flowroot', message: 'Flowed text (<flowRoot>) is not drawn on the wiki; convert it to normal text.', line: el.line });
    for (const a of el.attrs) {
      const an = a.name.toLowerCase();
      const v = decodeXml(a.value).trim();
      if (/^on/.test(localName(an))) issues.push({ level: 'error', code: 'handler', message: `Event attribute “${a.name}” is not allowed.`, line: el.line });
      else if (localName(an) === 'href' && v && !v.startsWith('#') && !SAFE_DATA.test(v)) issues.push({ level: 'error', code: 'external', message: `Link to “${v.slice(0, 60)}” is not allowed; only #ids and embedded PNG/JPEG/GIF data.`, line: el.line });
      else if (an !== 'xmlns' && !an.startsWith('xmlns:')) {
        const u = EXTERNAL_URL.exec(v);
        if (u && u[1].trim() && !SAFE_DATA.test(u[1].trim())) issues.push({ level: 'error', code: 'external', message: `url(${u[1].slice(0, 60)}) points outside the file.`, line: el.line });
      }
      if (/javascript:/i.test(v)) issues.push({ level: 'error', code: 'script', message: 'JavaScript in attributes is not allowed.', line: el.line });
      if (an === 'font-family') addFonts(fontFamilies(v), el.line);
      if (an === 'style') addFonts(styleFonts(v), el.line);
    }
    if (['set', 'animate', 'animatemotion', 'animatetransform'].includes(ln) && /href/i.test(attr(el, 'attributeName') || '')) issues.push({ level: 'error', code: 'animate', message: 'Animating links is not allowed.', line: el.line });
    if (ln === 'style') {
      const css = el.children.map((c) => (c.type === 'text' ? decodeXml(c.raw) : c.type === 'other' && c.kind === 'cdata' ? c.raw.slice(9, -3) : '')).join('');
      if (/@import/i.test(css)) issues.push({ level: 'error', code: 'external', message: '@import in <style> is not allowed.', line: el.line });
      const u = EXTERNAL_URL.exec(css);
      if (u && u[1].trim() && !SAFE_DATA.test(u[1].trim())) issues.push({ level: 'error', code: 'external', message: `url(${u[1].slice(0, 60)}) in <style> points outside the file.`, line: el.line });
      addFonts(styleFonts(css), el.line);
    }
  });
  for (const [f, line] of fonts) {
    const key = f.toLowerCase();
    if (GENERIC.has(key) || KNOWN_FONTS.has(key)) continue;
    if (FONT_SUBSTITUTES[key]) issues.push({ level: 'info', code: 'font', message: `“${f}” is drawn with ${FONT_SUBSTITUTES[key]} on the wiki.`, line });
    else issues.push({ level: 'warning', code: 'font', message: `Font “${f}” is not on the wiki's renderer; another font will be used.`, line });
  }
  info.fonts = [...fonts.keys()];
  info.languages = svgLanguages(nodes);
  return { ok: !issues.some((x) => x.level === 'error'), issues, info };
}

export interface SvgTextUnit { key: number; id: string | null; parts: string[]; langs: Record<string, string[]> }

interface UnitRef { key: number; fallback: XEl; sw: XEl | null; parent: XNode[]; byLang: Map<string, XEl> }

function leaves(el: XEl): XText[] {
  const out: XText[] = [];
  const walk = (list: XNode[]) => {
    for (const n of list) {
      if (n.type === 'text' && decodeXml(n.raw).trim()) out.push(n);
      else if (n.type === 'el') walk(n.children);
    }
  };
  walk(el.children);
  return out;
}

const leafTexts = (el: XEl) => leaves(el).map((n) => decodeXml(n.raw).replace(/\s+/g, ' ').trim());

function collectUnits(nodes: XNode[]): UnitRef[] {
  const units: UnitRef[] = [];
  const seen = new Set<XEl>();
  const visit = (list: XNode[]) => {
    for (const n of list) {
      if (n.type !== 'el') continue;
      const ln = localName(n.name).toLowerCase();
      if (ln === 'switch') {
        const texts = n.children.filter((c): c is XEl => c.type === 'el' && localName(c.name).toLowerCase() === 'text');
        if (texts.length) {
          const fallback = texts.find((x) => !attr(x, 'systemLanguage')) || texts[texts.length - 1];
          const byLang = new Map<string, XEl>();
          for (const x of texts) {
            if (x === fallback) continue;
            for (const l of (attr(x, 'systemLanguage') || '').split(',')) if (l.trim() && !byLang.has(l.trim())) byLang.set(l.trim(), x);
          }
          for (const x of texts) seen.add(x);
          if (leaves(fallback).length) units.push({ key: units.length, fallback, sw: n, parent: list, byLang });
        }
        visit(n.children.filter((c) => !(c.type === 'el' && seen.has(c))));
        continue;
      }
      if (ln === 'text' && !seen.has(n)) {
        seen.add(n);
        if (leaves(n).length) units.push({ key: units.length, fallback: n, sw: null, parent: list, byLang: new Map() });
        continue;
      }
      visit(n.children);
    }
  };
  visit(nodes);
  return units;
}

export function svgTexts(src: string): { units: SvgTextUnit[]; languages: string[] } {
  const { nodes, errors } = parseXml(src);
  if (errors.length) throw new WikiError('badsvg', `The SVG is not well-formed: ${errors[0].message} (line ${errors[0].line})`);
  const units = collectUnits(nodes).map((u) => ({
    key: u.key,
    id: attr(u.fallback, 'id'),
    parts: leafTexts(u.fallback),
    langs: Object.fromEntries([...u.byLang].map(([l, el]) => [l, leafTexts(el)])),
  }));
  return { units, languages: svgLanguages(nodes) };
}

function cloneEl<T extends XNode>(n: T): T {
  return JSON.parse(JSON.stringify(n)) as T;
}

function setLeaves(el: XEl, parts: string[], fallback: string[]): void {
  leaves(el).forEach((leaf, k) => {
    const raw = leaf.raw;
    const lead = /^\s*/.exec(raw)![0];
    const trail = /\s*$/.exec(raw)![0];
    leaf.raw = lead + encodeXml((parts[k] ?? '').trim() || fallback[k] || '') + trail;
  });
}

function renameIds(el: XEl, lang: string): void {
  walkEls([el], (x) => {
    const id = attr(x, 'id');
    if (id) setAttr(x, 'id', `${id}-${lang}`);
  });
}

export const LANG_CODE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

export function applyTranslations(src: string, lang: string, translations: Record<string, string[]>): { svg: string; changed: number } {
  if (!LANG_CODE.test(lang)) throw new WikiError('badlang', `“${lang}” is not a language code.`);
  const { nodes, errors } = parseXml(src);
  if (errors.length) throw new WikiError('badsvg', `The SVG is not well-formed: ${errors[0].message} (line ${errors[0].line})`);
  const units = collectUnits(nodes);
  let changed = 0;
  for (const [k, parts] of Object.entries(translations)) {
    const u = units[Number(k)];
    if (!u || !Array.isArray(parts)) continue;
    const base = leafTexts(u.fallback);
    const empty = parts.every((p) => !String(p || '').trim());
    const existing = u.byLang.get(lang);
    if (existing) {
      if (empty) {
        const langs = (attr(existing, 'systemLanguage') || '').split(',').map((x) => x.trim()).filter((x) => x && x !== lang);
        if (langs.length) setAttr(existing, 'systemLanguage', langs.join(','));
        else if (u.sw) {
          const at = u.sw.children.indexOf(existing);
          const prev = u.sw.children[at - 1];
          u.sw.children.splice(prev?.type === 'text' && !prev.raw.trim() ? at - 1 : at, prev?.type === 'text' && !prev.raw.trim() ? 2 : 1);
        }
      } else setLeaves(existing, parts.map(String), base);
      changed++;
      continue;
    }
    if (empty) continue;
    const clone = cloneEl(u.fallback);
    setAttr(clone, 'systemLanguage', lang);
    renameIds(clone, lang);
    setLeaves(clone, parts.map(String), base);
    if (u.sw) {
      const at = u.sw.children.indexOf(u.fallback);
      const prev = u.sw.children[at - 1];
      const ws = prev?.type === 'text' && !prev.raw.trim() ? prev.raw : '';
      u.sw.children.splice(at, 0, clone, ...(ws ? [{ type: 'text', raw: ws } as XText] : []));
    } else {
      const at = u.parent.indexOf(u.fallback);
      const prev = u.parent[at - 1];
      const ws = prev?.type === 'text' && !prev.raw.trim() ? prev.raw : '';
      const inner = ws ? `${ws}  ` : '';
      const sw: XEl = {
        type: 'el', name: u.fallback.name.includes(':') ? `${u.fallback.name.split(':')[0]}:switch` : 'switch', attrs: [], selfClose: false, raw: null, line: u.fallback.line,
        children: [...(inner ? [{ type: 'text', raw: inner } as XText] : []), clone, ...(inner ? [{ type: 'text', raw: inner } as XText] : []), u.fallback, ...(ws ? [{ type: 'text', raw: ws } as XText] : [])],
      };
      u.parent.splice(at, 1, sw);
      u.sw = sw;
    }
    u.byLang.set(lang, clone);
    changed++;
  }
  return { svg: serializeXml(nodes), changed };
}

export function langThumb(thumbUrl: string, lang: string): string {
  if (!LANG_CODE.test(lang)) return thumbUrl;
  return thumbUrl.replace(/\/(?:lang[a-z0-9-]+-)?(\d+px-[^/]+)$/i, `/lang${lang.toLowerCase()}-$1`);
}

export interface SvgFile { title: string; name: string; exists: boolean; shared: boolean; url: string | null; descriptionUrl: string | null; thumb: string | null; width: number; height: number; size: number; mime: string; sha1: string | null; timestamp: string | null }

export async function svgFile(site: SiteInfo, input: string, width = 600): Promise<SvgFile> {
  const prefix = site.namespaces.get(NS.file)?.name || 'File';
  const raw = input.replace(/_/g, ' ').trim();
  const colon = raw.indexOf(':');
  const name = colon > 0 && site.lookup.get(raw.slice(0, colon).trim().toLowerCase()) === NS.file ? raw.slice(colon + 1).trim() : raw;
  const w = Math.max(50, Math.min(2000, Math.round(width) || 600));
  const d = await call(site.api, { action: 'query', titles: `${prefix}:${name}`, prop: 'imageinfo', iiprop: 'url|size|mime|sha1|timestamp', iiurlwidth: w });
  const p = d.query?.pages?.[0] || {};
  const ii = p.imageinfo?.[0];
  const title = String(p.title || `${prefix}:${name}`);
  return {
    title, name: title.slice(title.indexOf(':') + 1), exists: !!ii, shared: p.imagerepository === 'shared',
    url: ii?.url || null, descriptionUrl: ii?.descriptionurl || null, thumb: ii?.thumburl || null,
    width: Number(ii?.width) || 0, height: Number(ii?.height) || 0, size: Number(ii?.size) || 0, mime: ii?.mime || '', sha1: ii?.sha1 || null, timestamp: ii?.timestamp || null,
  };
}

const UPLOAD_HOST = /^https:\/\/upload\.wikimedia\.org\//;

export async function fetchSvgText(url: string): Promise<string> {
  if (!UPLOAD_HOST.test(url)) throw new WikiError('badurl', 'Only files on upload.wikimedia.org can be loaded.');
  let res: Response;
  try {
    res = await fetch(url, { headers: { 'User-Agent': config.userAgent }, signal: AbortSignal.timeout(60_000) });
  } catch (e) {
    throw new WikiError('http', `upload.wikimedia.org: ${(e as Error).message}`);
  }
  if (!res.ok) throw new WikiError('http', `upload.wikimedia.org: HTTP ${res.status}`);
  const len = Number(res.headers.get('content-length')) || 0;
  if (len > MAX_SVG_BYTES) throw new WikiError('toobig', 'The SVG is too large to edit here.');
  const text = await res.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_SVG_BYTES) throw new WikiError('toobig', 'The SVG is too large to edit here.');
  return text;
}
