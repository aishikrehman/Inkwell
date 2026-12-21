import { config } from './config';
import { call, chunks, WikiError } from './http';
import { pmap } from './cache';
import { readPage } from './pages';
import { splitTitle, NS, type SiteInfo } from './sites';
import { templateData, templateTitle } from './templatedata';

export type InfoboxFormat = 'auto' | 'plain' | 'date' | 'item' | 'quantity' | 'image' | 'coord';
export const INFOBOX_FORMATS: InfoboxFormat[] = ['auto', 'plain', 'date', 'item', 'quantity', 'image', 'coord'];
export type InfoboxDateStyle = 'long' | 'iso' | 'year';

export interface InfoboxField {
  property: string;
  format: InfoboxFormat;
  max?: number;
  link?: boolean;
  unit?: boolean;
  style?: InfoboxDateStyle;
  template?: string;
}

export type InfoboxMapping = Record<string, Record<string, InfoboxField>>;

export interface InfoboxChange { param: string; from: string; to: string; property: string; template?: string; note?: string }
export interface InfoboxSkip { param: string; property: string; reason: 'filled' | 'novalue' | 'nolabel' | 'unsupported'; note?: string }
export type InfoboxStatus = 'ok' | 'nothing' | 'noinfobox' | 'noitem';

export interface InfoboxResult {
  status: InfoboxStatus;
  qid: string | null;
  template: string;
  mapped: string;
  changes: InfoboxChange[];
  skipped: InfoboxSkip[];
  text: string;
}

export interface InfoboxPageResult extends InfoboxResult { title: string; revid: number; oldText: string }

export interface InfoboxParamInfo { name: string; label: string; description: string; type: string; aliases: string[]; suggestion: InfoboxSuggestion | null }
export interface InfoboxSuggestion { property: string; format: InfoboxFormat; label: string; from: 'maps' | 'search' }
export interface InfoboxTemplateInfo { title: string; missing: boolean; source: 'templatedata' | 'wikitext' | 'none'; params: InfoboxParamInfo[] }

const PROP = /^P[1-9]\d{0,8}$/;
const QID = /^Q[1-9]\d{0,9}$/;
const MAX_TEMPLATES = 200;
const MAX_PARAMS = 300;

interface Span { key: string; pipe: number; vs: number; ve: number }
interface Tpl { start: number; end: number; raw: string; params: Span[] }

const stripComments = (s: string) => s.replace(/<!--[\s\S]*?(?:-->|$)/g, '');

function maskOf(text: string): Uint8Array {
  const m = new Uint8Array(text.length);
  const res = [/<!--[\s\S]*?(?:-->|$)/g, /<nowiki\b[^>]*>[\s\S]*?(?:<\/nowiki>|$)/gi, /<ref\b(?:[^>]*[^/>])?>[\s\S]*?(?:<\/ref\s*>|$)/gi, /<(math|pre|syntaxhighlight|source)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi];
  for (const re of res) for (const x of text.matchAll(re)) m.fill(1, x.index!, x.index! + x[0].length);
  return m;
}

function firstEquals(text: string, from: number, to: number, mask: Uint8Array): number {
  let t = 0;
  let l = 0;
  for (let j = from; j < to; j++) {
    if (mask[j]) continue;
    if (text.startsWith('{{', j)) { t++; j++; continue; }
    if (text.startsWith('}}', j)) { t--; j++; continue; }
    if (text.startsWith('[[', j)) { l++; j++; continue; }
    if (text.startsWith(']]', j)) { l--; j++; continue; }
    if (text[j] === '=' && t === 0 && l === 0) return j;
  }
  return -1;
}

function parseAt(text: string, start: number, mask: Uint8Array): Tpl | null {
  let t = 0;
  let l = 0;
  const pipes: number[] = [];
  let end = -1;
  for (let i = start; i < text.length; ) {
    if (mask[i]) { i++; continue; }
    if (text.startsWith('{{', i)) { t++; i += 2; continue; }
    if (text.startsWith('}}', i)) { t--; i += 2; if (t === 0) { end = i; break; } continue; }
    if (text.startsWith('[[', i)) { l++; i += 2; continue; }
    if (text.startsWith(']]', i) && l > 0) { l--; i += 2; continue; }
    if (text[i] === '|' && t === 1 && l === 0) pipes.push(i);
    i++;
  }
  if (end < 0) return null;
  const close = end - 2;
  const raw = stripComments(text.slice(start + 2, pipes[0] ?? close)).trim();
  const params: Span[] = [];
  pipes.forEach((p, k) => {
    const ve = pipes[k + 1] ?? close;
    const eq = firstEquals(text, p + 1, ve, mask);
    if (eq < 0) return;
    params.push({ key: stripComments(text.slice(p + 1, eq)).trim(), pipe: p, vs: eq + 1, ve });
  });
  return { start, end, raw, params };
}

