import type { Change, MissingPage, MtEngine } from '@wi/shared';
import { LINK_RE, TEMPLATE_RE, analyze, parseLink, parseTemplate, splitParams, type Context } from './analyze';
import { existence, sitelinks } from './resolve';
import { readPage } from './pages';
import { NS, fullTitle, sourceLink, splitTitle, type SiteInfo } from './sites';
import { templateData, type TemplateInfo, type TemplateParam } from './templatedata';
import { translateTexts } from './translate';
import { interlanguageTemplates } from './wrappers';
import { WikiError } from './http';

export type BlockKind = 'heading' | 'prose' | 'list' | 'template' | 'table' | 'media' | 'meta';
export interface CxBlock { id: string; kind: BlockKind; source: string; readable: string; start: string }
export interface CxSection { id: string; heading: string; level: number; blocks: CxBlock[] }
export type RedMode = 'translate' | 'ill' | 'plain';
export interface RedLink { title: string; count: number }
export interface RedPage { kind: 'template' | 'category'; title: string }
export interface ParamReport { template: string; renamed: [string, string][]; unknown: string[] }
export interface GlossaryEntry { from: string; to: string }

export interface CxPrepared {
  sourceTitle: string;
  sourceRevid: number;
  qid: string | null;
  ns: number;
  existing: string | null;
  title: string;
  sections: CxSection[];
  changes: Change[];
  missing: MissingPage[];
  redLinks: RedLink[];
  redPages: RedPage[];
  params: ParamReport[];
  wrappers: string[];
  attribution: string;
}

const HEADING = /^(={1,6})\s*(.+?)\s*\1\s*(?:<!--.*?-->\s*)?$/;
const LETTERS = /\p{L}/u;
const count = (s: string, re: RegExp) => (s.match(re) || []).length;
const ucfirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const normName = (s: string) => s.replace(/_/g, ' ').trim().toLowerCase();
export const redKey = (s: string) => ucfirst(s.split('#')[0].replace(/_/g, ' ').replace(/\s+/g, ' ').trim());

export function splitBlocks(text: string): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  let depth = 0;
  let comment = false;
  let tag = 0;
  const flush = () => { if (cur.some((l) => l.trim())) out.push(cur.join('\n')); cur = []; };
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const free = depth <= 0 && !comment && tag <= 0;
    if (free && HEADING.test(line)) { flush(); out.push(line); continue; }
    if (free && !line.trim()) { flush(); continue; }
    cur.push(line);
    const plain = line.replace(/<!--[\s\S]*?-->/g, '');
    if (comment) { if (line.includes('-->')) comment = false; continue; }
    if (/<!--(?![\s\S]*-->)/.test(line)) comment = true;
    depth += count(plain, /\{\{/g) - count(plain, /\}\}/g) + count(plain, /^\s*\{\|/g) - count(plain, /^\s*\|\}/g);
    tag += count(plain, /<(ref|gallery|math|syntaxhighlight|pre|poem|blockquote|timeline|graph|mapframe)\b(?![^>]*\/>)[^>]*>/gi) - count(plain, /<\/(ref|gallery|math|syntaxhighlight|pre|poem|blockquote|timeline|graph|mapframe)\s*>/gi);
    if (depth < 0) depth = 0;
    if (tag < 0) tag = 0;
    if (depth === 0 && tag === 0 && !comment && /^\s*\{[{|]/.test(cur[0]) && /(\}\}|^\s*\|\})\s*$/.test(line)) flush();
  }
  flush();
  return out;
}

function stripTemplates(s: string): string {
  let out = s;
  for (let i = 0; i < 6; i++) {
    const next = out.replace(/\{\{(?:[^{}]|\{(?!\{)|\}(?!\}))*\}\}/g, '');
    if (next === out) break;
    out = next;
  }
  return out;
}