function topTpls(text: string): Tpl[] {
  const mask = maskOf(text);
  const out: Tpl[] = [];
  for (let i = 0; i < text.length - 1; ) {
    if (!mask[i] && text.startsWith('{{', i) && text[i + 2] !== '{') {
      const tpl = parseAt(text, i, mask);
      if (!tpl) break;
      out.push(tpl);
      i = tpl.end;
    } else i++;
  }
  return out;
}

function plainName(raw: string): string {
  const n = stripComments(raw).replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  return n.charAt(0).toUpperCase() + n.slice(1);
}

function siteName(site: SiteInfo, raw: string): string {
  const n = plainName(raw);
  if (!n || n.startsWith(':') || n.includes('{') || n.includes('#')) return '';
  const { ns, rest } = splitTitle(site, n);
  const r = ns === NS.template ? rest : ns === 0 ? n : '';
  return r ? r.charAt(0).toUpperCase() + r.slice(1) : '';
}

const isEmpty = (text: string, p: Span) => !stripComments(text.slice(p.vs, p.ve)).trim();

export function normalizeInfoboxField(v: unknown): InfoboxField | null {
  if (typeof v === 'string') {
    const [p, f] = v.trim().split(/\s*[:/]\s*/);
    const property = (p || '').toUpperCase();
    if (!PROP.test(property)) return null;
    return { property, format: INFOBOX_FORMATS.includes(f as InfoboxFormat) ? (f as InfoboxFormat) : 'auto' };
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const property = typeof o.property === 'string' ? o.property.trim().toUpperCase() : '';
  if (!PROP.test(property)) return null;
  const out: InfoboxField = { property, format: INFOBOX_FORMATS.includes(o.format as InfoboxFormat) ? (o.format as InfoboxFormat) : 'auto' };
  const max = Number(o.max);
  if (Number.isFinite(max) && max >= 1) out.max = Math.min(20, Math.floor(max));
  if (o.link === false) out.link = false;
  if (o.unit === false) out.unit = false;
  if (o.style === 'iso' || o.style === 'year' || o.style === 'long') out.style = o.style;
  if (typeof o.template === 'string' && o.template.trim() && !/[{}|\[\]<>\n]/.test(o.template)) out.template = o.template.trim().slice(0, 100);
  return out;
}

export function normalizeInfoboxMapping(v: unknown): InfoboxMapping {
  const out: InfoboxMapping = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [name, params] of Object.entries(v as Record<string, unknown>).slice(0, MAX_TEMPLATES)) {
    const tpl = plainName(name);
    if (!tpl || tpl.length > 255 || !params || typeof params !== 'object' || Array.isArray(params)) continue;
    const fields: Record<string, InfoboxField> = {};
    for (const [param, f] of Object.entries(params as Record<string, unknown>).slice(0, MAX_PARAMS)) {
      const key = param.trim();
      if (!key || key.length > 100 || /[|{}=\n]/.test(key)) continue;
      const field = normalizeInfoboxField(f);
      if (field) fields[key] = field;
    }
    if (Object.keys(fields).length) out[tpl] = { ...(out[tpl] || {}), ...fields };
  }
  return out;
}

export function parseInfoboxMappingJson(text: string): InfoboxMapping {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new WikiError('badjson', 'The mapping page is not valid JSON.'); }
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const inner = o.templates && typeof o.templates === 'object' ? o.templates : o;
  return normalizeInfoboxMapping(inner);
}

function escapeValue(v: string): string {
  let out = '';
  let depth = 0;
  const s = v.replace(/\n+/g, ' ').trim();
  for (let i = 0; i < s.length; i++) {
    const two = s.slice(i, i + 2);
    if (two === '{{' || two === '[[') { depth++; out += two; i++; continue; }
    if ((two === '}}' || two === ']]') && depth > 0) { depth--; out += two; i++; continue; }
    out += s[i] === '|' && depth === 0 ? '{{!}}' : s[i];
  }
  return out;
}

export function fillInfobox(text: string, proposals: Pick<InfoboxChange, 'param' | 'to' | 'template'>[]): string {
  const tpls = topTpls(text);
  if (!tpls.length || !proposals.length) return text;
  const groups = new Map<string, typeof proposals>();
  for (const p of proposals) {
    if (!p.param.trim() || !p.to.trim()) continue;
    const k = p.template ? plainName(p.template) : '';
    groups.set(k, [...(groups.get(k) || []), p]);
  }
  const edits: { at: number; to: number; s: string }[] = [];
  const used = new Set<Tpl>();
  for (const [name, list] of groups) {
    const tpl = name
      ? tpls.find((x) => !used.has(x) && plainName(x.raw) === name)
      : tpls.find((x) => !used.has(x) && x.params.length);
    if (!tpl) continue;
    used.add(tpl);
    edits.push(...editsFor(text, tpl, list));
  }
  let out = text;
  for (const e of edits.sort((a, b) => b.at - a.at)) out = out.slice(0, e.at) + e.s + out.slice(e.to);
  return out;
}

function editsFor(text: string, tpl: Tpl, list: Pick<InfoboxChange, 'param' | 'to'>[]): { at: number; to: number; s: string }[] {
  const edits: { at: number; to: number; s: string }[] = [];
  const sample = tpl.params.find((p) => !isEmpty(text, p)) || tpl.params[0];
  const head = sample ? text.slice(sample.pipe, sample.vs) : '| x =';
  const pipeSp = /^\|[ \t]/.test(head) ? ' ' : '';
  const keyEnd = head.slice(0, -1);
  const width = /[ \t]{2,}$/.test(keyEnd) ? keyEnd.length : 0;
  const keySp = /[ \t]$/.test(keyEnd) ? ' ' : '';
  const eqSp = !sample || /^[ \t]/.test(text.slice(sample.vs, sample.ve)) ? ' ' : '';
  const added: string[] = [];
  const done = new Set<string>();
  for (const p of list) {
    const param = p.param.trim();
    if (done.has(param)) continue;
    done.add(param);
    const value = escapeValue(p.to);
    if (!value) continue;
    const present = tpl.params.filter((x) => x.key === param);
    if (present.some((x) => !isEmpty(text, x))) continue;
    const slot = present[present.length - 1];
    if (slot) {
      const raw = text.slice(slot.vs, slot.ve);
      const lead = raw.match(/^[ \t]*/)![0];
      const rest = raw.slice(lead.length);
      const trail = rest.match(/\s*$/)![0];
      const kept = rest.slice(0, rest.length - trail.length).trim();
      edits.push({ at: slot.vs + lead.length, to: slot.ve - trail.length, s: (lead ? '' : eqSp) + value + (kept ? ` ${kept}` : '') });
    } else {
      let key = `|${pipeSp}${param}`;
      key = width && key.length < width ? key.padEnd(width) : key + keySp;
      added.push(`${key}=${eqSp}${value}`);
    }
  }
  if (added.length) {
    const close = tpl.end - 2;
    if (text.slice(tpl.start, tpl.end).includes('\n')) {
      const lineStart = text.lastIndexOf('\n', close - 1) + 1;
      if (!text.slice(lineStart, close).trim()) edits.push({ at: lineStart, to: lineStart, s: added.map((l) => `${l}\n`).join('') });
      else edits.push({ at: close, to: close, s: `${added.map((l) => `\n${l}`).join('')}\n` });
    } else edits.push({ at: close, to: close, s: added.join(' ') });
  }
  return edits;
}

interface Snak { snaktype: string; datavalue?: { type: string; value: any } }
interface Claim { mainsnak: Snak; rank: string }
interface Labelled { label: string; sitelink: string }

function best(list: Claim[] | undefined): Claim[] {
  const ok = (list || []).filter((c) => c.rank !== 'deprecated' && c.mainsnak?.snaktype === 'value' && c.mainsnak.datavalue);
  const pref = ok.filter((c) => c.rank === 'preferred');
  return pref.length ? pref : ok;
}

function kindOf(field: InfoboxField, dv: { type: string; value: any }): InfoboxFormat {
  if (field.format !== 'auto') return field.format;
  switch (dv.type) {
    case 'wikibase-entityid': return 'item';
    case 'time': return 'date';
    case 'quantity': return 'quantity';
    case 'globecoordinate': return 'coord';
    default: return 'plain';
  }
}