function nsOfLink(source: SiteInfo, target: SiteInfo, raw: string): number {
  const t = raw.trim().replace(/^:/, '');
  const colon = t.indexOf(':');
  if (colon <= 0) return 0;
  const head = t.slice(0, colon).trim().replace(/_/g, ' ').toLowerCase();
  return target.lookup.get(head) ?? source.lookup.get(head) ?? 0;
}

export function blockKind(block: string, source: SiteInfo, target: SiteInfo): BlockKind {
  const b = block.trim();
  if (HEADING.test(b) && !b.includes('\n')) return 'heading';
  if (b.startsWith('{|')) return 'table';
  if (/^<gallery/i.test(b)) return 'media';
  const noComments = b.replace(/<!--[\s\S]*?-->/g, '').trim();
  const rest = stripTemplates(noComments).trim();
  const lines = rest.split('\n').map((l) => l.trim()).filter(Boolean);
  const metaLine = (l: string) => /^(?:__[A-Z]+__|\[\[[^\]]+\]\]\s*)+$/.test(l) && [...l.matchAll(/\[\[([^\]|]+)/g)].every((m) => {
    const ns = nsOfLink(source, target, m[1]);
    return ns === NS.category || (!m[1].startsWith(':') && /^[a-z]{2,3}(?:-[a-z]+)*:/.test(m[1]) && ns === 0);
  });
  if (lines.length && lines.every((l) => metaLine(l) || /^__[A-Z]+__$/.test(l))) return 'meta';
  if (!lines.length) return noComments.startsWith('{{') ? (/\{\{\s*DEFAULTSORT\s*:/i.test(noComments) && count(noComments, /\{\{/g) === 1 ? 'meta' : 'template') : 'meta';
  if (lines.every((l) => /^\[\[[^\]|]+(\|[\s\S]*)?\]\]$/.test(l) && nsOfLink(source, target, l.slice(2)) === NS.file)) return 'media';
  if (lines.every((l) => /^[*#:;]/.test(l))) return 'list';
  return 'prose';
}

export function readable(wikitext: string): string {
  let s = wikitext.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<ref[^>]*\/>/gi, '[*]').replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '[*]');
  for (let i = 0; i < 6; i++) {
    const next = s.replace(/\{\{((?:[^{}]|\{(?!\{)|\}(?!\}))*)\}\}/g, (m, inner: string) => {
      const name = inner.split('|')[0].trim();
      return /\n/.test(inner) || inner.includes('=') ? `⟨${name}⟩` : `⟨${inner.split('|').slice(1).filter((x) => !x.includes('=')).join(', ') || name}⟩`;
    });
    if (next === s) break;
    s = next;
  }
  s = s.replace(/\[\[([^\[\]|]+)\|([^\[\]]*)\]\]/g, '$2').replace(/\[\[([^\[\]|]+)\]\]/g, '$1');
  s = s.replace(/\[(?:https?:)?\/\/[^\s\]]+\s+([^\]]+)\]/g, '$1').replace(/\[(?:https?:)?\/\/[^\s\]]+\]/g, '[↗]');
  s = s.replace(/'''''|'''|''/g, '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '');
  s = s.replace(/&nbsp;/g, ' ').replace(/&ndash;/g, '–').replace(/&mdash;/g, '—').replace(/&amp;/g, '&');
  s = s.replace(/^(={1,6})\s*(.+?)\s*\1\s*$/gm, '$2').replace(/^[*#]+\s*/gm, '• ').replace(/^[:;]+\s*/gm, '');
  return s.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

export function splitSections(text: string, source: SiteInfo, target: SiteInfo): CxSection[] {
  const sections: CxSection[] = [{ id: 's0', heading: '', level: 1, blocks: [] }];
  let n = 0;
  for (const raw of splitBlocks(text)) {
    const kind = blockKind(raw, source, target);
    if (kind === 'heading') {
      const m = raw.trim().match(HEADING)!;
      sections.push({ id: `s${sections.length}`, heading: readable(m[2]), level: m[1].length, blocks: [] });
    }
    const sec = sections[sections.length - 1];
    sec.blocks.push({ id: `b${n++}`, kind, source: raw, readable: kind === 'heading' ? sec.heading : readable(raw), start: kind === 'meta' || kind === 'media' || kind === 'template' ? raw : '' });
  }
  return sections.filter((s) => s.blocks.length);
}

export function assemble(parts: string[]): string {
  return parts.map((p) => p.replace(/\s+$/g, '').replace(/^\n+/, '')).filter((p) => p.trim()).join('\n\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

interface TemplateCall { start: number; end: number; name: string; body: string }

export function templateCalls(text: string): TemplateCall[] {
  const out: TemplateCall[] = [];
  const stack: number[] = [];
  for (let i = 0; i < text.length - 1; i++) {
    const two = text.slice(i, i + 2);
    if (two === '{{' && text[i + 2] !== '{') { stack.push(i); i++; continue; }
    if (two === '{{' && text[i + 2] === '{') { stack.push(-1); i += 2; continue; }
    if (two === '}}' && stack.length) {
      const start = stack.pop()!;
      if (start === -1) { if (text[i + 2] === '}') i += 2; else i++; continue; }
      const inner = text.slice(start + 2, i);
      const bar = inner.indexOf('|');
      const name = (bar < 0 ? inner : inner.slice(0, bar)).trim();
      out.push({ start, end: i + 2, name, body: bar < 0 ? '' : inner.slice(bar + 1) });
      i++;
    }
  }
  return out;
}

function paramKeys(p: TemplateParam): string[] { return [p.name, ...p.aliases].map(normName); }

export function paramMap(src: TemplateInfo | undefined, dst: TemplateInfo): Map<string, string> {
  const map = new Map<string, string>();
  const dstByKey = new Map<string, string>();
  for (const p of dst.params) for (const k of paramKeys(p)) if (!dstByKey.has(k)) dstByKey.set(k, p.name);
  for (const [k, v] of dstByKey) map.set(k, v);
  for (const p of src?.params || []) {
    const keys = paramKeys(p);
    const hit = keys.map((k) => dstByKey.get(k)).find(Boolean);
    if (hit) for (const k of keys) if (!map.has(k)) map.set(k, hit);
  }
  return map;
}

export function renameParams(text: string, target: SiteInfo, maps: Map<string, { map: Map<string, string>; known: boolean }>): { text: string; reports: ParamReport[] } {
  const calls = templateCalls(text);
  const reports = new Map<string, ParamReport>();
  const edits: { start: number; end: number; value: string }[] = [];
  for (const c of calls) {
    const split = splitTitle(target, c.name.replace(/_/g, ' '));
    const key = ucfirst(split.ns === NS.template ? split.rest : c.name.replace(/_/g, ' '));
    const m = maps.get(key);
    if (!m || !c.body) continue;
    const rep = reports.get(key) || { template: key, renamed: [], unknown: [] };
    let changed = false;
    const parts = splitParams(c.body).map((raw) => {
      const eq = raw.indexOf('=');
      if (eq <= 0) return raw;
      const k = raw.slice(0, eq);
      if (/[{}[\]]/.test(k)) return raw;
      const name = k.trim();
      const to = m.map.get(normName(name));
      if (!to) { if (m.known && !rep.unknown.includes(name)) rep.unknown.push(name); return raw; }
      if (to === name) return raw;
      changed = true;
      if (!rep.renamed.some(([a]) => a === name)) rep.renamed.push([name, to]);
      return k.replace(name, to) + raw.slice(eq);
    });
    if (rep.renamed.length || rep.unknown.length) reports.set(key, rep);
    if (!changed) continue;
    const inner = text.slice(c.start + 2, c.end - 2);
    const bar = inner.indexOf('|');
    edits.push({ start: c.start, end: c.end, value: `{{${inner.slice(0, bar)}|${parts.join('|')}}}` });
  }
  const top = edits.filter((e) => !edits.some((o) => o !== e && o.start <= e.start && o.end >= e.end));
  let out = text;
  for (const e of top.sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.value + out.slice(e.end);
  return { text: out, reports: [...reports.values()] };
}

export async function localiseParams(source: SiteInfo, target: SiteInfo, text: string, changes: Change[]): Promise<{ text: string; reports: ParamReport[] }> {
  const pairs = changes.filter((c) => c.kind === 'template').map((c) => ({ from: splitTitle(source, c.from).rest, to: splitTitle(target, c.to).rest })).slice(0, 50);
  if (!pairs.length) return { text, reports: [] };
  let src: Record<string, TemplateInfo> = {};
  let dst: Record<string, TemplateInfo> = {};
  try {
    [src, dst] = await Promise.all([templateData(source, pairs.map((p) => p.from)), templateData(target, pairs.map((p) => p.to))]);
  } catch {
    return { text, reports: [] };
  }
  const maps = new Map<string, { map: Map<string, string>; known: boolean }>();
  for (const p of pairs) {
    const d = dst[p.to];
    if (!d || d.missing || !d.params.length) continue;
    maps.set(ucfirst(p.to), { map: paramMap(src[p.from], d), known: d.source !== 'none' });
  }
  return maps.size ? renameParams(text, target, maps) : { text, reports: [] };
}

export async function redLinks(text: string, ctx: Context): Promise<{ links: RedLink[]; pages: RedPage[] }> {
  const { target } = ctx;
  const links = new Map<string, number>();
  const pages = new Map<string, RedPage>();
  for (const m of text.matchAll(LINK_RE)) {
    const l = parseLink(ctx, m[1]);
    if (!l || l.explicitSource) continue;
    if (l.ns === 0) { const t = redKey(l.rest); links.set(t, (links.get(t) || 0) + 1); }
    else if (l.ns === NS.category && !l.leadingColon) pages.set(fullTitle(target, NS.category, l.rest), { kind: 'category', title: fullTitle(target, NS.category, l.rest) });
  }
  for (const m of text.matchAll(TEMPLATE_RE)) {
    const t = parseTemplate(ctx, m[2]);
    if (!t || /^[#:]/.test(t.rest) || /^(?:subst|safesubst|DEFAULTSORT|DISPLAYTITLE)\s*:/i.test(m[2].trim())) continue;
    const full = fullTitle(target, NS.template, t.rest);
    pages.set(full, { kind: 'template', title: full });
  }
  const all = [...links.keys(), ...pages.keys()];
  if (!all.length) return { links: [], pages: [] };
  const ex = await existence(target, all);
  const gone = (t: string) => !ex.get(t)?.exists;
  return {
    links: [...links].filter(([t]) => gone(t)).map(([title, n]) => ({ title, count: n })),
    pages: [...pages].filter(([t]) => gone(t)).map(([, p]) => p),
  };
}

export function dropRedCategories(text: string, target: SiteInfo, red: Set<string>): string {
  return text.replace(LINK_RE, (whole, raw: string) => {
    const t = raw.trim();
    if (t.startsWith(':')) return whole;
    const { ns, rest } = splitTitle(target, t);
    return ns === NS.category && red.has(fullTitle(target, NS.category, rest)) ? '' : whole;
  }).replace(/^[ \t]+$/gm, '').replace(/\n{2,}/g, '\n').trim();
}

export async function prepareTranslation(source: SiteInfo, target: SiteInfo, title: string, opts: { engine: MtEngine; translateTitle: boolean }): Promise<CxPrepared> {
  const page = await readPage(source, title, true);
  if (!page) throw new WikiError('missingtitle', `${title} was not found on ${source.dbname}.`);
  const wrappers = await interlanguageTemplates(target);
  const ctx: Context = { source, target, wrappers };
  const result = await analyze(page.text, ctx, { renameAllTemplates: true });
  const localised = await localiseParams(source, target, result.text, result.changes);
  const red = await redLinks(localised.text, ctx);
  const redCats = new Set(red.pages.filter((p) => p.kind === 'category').map((p) => p.title));
  const sections = splitSections(localised.text, source, target);
  for (const s of sections) for (const b of s.blocks) if (b.kind === 'meta' && redCats.size) b.start = dropRedCategories(b.source, target, redCats);
  const { rest } = splitTitle(source, page.title);
  let existing: string | null = null;
  if (page.qid) existing = (await sitelinks([page.qid], target.dbname)).get(page.qid) || null;
  let local = rest;
  if (!existing && opts.translateTitle && opts.engine !== 'none') local = (await translateTexts([rest], source.lang, target.lang, opts.engine))[0].replace(/[[\]{}|#<>]/g, '').trim() || rest;
  return {
    sourceTitle: page.title,
    sourceRevid: page.revid,
    qid: page.qid,
    ns: page.ns,
    existing,
    title: existing ? splitTitle(target, existing).rest : local,
    sections,
    changes: result.changes,
    missing: result.missing,
    redLinks: red.links,
    redPages: red.pages,
    params: localised.reports,
    wrappers,
    attribution: translationSource(target, source, page.title, page.revid),
  };
}

export function translationSource(target: SiteInfo, source: SiteInfo, title: string, revid: number): string {
  return `${sourceLink(target, source, title)} (oldid ${revid})`;
}

const NO_TRANSLATE = /^(?:name|image\d*|file|logo|image_?size|image_?upright|alt\d*|class|style|\w*style|\w*class|width|height|url|website|homepage|id|coordinates|coord|map|map_?image|signature|flag|seal|lat\w*|long\w*|isbn|doi|issn|pmid|date|access-?date|archive-?url|archive-?date|year|population\w*|area\w*|elevation\w*|postal_code|iso\w*|timezone\w*|utc_offset\w*)$/i;

type Slot = { kind: 'keep'; value: string } | { kind: 'link'; target: string; label: string | null; red: boolean };
interface Opts { from: string; to: string; engine: MtEngine; source: SiteInfo; target: SiteInfo; red: Map<string, RedMode>; ill: string | null; glossary: GlossaryEntry[] }

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function glossaryRe(term: string): RegExp {
  return new RegExp(`(^|[^\\p{L}\\p{N}])(${escapeRe(term)})(?=$|[^\\p{L}\\p{N}])`, 'giu');
}

export function applyGlossary(text: string, glossary: GlossaryEntry[], keep?: (value: string) => string): string {
  let out = text;
  for (const g of [...glossary].filter((x) => x.from.trim() && x.to.trim()).sort((a, b) => b.from.length - a.from.length)) {
    out = out.replace(glossaryRe(g.from.trim()), (m, pre: string) => pre + (keep ? keep(g.to.trim()) : g.to.trim()));
  }
  return out;
}

function protect(text: string, slots: Slot[], o: Opts): string {
  const keep = (v: string) => { slots.push({ kind: 'keep', value: v }); return `__T${slots.length - 1}__`; };
  let s = text.replace(/\[\[([^|\]]+)\]\](\p{Ll}+)/gu, '[[$1|$1$2]]');
  s = s.replace(/<!--[\s\S]*?-->/g, keep);
  s = s.replace(/<(ref|math|nowiki|syntaxhighlight|code|chem|score|timeline|gallery|pre)\b[^>]*\/>|<(ref|math|nowiki|syntaxhighlight|code|chem|score|timeline|gallery|pre)\b[^>]*>[\s\S]*?<\/\2\s*>/gi, keep);
  s = s.replace(/\{\{\{[^{}]*\}\}\}/g, keep);
  for (let i = 0; i < 6; i++) s = s.replace(/\{\{(?:[^{}]|\{(?!\{)|\}(?!\}))*\}\}/g, keep);
  s = s.replace(/\[(?:https?:)?\/\/[^\]\n]+\]/g, keep);
  s = s.replace(/\[\[([^\[\]|]+)(?:\|([^\[\]]*))?\]\]/g, (m, raw: string, label?: string) => {
    const t = raw.trim();
    const ns = nsOfLink(o.source, o.target, t);
    if (ns !== 0 || t.startsWith(':') || /^[a-z]{2,3}(?:-[a-z]+)*:/i.test(t) || t.startsWith('#')) return keep(m);
    slots.push({ kind: 'link', target: t, label: label !== undefined && label.trim() ? label.trim() : null, red: o.red.has(redKey(t)) });
    return `__T${slots.length - 1}__`;
  });
  s = applyGlossary(s, o.glossary, keep);
  s = s.replace(/<[^>]+>|&\w+;/g, keep);
  return s;
}

const SLOT_RE = /_{1,2}\s*T\s*(\d+)\s*_{1,2}/gi;

function unkeep(value: string, slots: Slot[]): string {
  let out = value;
  for (let i = 0; i < 8 && /__T\d+__/.test(out); i++) out = out.replace(/__T(\d+)__/g, (m, n: string) => { const s = slots[Number(n)]; return s && s.kind === 'keep' ? s.value : m; });
  return out;
}

function linkOut(slot: Extract<Slot, { kind: 'link' }>, label: string | null, targetName: string | null, o: Opts): string {
  const shown = (label ?? slot.label ?? targetName ?? slot.target).replace(/[[\]]/g, '').trim();
  if (!slot.red) return slot.label === null ? `[[${slot.target}]]` : `[[${slot.target}|${shown}]]`;
  const mode = o.red.get(redKey(slot.target)) || 'translate';
  const local = (targetName || slot.target).replace(/[[\]{}|#<>]/g, '').trim() || slot.target;
  if (mode === 'plain') return shown;
  if (mode === 'ill' && o.ill) {
    const lt = shown && shown !== local ? `|lt=${shown}` : '';
    return `{{${o.ill}|${local}|${o.from}|${slot.target.split('#')[0].trim()}${lt}}}`;
  }
  return shown === local ? `[[${local}]]` : `[[${local}|${shown}]]`;
}

function lineJob(line: string): { prefix: string; text: string; suffix: string } | null {
  const h = line.match(HEADING);
  if (h) return { prefix: `${h[1]} `, text: h[2], suffix: ` ${h[1]}` };
  const param = line.match(/^(\s*\|\s*([^=|{}[\]]+?)\s*=\s*)(.*)$/);
  if (param) return NO_TRANSLATE.test(param[2].trim().replace(/ /g, '_')) || !param[3].trim() ? null : { prefix: param[1], text: param[3], suffix: '' };
  if (/^\s*(\{\||\|-|\|\}|\|\+|!|\{\{[^}]*$|\}\})/.test(line)) return null;
  const cell = line.match(/^(\s*\|\s*)(.+)$/);
  if (cell) return { prefix: cell[1], text: cell[2], suffix: '' };
  const list = line.match(/^(\s*[*#:;]+\s*)(.+)$/);
  if (list) return { prefix: list[1], text: list[2], suffix: '' };
  return { prefix: line.match(/^\s*/)![0], text: line.trim(), suffix: '' };
}

export async function translateBlocks(blocks: string[], o: Opts): Promise<string[]> {
  const slots: Slot[] = [];
  const jobs: { block: number; line: number; prefix: string; suffix: string; text: string }[] = [];
  const split = blocks.map((b) => b.split('\n'));
  split.forEach((lines, bi) => lines.forEach((line, li) => {
    const j = lineJob(line);
    if (!j || !LETTERS.test(j.text)) return;
    const p = protect(j.text, slots, o);
    if (/\{\{|\}\}/.test(p)) return;
    jobs.push({ block: bi, line: li, prefix: j.prefix, suffix: j.suffix, text: p });
  }));
  const texts = jobs.map((j) => j.text);
  const ask = new Map<number, { label: number | null; target: number | null }>();
  slots.forEach((s, i) => {
    if (s.kind !== 'link') return;
    const label = s.label !== null && LETTERS.test(s.label) ? texts.push(protect(s.label, slots, { ...o, red: new Map() })) - 1 : null;
    const target = s.red ? texts.push(s.target.split('#')[0].trim()) - 1 : null;
    ask.set(i, { label, target });
  });
  const mtable = texts.map((t) => LETTERS.test(t.replace(/__T\d+__/g, '')));
  const want = texts.filter((_, i) => mtable[i]);
  const got = await translateTexts(want, o.from, o.to, o.engine);
  const done: string[] = [];
  let k = 0;
  texts.forEach((t, i) => { done.push(mtable[i] ? got[k++] ?? t : t); });
  const restore = (text: string, depth = 0): string => text.replace(SLOT_RE, (m, n: string) => {
    const slot = slots[Number(n)];
    if (!slot) return m;
    if (slot.kind === 'keep') return unkeep(slot.value, slots);
    const a = ask.get(Number(n));
    const label = a?.label != null && depth < 3 ? restore(done[a.label], depth + 1) : null;
    const target = a?.target != null ? done[a.target] : null;
    return linkOut(slot, label, target, o);
  });
  const out = split.map((l) => [...l]);
  for (const [i, j] of jobs.entries()) {
    const used = new Set([...j.text.matchAll(/__T(\d+)__/g)].map((m) => Number(m[1])));
    let t = done[i] || j.text;
    const seen = new Set([...t.matchAll(SLOT_RE)].map((m) => Number(m[1])));
    const lost = [...used].filter((n) => !seen.has(n) && slots[n]?.kind === 'keep');
    if (lost.length) t = `${t} ${lost.map((n) => `__T${n}__`).join('')}`;
    let line = j.prefix + restore(t).trim() + j.suffix;
    if (o.glossary.length) line = applyGlossary(line, o.glossary);
    out[j.block][j.line] = line;
  }
  return out.map((l) => l.join('\n'));
}

export function translateOptions(source: SiteInfo, target: SiteInfo, engine: MtEngine, extra: { red?: { title: string; mode: RedMode }[]; ill?: string | null; glossary?: GlossaryEntry[] }): Opts {
  const red = new Map<string, RedMode>();
  for (const r of extra.red || []) red.set(redKey(r.title), r.mode);
  return { from: source.lang, to: target.lang, engine, source, target, red, ill: extra.ill?.trim() || null, glossary: extra.glossary || [] };
}

export function changedShare(machine: string, final: string): number {
  const a = machine.split(/\s+/).filter(Boolean);
  const b = final.split(/\s+/).filter(Boolean);
  if (!a.length && !b.length) return 0;
  if (!a.length || !b.length) return 1;
  let prev = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    prev = cur;
  }
  return 1 - prev[b.length] / Math.max(a.length, b.length);
}

export function publishTitle(target: SiteInfo, where: 'main' | 'user' | 'draft', title: string, user: string | null): string {
  const t = title.replace(/_/g, ' ').trim();
  if (where === 'user') {
    if (!user) throw new WikiError('login', 'Log in first.');
    return `${fullTitle(target, 2, user)}/${t}`;
  }
  if (where === 'draft') {
    const space = [...target.namespaces.values()].find((n) => n.canonical === 'Draft');
    if (!space) throw new WikiError('nodraft', `${target.dbname} has no Draft namespace.`);
    return fullTitle(target, space.id, t);
  }
  return t;
}