function parseTime(v: any): { y: number; m: number; d: number; p: number; julian: boolean } | null {
  const m = String(v?.time || '').match(/^([+-])(\d+)-(\d\d)-(\d\d)/);
  if (!m || m[1] === '-') return null;
  return { y: Number(m[2]), m: Number(m[3]), d: Number(m[4]), p: Number(v.precision), julian: String(v.calendarmodel || '').endsWith('Q1985786') };
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

export function formatInfoboxDate(v: any, lang: string, style: InfoboxDateStyle = 'long'): string {
  const t = parseTime(v);
  if (!t || t.p < 9) return '';
  const p = style === 'year' ? 9 : t.p >= 11 && t.m && t.d ? 11 : t.p >= 10 && t.m ? 10 : 9;
  if (style === 'iso') return p === 11 ? `${pad(t.y, 4)}-${pad(t.m)}-${pad(t.d)}` : p === 10 ? `${pad(t.y, 4)}-${pad(t.m)}` : String(t.y);
  try {
    if (p === 11) return new Intl.DateTimeFormat(lang, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(Date.UTC(t.y, t.m - 1, t.d));
    if (p === 10) return new Intl.DateTimeFormat(lang, { year: 'numeric', month: 'long', timeZone: 'UTC' }).format(Date.UTC(t.y, t.m - 1, 1));
    return new Intl.NumberFormat(lang, { useGrouping: false }).format(t.y);
  } catch {
    return p === 11 ? `${pad(t.y, 4)}-${pad(t.m)}-${pad(t.d)}` : p === 10 ? `${pad(t.y, 4)}-${pad(t.m)}` : String(t.y);
  }
}

const amountOf = (v: any) => String(v?.amount ?? '').replace(/^\+/, '');
const unitOf = (v: any) => { const u = String(v?.unit || '1'); return u === '1' ? '' : u.split('/').pop() || ''; };
const round = (x: unknown) => String(Number(Number(x).toFixed(5)));

function oneValue(field: InfoboxField, claim: Claim, lang: string, labels: Map<string, Labelled>, list: Claim[]): { text: string; note?: string } {
  const dv = claim.mainsnak.datavalue!;
  const v = dv.value;
  const kind = kindOf(field, dv);
  const itemText = (id: string, link: boolean) => {
    const e = labels.get(id);
    const label = e?.label || (e?.sitelink ? e.sitelink.replace(/ \([^)]*\)$/, '') : '');
    if (!label) return { text: '', note: `${id}` };
    if (link && e?.sitelink) return { text: e.sitelink === label ? `[[${e.sitelink}]]` : `[[${e.sitelink}|${label}]]` };
    return { text: label };
  };
  switch (kind) {
    case 'item':
      if (dv.type !== 'wikibase-entityid' || !v?.id) return { text: '', note: 'unsupported' };
      return itemText(String(v.id), field.link !== false);
    case 'date': {
      if (dv.type !== 'time') return { text: '', note: 'unsupported' };
      const s = formatInfoboxDate(v, lang, field.style);
      return { text: s, note: s && parseTime(v)?.julian ? 'julian' : undefined };
    }
    case 'quantity': {
      if (dv.type !== 'quantity') return { text: '', note: 'unsupported' };
      const amount = amountOf(v);
      const unit = unitOf(v);
      if (!unit || field.unit === false) return { text: amount };
      const u = itemText(unit, false);
      return u.text ? { text: `${amount} ${u.text}` } : { text: '', note: unit };
    }
    case 'image':
      return dv.type === 'string' ? { text: String(v).replace(/^[^:]+:/, (m) => (/^(file|image)\s*:$/i.test(m) ? '' : m)) } : { text: '', note: 'unsupported' };
    case 'coord': {
      if (dv.type !== 'globecoordinate' || (v.globe && !String(v.globe).endsWith('/Q2'))) return { text: '', note: 'unsupported' };
      return { text: field.template ? `{{${field.template}|${round(v.latitude)}|${round(v.longitude)}}}` : `${round(v.latitude)}, ${round(v.longitude)}` };
    }
    default:
      switch (dv.type) {
        case 'string': return { text: String(v) };
        case 'monolingualtext': {
          const own = list.find((c) => c.mainsnak.datavalue?.value?.language === lang);
          return { text: String((own || claim).mainsnak.datavalue!.value.text || '') };
        }
        case 'wikibase-entityid': return itemText(String(v.id), false);
        case 'time': return { text: formatInfoboxDate(v, lang, 'iso') };
        case 'quantity': return { text: amountOf(v) };
        case 'globecoordinate': return { text: `${round(v.latitude)}, ${round(v.longitude)}` };
        default: return { text: '', note: 'unsupported' };
      }
  }
}

function idsNeeded(field: InfoboxField, list: Claim[]): string[] {
  const out: string[] = [];
  for (const c of list) {
    const dv = c.mainsnak.datavalue!;
    const kind = kindOf(field, dv);
    if (dv.type === 'wikibase-entityid' && dv.value?.id && (kind === 'item' || kind === 'plain')) out.push(String(dv.value.id));
    if (dv.type === 'quantity' && kind === 'quantity' && field.unit !== false && unitOf(dv.value)) out.push(unitOf(dv.value));
  }
  return out;
}

async function itemClaims(qid: string): Promise<Record<string, Claim[]>> {
  const d = await call(config.wikidataApi, { action: 'wbgetentities', ids: qid, props: 'claims' });
  const e = d.entities?.[qid];
  if (!e || e.missing !== undefined) throw new WikiError('noitem', `${qid} does not exist on Wikidata.`);
  return e.claims || {};
}

async function labelsOf(ids: string[], lang: string, dbname: string): Promise<Map<string, Labelled>> {
  const out = new Map<string, Labelled>();
  for (const part of chunks([...new Set(ids)].filter((x) => QID.test(x)), 50)) {
    const d = await call(config.wikidataApi, { action: 'wbgetentities', ids: part.join('|'), props: 'labels|sitelinks', languages: lang, sitefilter: dbname });
    for (const id of part) {
      const e = d.entities?.[id];
      out.set(id, { label: e?.labels?.[lang]?.value || '', sitelink: e?.sitelinks?.[dbname]?.title || '' });
    }
  }
  return out;
}

async function redirectFinals(site: SiteInfo, titles: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const part of chunks([...new Set(titles)], 50)) {
    const d = await call(site.api, { action: 'query', redirects: true, titles: part.join('|') });
    const follow = new Map<string, string>();
    for (const x of d.query?.normalized || []) follow.set(x.from, x.to);
    for (const x of d.query?.redirects || []) follow.set(x.from, x.to);
    for (const t of part) {
      let cur = t;
      for (let i = 0; i < 6 && follow.has(cur); i++) cur = follow.get(cur)!;
      out.set(t, cur);
    }
  }
  return out;
}

async function findInfobox(site: SiteInfo, tpls: Tpl[], mapping: InfoboxMapping): Promise<{ tpl: Tpl; key: string } | null> {
  const keys = new Map<string, string>();
  for (const k of Object.keys(mapping)) { const n = siteName(site, k); if (n) keys.set(n, k); }
  const named = tpls.map((t) => ({ t, n: siteName(site, t.raw) })).filter((x) => x.n);
  for (const x of named) if (keys.has(x.n)) return { tpl: x.t, key: keys.get(x.n)! };
  if (!named.length || !keys.size) return null;
  const pageTitles = named.slice(0, 100).map((x) => templateTitle(site, x.n));
  const keyTitles = [...keys.keys()].map((n) => templateTitle(site, n));
  const finals = await redirectFinals(site, [...pageTitles, ...keyTitles]);
  const byFinal = new Map<string, string>();
  [...keys.values()].forEach((k, i) => byFinal.set(finals.get(keyTitles[i]) || keyTitles[i], k));
  for (let i = 0; i < pageTitles.length; i++) {
    const k = byFinal.get(finals.get(pageTitles[i]) || pageTitles[i]);
    if (k) return { tpl: named[i].t, key: k };
  }
  return null;
}

async function aliasesOf(site: SiteInfo, name: string): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  try {
    const info = (await templateData(site, [name]))[name];
    for (const p of info?.params || []) {
      const group = [p.name, ...p.aliases];
      for (const n of group) out.set(n, group);
    }
  } catch {}
  return out;
}

async function qidOf(site: SiteInfo, title: string): Promise<string | null> {
  const d = await call(site.api, { action: 'query', prop: 'pageprops', ppprop: 'wikibase_item', titles: title });
  return d.query?.pages?.[0]?.pageprops?.wikibase_item || null;
}

export async function proposeInfobox(site: SiteInfo, title: string, text: string, mapping: InfoboxMapping, opts: { qid?: string | null } = {}): Promise<InfoboxResult> {
  const base: InfoboxResult = { status: 'noinfobox', qid: null, template: '', mapped: '', changes: [], skipped: [], text };
  const found = await findInfobox(site, topTpls(text), mapping);
  if (!found) return base;
  const { tpl, key } = found;
  base.template = plainName(tpl.raw);
  base.mapped = key;
  const qid = opts.qid !== undefined ? opts.qid : await qidOf(site, title);
  if (!qid || !QID.test(qid)) return { ...base, status: 'noitem' };
  base.qid = qid;
  const fields = mapping[key];
  const aliases = await aliasesOf(site, key);
  const wanted: { param: string; slot: string; field: InfoboxField; from: string }[] = [];
  const taken = new Set<string>();
  for (const [param, field] of Object.entries(fields)) {
    const names = aliases.get(param) || [param];
    const present = tpl.params.filter((p) => names.includes(p.key));
    const filled = present.find((p) => !isEmpty(text, p));
    if (filled) { base.skipped.push({ param, property: field.property, reason: 'filled' }); continue; }
    const slot = present.length ? present[present.length - 1].key : param;
    if (taken.has(slot)) continue;
    taken.add(slot);
    wanted.push({ param, slot, field, from: present.length ? text.slice(present[present.length - 1].vs, present[present.length - 1].ve).trim() : '' });
  }
  if (!wanted.length) return { ...base, status: 'nothing' };
  const claims = await itemClaims(qid);
  const picked = wanted.map((w) => ({ ...w, list: best(claims[w.field.property]).slice(0, w.field.max || 1), all: best(claims[w.field.property]) }));
  const labels = await labelsOf(picked.flatMap((w) => idsNeeded(w.field, w.list)), site.lang, site.dbname);
  for (const w of picked) {
    if (!w.list.length) { base.skipped.push({ param: w.slot, property: w.field.property, reason: 'novalue' }); continue; }
    const parts = w.list.map((c) => oneValue(w.field, c, site.lang, labels, w.all));
    const texts = parts.map((p) => p.text).filter(Boolean);
    if (!texts.length) {
      const unsupported = parts.every((p) => p.note === 'unsupported');
      base.skipped.push({ param: w.slot, property: w.field.property, reason: unsupported ? 'unsupported' : 'nolabel', note: parts.map((p) => p.note).filter((n) => n && n !== 'unsupported').join(', ') || undefined });
      continue;
    }
    const notes = parts.map((p) => p.note).filter((n): n is string => !!n && n !== 'unsupported');
    if (w.all.length > w.list.length) notes.push(`+${w.all.length - w.list.length}`);
    base.changes.push({ param: w.slot, from: w.from, to: texts.join(', '), property: w.field.property, template: base.template, ...(notes.length && { note: notes.join('; ') }) });
  }
  if (!base.changes.length) return { ...base, status: 'nothing' };
  return { ...base, status: 'ok', text: fillInfobox(text, base.changes) };
}

export async function proposeInfoboxPage(site: SiteInfo, title: string, mapping: InfoboxMapping): Promise<InfoboxPageResult> {
  const page = await readPage(site, title);
  if (!page) throw new WikiError('missingtitle', `${title} does not exist.`);
  const r = await proposeInfobox(site, page.title, page.text, mapping, { qid: page.qid });
  return { ...r, title: page.title, revid: page.revid, oldText: page.text };
}

export async function loadInfoboxMapping(site: SiteInfo, title: string): Promise<{ title: string; revid: number; mapping: InfoboxMapping }> {
  const page = await readPage(site, title, true);
  if (!page) throw new WikiError('missingtitle', `${title} does not exist.`);
  const mapping = parseInfoboxMappingJson(page.text);
  if (!Object.keys(mapping).length) throw new WikiError('emptymapping', `${page.title} has no usable mapping.`);
  return { title: page.title, revid: page.revid, mapping };
}

export function formatForDatatype(datatype: string | null | undefined, paramType = ''): InfoboxFormat {
  switch (datatype) {
    case 'wikibase-item': return 'item';
    case 'time': return 'date';
    case 'quantity': return 'quantity';
    case 'commonsMedia': return 'image';
    case 'globe-coordinate': return 'coord';
    case 'string': case 'external-id': case 'url': case 'monolingualtext': return 'plain';
    default: return paramType === 'wiki-file-name' ? 'image' : paramType === 'date' ? 'date' : 'auto';
  }
}

function mapsSuggestions(maps: unknown): Map<string, string> {
  const out = new Map<string, string>();
  if (!maps || typeof maps !== 'object') return out;
  for (const [name, m] of Object.entries(maps as Record<string, unknown>)) {
    if (!/wikidata/i.test(name) || !m || typeof m !== 'object') continue;
    for (const [a, b] of Object.entries(m as Record<string, unknown>)) {
      const vals = Array.isArray(b) ? b : [b];
      for (const x of vals) {
        if (typeof x !== 'string') continue;
        if (PROP.test(a.toUpperCase()) && !out.has(x)) out.set(x, a.toUpperCase());
        else if (PROP.test(x.toUpperCase()) && !out.has(a)) out.set(a, x.toUpperCase());
      }
    }
  }
  return out;
}

async function templateMaps(site: SiteInfo, name: string): Promise<Map<string, string>> {
  try {
    const d = await call(site.api, { action: 'templatedata', titles: templateTitle(site, name), redirects: true, lang: site.lang });
    const pages: any[] = Array.isArray(d.pages) ? d.pages : Object.values(d.pages || {});
    return mapsSuggestions(pages[0]?.maps);
  } catch {
    return new Map();
  }
}

async function searchProperty(text: string, lang: string): Promise<{ id: string; label: string } | null> {
  const q = text.replace(/_/g, ' ').trim();
  if (q.length < 2) return null;
  try {
    const d = await call(config.wikidataApi, { action: 'wbsearchentities', type: 'property', search: q, language: lang, uselang: lang, strictlanguage: true, limit: 1 });
    const hit = d.search?.[0];
    return hit && PROP.test(hit.id) ? { id: hit.id, label: String(hit.label || hit.match?.text || '') } : null;
  } catch {
    return null;
  }
}

export async function infoboxTemplateInfo(site: SiteInfo, name: string, opts: { suggest?: boolean } = {}): Promise<InfoboxTemplateInfo> {
  const info = (await templateData(site, [name]))[name];
  if (!info) throw new WikiError('missingtitle', `${name} was not found.`);
  const order = info.paramOrder.length ? info.paramOrder : info.params.map((p) => p.name);
  const byName = new Map(info.params.map((p) => [p.name, p]));
  const params: InfoboxParamInfo[] = order.map((n) => byName.get(n)).filter((p): p is NonNullable<typeof p> => !!p && !p.deprecated)
    .map((p) => ({ name: p.name, label: p.label, description: p.description, type: p.type, aliases: p.aliases, suggestion: null }));
  if (opts.suggest && params.length) {
    const maps = info.source === 'templatedata' ? await templateMaps(site, name) : new Map<string, string>();
    const found = await pmap(params.slice(0, 120), 4, async (p) => {
      const fromMap = maps.get(p.name) || p.aliases.map((a) => maps.get(a)).find(Boolean);
      if (fromMap) return { id: fromMap, label: '', from: 'maps' as const };
      const hit = (p.label && (await searchProperty(p.label, site.lang))) || (await searchProperty(p.name, site.lang));
      return hit ? { ...hit, from: 'search' as const } : null;
    });
    const types = await infoboxPropertyTypes(found.filter((x): x is NonNullable<typeof x> => !!x).map((x) => x.id)).catch(() => new Map<string, string | null>());
    found.forEach((x, i) => {
      if (x) params[i].suggestion = { property: x.id, label: x.label, from: x.from, format: formatForDatatype(types.get(x.id), params[i].type) };
    });
  }
  return { title: info.title, missing: info.missing, source: info.source, params };
}

const propTypeCache = new Map<string, string | null>();

async function infoboxPropertyTypes(ids: string[]): Promise<Map<string, string | null>> {
  const need = [...new Set(ids)].filter((p) => /^P\d+$/.test(p) && !propTypeCache.has(p));
  for (const part of chunks(need, 50)) {
    const d = await call(config.wikidataApi, { action: 'wbgetentities', ids: part.join('|'), props: 'datatype' });
    for (const p of part) {
      const e = d.entities?.[p];
      propTypeCache.set(p, e && e.missing === undefined && e.datatype ? String(e.datatype) : null);
    }
  }
  return new Map(ids.map((p) => [p, propTypeCache.get(p) ?? null]));
}
