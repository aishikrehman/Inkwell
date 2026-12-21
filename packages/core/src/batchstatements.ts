import { SITE_NAME } from '@wi/shared';
import { call, chunks, WikiError } from './http';
import { authedCall, csrfToken, type Token } from './auth';
import { config } from './config';

export type BsValue =
  | { type: 'entity'; id: string }
  | { type: 'string'; text: string }
  | { type: 'monolingual'; lang: string; text: string }
  | { type: 'quantity'; amount: string; tolerance?: string; unit?: string }
  | { type: 'time'; time: string; precision: number; julian?: boolean }
  | { type: 'globe'; lat: number; lon: number; precision: number }
  | { type: 'somevalue' }
  | { type: 'novalue' };

export interface BsSnak { property: string; value: BsValue; raw: string; loose?: boolean }
export type BsField = 'labels' | 'descriptions' | 'aliases' | 'sitelinks';

export type BsCommand =
  | { line: number; op: 'create'; comment?: string }
  | { line: number; op: 'term'; entity: string; field: BsField; lang: string; text: string; comment?: string }
  | { line: number; op: 'claim'; entity: string; remove: boolean; snak: BsSnak; qualifiers: BsSnak[]; references: BsSnak[][]; comment?: string };

export type BsEdit = Exclude<BsCommand, { op: 'create' }>;
export interface BsLineError { line: number; message: string }
export interface BsParsed { format: 'v1' | 'csv'; commands: BsCommand[]; errors: BsLineError[] }

export const BS_MAX_COMMANDS = 5000;
const ENTITY_BASE = 'http://www.wikidata.org/entity/';
const GREGORIAN = `${ENTITY_BASE}Q1985727`;
const JULIAN = `${ENTITY_BASE}Q1985786`;
const EARTH = `${ENTITY_BASE}Q2`;

const ENTITY_RE = /^(?:[QPL][1-9]\d*|L[1-9]\d*-[FS][1-9]\d*)$/;
const PROP_RE = /^P[1-9]\d*$/;
const LANG_RE = /^[a-z]{1,8}(?:-[a-z0-9]{1,8}){0,3}$/;
const SITE_RE = /^[a-z][a-z0-9_]*(?:wiki|wikivoyage|wikiquote|wikisource|wikibooks|wikinews|wikiversity|wiktionary)$|^(?:commons|meta|species|wikidata|mediawiki|outreach|incubator|wikimania|sources)wiki$/;
const NUM = '[+-]?\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?';
const QUANTITY_RE = new RegExp(`^(${NUM})(?:(?:~|±)(\\d+(?:\\.\\d+)?))?(?:U([1-9]\\d*))?$`);
const TIME_RE = /^([+-])(\d{1,16})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z(?:\/(\d{1,2}))?(?:\/([JG]))?$/;
const GLOBE_RE = /^@\s*([+-]?\d+(?:\.\d+)?)\s*[/,]\s*([+-]?\d+(?:\.\d+)?)$/;

export const isBsEntityId = (s: string) => ENTITY_RE.test(s);

export function entityKind(id: string): 'item' | 'property' | 'lexeme' | 'form' | 'sense' {
  if (/-F/.test(id)) return 'form';
  if (/-S/.test(id)) return 'sense';
  return id[0] === 'Q' ? 'item' : id[0] === 'P' ? 'property' : 'lexeme';
}

function decimals(s: string): number {
  const m = /\.(\d+)/.exec(s);
  return m ? m[1].length : 0;
}

export function normAmount(s: string): string {
  const raw = String(s).trim();
  if (/e/i.test(raw)) {
    const n = Number(raw);
    return Number.isFinite(n) ? normAmount(n.toFixed(Math.min(20, Math.max(0, decimals(n.toString()))))) : raw;
  }
  const m = /^([+-]?)0*(\d*)(?:\.(\d*?)0*)?$/.exec(raw);
  if (!m) return raw;
  const int = m[2] || '0';
  const frac = m[3] || '';
  const zero = /^0*$/.test(int + frac);
  return `${zero || m[1] !== '-' ? '+' : '-'}${int}${frac ? `.${frac}` : ''}`;
}

function shift(amount: string, by: string, sign: 1 | -1): string {
  const d = Math.max(decimals(amount), decimals(by));
  return normAmount((Number(amount) + sign * Number(by)).toFixed(d));
}

export function normTime(time: string, precision: number): string {
  const m = TIME_RE.exec(time);
  if (!m) return time;
  const year = m[2].replace(/^0+(?=\d)/, '').padStart(4, '0');
  const month = precision <= 9 ? '00' : m[3];
  const day = precision <= 10 ? '00' : m[4];
  const clock = precision <= 11 ? '00:00:00' : `${m[5]}:${m[6]}:${m[7]}`;
  const sign = /^0+$/.test(year) ? '+' : m[1];
  return `${sign}${year}-${month}-${day}T${clock}Z`;
}

export function parseBsValue(raw: string): BsValue | null {
  const s = raw.trim();
  if (!s) return null;
  if (s === 'somevalue') return { type: 'somevalue' };
  if (s === 'novalue') return { type: 'novalue' };
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) return { type: 'string', text: s.slice(1, -1) };
  const mono = /^([a-z]{1,8}(?:-[a-z0-9]{1,8}){0,3}):"(.*)"$/s.exec(s);
  if (mono) return { type: 'monolingual', lang: mono[1], text: mono[2] };
  const up = s.toUpperCase();
  if (ENTITY_RE.test(up) && /^[QPL]/i.test(s)) return { type: 'entity', id: up };
  const t = TIME_RE.exec(s);
  if (t) {
    const month = Number(t[3]);
    const day = Number(t[4]);
    if (month > 12 || day > 31) return null;
    const precision = t[8] !== undefined ? Number(t[8]) : day ? 11 : month ? 10 : 9;
    if (precision > 14) return null;
    return { type: 'time', time: normTime(s.replace(/\/.*$/, ''), precision), precision, ...(t[9] === 'J' && { julian: true }) };
  }
  const g = GLOBE_RE.exec(s);
  if (g) {
    const lat = Number(g[1]);
    const lon = Number(g[2]);
    if (Math.abs(lat) > 90 || Math.abs(lon) > 360) return null;
    const d = Math.max(decimals(g[1]), decimals(g[2]));
    return { type: 'globe', lat, lon, precision: d ? Number(`1e-${Math.min(d, 9)}`) : 1 };
  }
  const q = QUANTITY_RE.exec(s);
  if (q) return { type: 'quantity', amount: normAmount(q[1]), ...(q[2] && { tolerance: q[2] }), ...(q[3] && { unit: `Q${q[3]}` }) };
  return null;
}

export function bsValueToText(v: BsValue): string {
  switch (v.type) {
    case 'entity': return v.id;
    case 'string': return `"${v.text}"`;
    case 'monolingual': return `${v.lang}:"${v.text}"`;
    case 'quantity': return `${v.amount}${v.tolerance ? `~${v.tolerance}` : ''}${v.unit ? `U${v.unit.slice(1)}` : ''}`;
    case 'time': return `${v.time}/${v.precision}${v.julian ? '/J' : ''}`;
    case 'globe': return `@${v.lat}/${v.lon}`;
    default: return v.type;
  }
}

function splitOutside(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') quoted = !quoted;
    if (!quoted && line.startsWith(sep, i)) {
      out.push(cur);
      cur = '';
      i += sep.length - 1;
      continue;
    }
    cur += c;
  }
  out.push(cur);
  return out;
}

function takeComment(line: string): { body: string; comment?: string } {
  const m = /\/\*(.*?)\*\/\s*$/.exec(line);
  if (!m) return { body: line };
  const before = line.slice(0, m.index);
  if ((before.match(/"/g) || []).length % 2) return { body: line };
  const comment = m[1].trim();
  return { body: before, ...(comment && { comment }) };
}

function termOf(code: string): { field: BsField; lang: string } | null {
  const m = /^([LDAS])([a-z][a-z0-9_-]*)$/.exec(code);
  if (!m) return null;
  if (m[1] === 'S') return SITE_RE.test(m[2]) ? { field: 'sitelinks', lang: m[2] } : null;
  if (!LANG_RE.test(m[2])) return null;
  return { field: m[1] === 'L' ? 'labels' : m[1] === 'D' ? 'descriptions' : 'aliases', lang: m[2] };
}

function termText(raw: string, loose: boolean): string | null {
  const s = raw.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) return s.slice(1, -1).trim();
  return loose ? s : null;
}

function entityRef(token: string): string | null {
  const s = token.trim();
  if (s === 'LAST') return 'LAST';
  const up = s.toUpperCase();
  return ENTITY_RE.test(up) ? up : null;
}

function snakOf(prop: string, raw: string, loose: boolean): BsSnak | string {
  if (raw.trim() === 'LAST') return 'LAST cannot be used as a value; save the new item first and use its id.';
  const value = parseBsValue(raw);
  if (!value) {
    if (loose && raw.trim()) return { property: prop, value: { type: 'string', text: raw.trim() }, raw: raw.trim(), loose: true };
    return `Cannot read the value “${raw.trim()}”.`;
  }
  return { property: prop, value, raw: raw.trim(), ...(loose && { loose: true }) };
}

function parseV1Line(tokens: string[], line: number, comment: string | undefined, out: BsParsed): void {
  const err = (message: string) => { out.errors.push({ line, message }); };
  const head = tokens[0];
  const keyword = head.toUpperCase();
  if (keyword === 'CREATE' && tokens.length === 1) { out.commands.push({ line, op: 'create', ...(comment && { comment }) }); return; }
  if (keyword === 'MERGE') return err('MERGE is not supported here. Use the Wikidata merge tool (/tool/wdmerge).');
  const remove = head.startsWith('-');
  const entity = entityRef(remove ? head.slice(1) : head);
  if (!entity) return err(`“${head}” is not an entity id, LAST or CREATE.`);
  if (tokens.length < 3) return err('A line needs an entity, a property or term code, and a value.');
  const code = tokens[1].trim();
  const term = termOf(code);
  if (term) {
    if (remove) return err('Removing terms is not supported.');
    if (tokens.length > 3) return err('A term line takes exactly one value.');
    const text = termText(tokens[2], false);
    if (text === null) return err('Put the term value in double quotes.');
    if (!text) return err('The term value is empty.');
    out.commands.push({ line, op: 'term', entity, field: term.field, lang: term.lang, text, ...(comment && { comment }) });
    return;
  }
  const prop = code.toUpperCase();
  if (!PROP_RE.test(prop)) return err(`“${code}” is not a property or a term code (Len, Den, Aen, Senwiki).`);
  const main = snakOf(prop, tokens[2], false);
  if (typeof main === 'string') return err(main);
  const rest = tokens.slice(3);
  if (rest.length % 2) return err('Qualifiers and references come in pairs of property and value.');
  if (remove && rest.length) return err('A removal line takes no qualifiers or references.');
  const qualifiers: BsSnak[] = [];
  const references: BsSnak[][] = [];
  let ref: BsSnak[] | null = null;
  for (let i = 0; i < rest.length; i += 2) {
    const k = rest[i].trim();
    const m = /^(!?)([PS])([1-9]\d*)$/i.exec(k);
    if (!m) return err(`“${k}” is not a qualifier (Pxxx) or reference (Sxxx) property.`);
    const snak = snakOf(`P${m[3]}`, rest[i + 1], false);
    if (typeof snak === 'string') return err(snak);
    if (m[2].toUpperCase() === 'P' && !m[1]) { qualifiers.push(snak); continue; }
    if (m[2].toUpperCase() === 'P') return err(`“${k}” is not valid.`);
    if (!ref || m[1]) { ref = []; references.push(ref); }
    ref.push(snak);
  }
  out.commands.push({ line, op: 'claim', entity, remove, snak: main, qualifiers, references, ...(comment && { comment }) });
}

function parseCsvRecords(text: string): { line: number; cells: string[] }[] {
  const out: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cur = '';
  let quoted = false;
  let line = 1;
  let start = 1;
  let any = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else { if (c === '\n') line++; cur += c; }
      continue;
    }
    if (c === '"' && !cur.trim()) { quoted = true; cur = ''; any = true; continue; }
    if (c === ',') { cells.push(cur); cur = ''; any = true; continue; }
    if (c === '\r') continue;
    if (c === '\n') {
      cells.push(cur);
      if (any || cur.trim()) out.push({ line: start, cells });
      cells = []; cur = ''; any = false; line++; start = line;
      continue;
    }
    cur += c;
    any = true;
  }
  cells.push(cur);
  if (any || cur.trim()) out.push({ line: start, cells });
  return out;
}

type CsvCol =
  | { kind: 'qid' } | { kind: 'skip' }
  | { kind: 'term'; field: BsField; lang: string }
  | { kind: 'prop'; prop: string; index: number }
  | { kind: 'qual'; prop: string; owner: number }
  | { kind: 'ref'; prop: string; owner: number };

function parseCsv(text: string, out: BsParsed): void {
  const records = parseCsvRecords(text);
  if (!records.length) return;
  const header = records[0];
  const cols: CsvCol[] = [];
  let lastProp = -1;
  for (const [i, rawName] of header.cells.entries()) {
    const name = rawName.trim();
    if (i === 0) { cols.push({ kind: 'qid' }); continue; }
    if (!name || name.startsWith('#')) { cols.push({ kind: 'skip' }); continue; }
    const term = termOf(name);
    if (term) { cols.push({ kind: 'term', ...term }); continue; }
    if (PROP_RE.test(name.toUpperCase())) { lastProp = i; cols.push({ kind: 'prop', prop: name.toUpperCase(), index: i }); continue; }
    const q = /^qal([1-9]\d*)$/i.exec(name);
    const r = /^[Ss]([1-9]\d*)$/.exec(name);
    if ((q || r) && lastProp < 0) { out.errors.push({ line: header.line, message: `Column “${name}” comes before any property column.` }); cols.push({ kind: 'skip' }); continue; }
    if (q) { cols.push({ kind: 'qual', prop: `P${q[1]}`, owner: lastProp }); continue; }
    if (r) { cols.push({ kind: 'ref', prop: `P${r[1]}`, owner: lastProp }); continue; }
    out.errors.push({ line: header.line, message: `Unknown column “${name}”.` });
    cols.push({ kind: 'skip' });
  }
  for (const rec of records.slice(1)) {
    const { line } = rec;
    const qid = (rec.cells[0] || '').trim();
    let entity: string;
    if (!qid) { out.commands.push({ line, op: 'create' }); entity = 'LAST'; }
    else {
      const e = entityRef(qid);
      if (!e) { out.errors.push({ line, message: `“${qid}” is not an entity id.` }); continue; }
      entity = e;
    }
    let bad = false;
    const claims = new Map<number, Extract<BsCommand, { op: 'claim' }>>();
    for (const [i, col] of cols.entries()) {
      const cell = (rec.cells[i] || '').trim();
      if (!cell || col.kind === 'qid' || col.kind === 'skip') continue;
      if (col.kind === 'term') {
        const text = termText(cell, true);
        if (text) out.commands.push({ line, op: 'term', entity, field: col.field, lang: col.lang, text });
        continue;
      }
      if (col.kind === 'prop') {
        const snak = snakOf(col.prop, cell, true);
        if (typeof snak === 'string') { out.errors.push({ line, message: `${col.prop}: ${snak}` }); bad = true; continue; }
        const cmd = { line, op: 'claim' as const, entity, remove: false, snak, qualifiers: [], references: [] };
        claims.set(col.index, cmd);
        out.commands.push(cmd);
        continue;
      }
      const owner = claims.get(col.owner);
      if (!owner) { if (!bad) out.errors.push({ line, message: `${col.prop}: a qualifier or reference without a main value.` }); continue; }
      const snak = snakOf(col.prop, cell, true);
      if (typeof snak === 'string') { out.errors.push({ line, message: `${col.prop}: ${snak}` }); continue; }
      if (col.kind === 'qual') owner.qualifiers.push(snak);
      else {
        if (!owner.references.length) owner.references.push([]);
        owner.references[0].push(snak);
      }
    }
  }
}

export function parseBatch(text: string): BsParsed {
  const src = String(text || '').replace(/^\uFEFF/, '');
  const first = src.split(/\r?\n/).find((l) => l.trim()) || '';
  const out: BsParsed = { format: 'v1', commands: [], errors: [] };
  if (/^\s*"?qid"?\s*(,|$)/i.test(first)) {
    out.format = 'csv';
    parseCsv(src, out);
  } else {
    const physical = src.split(/\r?\n/);
    const noTabs = !src.includes('\t');
    for (const [i, raw] of physical.entries()) {
      const pieces = noTabs && raw.includes('||') ? splitOutside(raw, '||') : [raw];
      for (const piece of pieces) {
        const { body, comment } = takeComment(piece);
        if (!body.trim()) continue;
        const sep = body.includes('\t') ? '\t' : '|';
        const tokens = splitOutside(body.trim(), sep).map((x) => x.trim());
        while (tokens.length > 1 && !tokens[tokens.length - 1]) tokens.pop();
        parseV1Line(tokens, i + 1, comment, out);
      }
    }
  }
  if (out.commands.length > BS_MAX_COMMANDS) {
    out.errors.push({ line: out.commands[BS_MAX_COMMANDS].line, message: `At most ${BS_MAX_COMMANDS} commands are read in one batch.` });
    out.commands = out.commands.slice(0, BS_MAX_COMMANDS);
  }
  return out;
}

export function commandToV1(c: BsCommand, entity?: string): string {
  if (c.op === 'create') return 'CREATE';
  const e = entity ?? c.entity;
  const note = c.comment ? ` /* ${c.comment} */` : '';
  if (c.op === 'term') {
    const code = c.field === 'sitelinks' ? `S${c.lang}` : `${c.field[0].toUpperCase()}${c.lang}`;
    return `${e}\t${code}\t"${c.text}"${note}`;
  }
  const parts = [`${c.remove ? '-' : ''}${e}`, c.snak.property, bsValueToText(c.snak.value)];
  for (const q of c.qualifiers) parts.push(q.property, bsValueToText(q.value));
  for (const ref of c.references) {
    ref.forEach((s, i) => parts.push(`${i === 0 && ref !== c.references[0] ? '!' : ''}S${s.property.slice(1)}`, bsValueToText(s.value)));
  }
  return parts.join('\t') + note;
}

export function batchToV1(commands: BsCommand[]): string {
  return commands.map((c) => commandToV1(c)).join('\n');
}

const STRINGY = new Set(['string', 'external-id', 'url', 'commonsMedia', 'math', 'geo-shape', 'tabular-data', 'musical-notation', 'localMedia']);
const ENTITY_TYPES: Record<string, RegExp> = {
  'wikibase-item': /^Q\d+$/,
  'wikibase-property': /^P\d+$/,
  'wikibase-lexeme': /^L\d+$/,
  'wikibase-form': /^L\d+-F\d+$/,
  'wikibase-sense': /^L\d+-S\d+$/,
};

export function fitSnak(snak: BsSnak, datatype: string | null | undefined): BsSnak | string {
  if (!datatype) return `${snak.property} does not exist on Wikidata.`;
  const v = snak.value;
  if (v.type === 'somevalue' || v.type === 'novalue') return snak;
  const want = (name: string) => `${snak.property} needs ${name} (datatype ${datatype}); “${snak.raw}” does not fit.`;
  if (STRINGY.has(datatype)) {
    if (v.type === 'string') return v.text.trim() ? snak : `${snak.property}: the value is empty.`;
    return want('a string in double quotes');
  }
  if (ENTITY_TYPES[datatype]) return v.type === 'entity' && ENTITY_TYPES[datatype].test(v.id) ? snak : want('an entity id');
  if (datatype === 'monolingualtext') return v.type === 'monolingual' && v.text.trim() ? snak : want('lang:"text"');
  if (datatype === 'quantity') return v.type === 'quantity' ? snak : want('a number');
  if (datatype === 'time') return v.type === 'time' ? snak : want('a time like +1967-01-17T00:00:00Z/11');
  if (datatype === 'globe-coordinate') return v.type === 'globe' ? snak : want('coordinates like @43.26/-2.93');
  return `${snak.property} has datatype ${datatype}, which this tool cannot write.`;
}

export function propertiesOf(commands: BsCommand[]): string[] {
  const out = new Set<string>();
  for (const c of commands) {
    if (c.op !== 'claim') continue;
    out.add(c.snak.property);
    c.qualifiers.forEach((q) => out.add(q.property));
    c.references.forEach((r) => r.forEach((s) => out.add(s.property)));
  }
  return [...out];
}

export function checkDatatypes(parsed: BsParsed, types: Map<string, string | null>): BsParsed {
  const commands: BsCommand[] = [];
  const errors = [...parsed.errors];
  for (const c of parsed.commands) {
    if (c.op !== 'claim') { commands.push(c); continue; }
    const fix = (s: BsSnak): BsSnak | string => {
      const dt = types.get(s.property);
      if (s.loose && dt && !STRINGY.has(dt) && s.value.type === 'string') return `${s.property}: cannot read the value “${s.raw}”.`;
      if (s.loose && dt && STRINGY.has(dt) && s.value.type !== 'string' && s.value.type !== 'somevalue' && s.value.type !== 'novalue') {
        return fitSnak({ ...s, value: { type: 'string', text: s.raw } }, dt);
      }
      return fitSnak(s, dt);
    };
    const snak = fix(c.snak);
    const qualifiers = c.qualifiers.map(fix);
    const references = c.references.map((r) => r.map(fix));
    const problem = [snak, ...qualifiers, ...references.flat()].find((x): x is string => typeof x === 'string');
    if (problem) { errors.push({ line: c.line, message: problem }); continue; }
    commands.push({ ...c, snak: snak as BsSnak, qualifiers: qualifiers as BsSnak[], references: references as BsSnak[][] });
  }
  errors.sort((a, b) => a.line - b.line);
  return { format: parsed.format, commands, errors };
}

const typeCache = new Map<string, string | null>();

export async function propertyTypes(ids: string[]): Promise<Map<string, string | null>> {
  const need = [...new Set(ids)].filter((p) => PROP_RE.test(p) && !typeCache.has(p));
  for (const part of chunks(need, 50)) {
    const d = await call(config.wikidataApi, { action: 'wbgetentities', ids: part.join('|'), props: 'datatype' });
    for (const p of part) {
      const e = d.entities?.[p];
      typeCache.set(p, e && e.missing === undefined && e.datatype ? String(e.datatype) : null);
    }
  }
  return new Map(ids.map((p) => [p, typeCache.get(p) ?? null]));
}

export function clearPropertyTypeCache(): void { typeCache.clear(); }

export interface BsGroup { key: string; id: string | null; commands: BsEdit[]; comments: string[] }

export function groupCommands(commands: BsCommand[]): { groups: BsGroup[]; errors: BsLineError[] } {
  const groups = new Map<string, BsGroup>();
  const errors: BsLineError[] = [];
  let lastKey: string | null = null;
  let created = 0;
  for (const c of commands) {
    if (c.op === 'create') {
      lastKey = `new${++created}`;
      groups.set(lastKey, { key: lastKey, id: null, commands: [], comments: c.comment ? [c.comment] : [] });
      continue;
    }
    let key = c.entity;
    if (c.entity === 'LAST') {
      if (!lastKey) { errors.push({ line: c.line, message: 'LAST is used before any CREATE.' }); continue; }
      key = lastKey;
    }
    let g = groups.get(key);
    if (!g) { g = { key, id: key, commands: [], comments: [] }; groups.set(key, g); }
    g.commands.push(c);
    if (c.comment && !g.comments.includes(c.comment)) g.comments.push(c.comment);
  }
  return { groups: [...groups.values()], errors };
}

export interface WbSnak { snaktype: string; property: string; datavalue?: { type: string; value: any }; hash?: string }
export interface WbClaim { id?: string; type?: string; rank?: string; mainsnak: WbSnak; qualifiers?: Record<string, WbSnak[]>; 'qualifiers-order'?: string[]; references?: { hash?: string; snaks: Record<string, WbSnak[]>; 'snaks-order'?: string[] }[] }

export interface BsEntityState {
  id: string;
  revid: number;
  kind: 'item' | 'property' | 'lexeme' | 'form' | 'sense';
  missing?: boolean;
  redirectedFrom?: string;
  labels: Record<string, string>;
  descriptions: Record<string, string>;
  aliases: Record<string, string[]>;
  sitelinks: Record<string, string>;
  claims: Record<string, WbClaim[]>;
}

export async function loadEntityStates(ids: string[]): Promise<Map<string, BsEntityState>> {
  const out = new Map<string, BsEntityState>();
  for (const part of chunks([...new Set(ids)], 50)) {
    const d = await call(config.wikidataApi, { action: 'wbgetentities', ids: part.join('|'), props: 'info|labels|descriptions|aliases|sitelinks|claims' });
    const redirect = new Map<string, string>();
    for (const e of Object.values<any>(d.entities || {})) if (e?.redirects?.from) redirect.set(e.redirects.from, e.id);
    for (const id of part) {
      const e = d.entities?.[id] || (redirect.has(id) ? d.entities?.[redirect.get(id)!] : undefined);
      const kind = entityKind(id);
      if (!e || e.missing !== undefined) {
        out.set(id, { id, revid: 0, kind, missing: true, labels: {}, descriptions: {}, aliases: {}, sitelinks: {}, claims: {} });
        continue;
      }
      const pick = (o: Record<string, { value: string }> | undefined) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, v.value]));
      const aliases: Record<string, string[]> = {};
      for (const [k, list] of Object.entries<{ value: string }[]>(e.aliases || {})) aliases[k] = list.map((a) => a.value);
      const sitelinks: Record<string, string> = {};
      for (const [k, v] of Object.entries<{ title: string }>(e.sitelinks || {})) sitelinks[k] = v.title;
      out.set(id, {
        id: e.id || id,
        revid: e.lastrevid || 0,
        kind,
        ...(e.id && e.id !== id && { redirectedFrom: id }),
        labels: pick(e.labels),
        descriptions: pick(e.descriptions),
        aliases,
        sitelinks,
        claims: e.claims || e.statements || {},
      });
    }
  }
  return out;
}

export function toWbSnak(s: BsSnak): WbSnak {
  const v = s.value;
  const p = s.property;
  switch (v.type) {
    case 'somevalue':
    case 'novalue':
      return { snaktype: v.type, property: p };
    case 'entity':
      return { snaktype: 'value', property: p, datavalue: { type: 'wikibase-entityid', value: { 'entity-type': entityKind(v.id), id: v.id } } };
    case 'string':
      return { snaktype: 'value', property: p, datavalue: { type: 'string', value: v.text } };
    case 'monolingual':
      return { snaktype: 'value', property: p, datavalue: { type: 'monolingualtext', value: { language: v.lang, text: v.text } } };
    case 'quantity': {
      const value: Record<string, string> = { amount: normAmount(v.amount), unit: v.unit ? ENTITY_BASE + v.unit : '1' };
      if (v.tolerance) { value.upperBound = shift(v.amount, v.tolerance, 1); value.lowerBound = shift(v.amount, v.tolerance, -1); }
      return { snaktype: 'value', property: p, datavalue: { type: 'quantity', value } };
    }
    case 'time':
      return { snaktype: 'value', property: p, datavalue: { type: 'time', value: { time: normTime(v.time, v.precision), timezone: 0, before: 0, after: 0, precision: v.precision, calendarmodel: v.julian ? JULIAN : GREGORIAN } } };
    case 'globe':
      return { snaktype: 'value', property: p, datavalue: { type: 'globecoordinate', value: { latitude: v.lat, longitude: v.lon, altitude: null, precision: v.precision, globe: EARTH } } };
  }
}

const tail = (uri: unknown) => String(uri || '').replace(/^.*\/entity\//, '');

export function snakKey(s: WbSnak): string {
  if (s.snaktype !== 'value' || !s.datavalue) return `${s.property}|${s.snaktype}`;
  const { type, value } = s.datavalue;
  switch (type) {
    case 'wikibase-entityid': {
      const id = value.id || `${({ item: 'Q', property: 'P', lexeme: 'L' } as Record<string, string>)[value['entity-type']] || '?'}${value['numeric-id']}`;
      return `${s.property}|e|${id}`;
    }
    case 'string': return `${s.property}|s|${value}`;
    case 'monolingualtext': return `${s.property}|m|${value.language}|${value.text}`;
    case 'quantity': return `${s.property}|q|${normAmount(value.amount)}|${value.unit === '1' ? '' : tail(value.unit)}`;
    case 'time': return `${s.property}|t|${normTime(value.time, value.precision)}|${value.precision}|${tail(value.calendarmodel)}`;
    case 'globecoordinate': return `${s.property}|g|${Number(value.latitude).toFixed(6)}|${Number(value.longitude).toFixed(6)}`;
    default: return `${s.property}|${type}|${JSON.stringify(value)}`;
  }
}

export type BsStatus = 'new' | 'update' | 'present' | 'remove' | 'absent' | 'error';
export interface BsRow { line: number; status: BsStatus; message?: string; command: BsEdit; v1: string }
export interface BsEditData {
  labels?: Record<string, { language: string; value: string }>;
  descriptions?: Record<string, { language: string; value: string }>;
  aliases?: { language: string; value: string; add: '' }[];
  sitelinks?: Record<string, { site: string; title: string }>;
  claims?: (WbClaim | { id: string; remove: '' })[];
}
export interface BsPlan {
  key: string;
  id: string | null;
  create: boolean;
  revid: number;
  kind: BsEntityState['kind'];
  missing?: boolean;
  redirectedFrom?: string;
  rows: BsRow[];
  data: BsEditData;
  changes: number;
  comments: string[];
  v1: string;
}

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

function refHas(existing: { snaks: Record<string, WbSnak[]> }, want: WbSnak[]): boolean {
  const keys = new Set(Object.values(existing.snaks || {}).flat().map(snakKey));
  return want.every((s) => keys.has(snakKey(s)));
}

export function planGroup(g: BsGroup, state: BsEntityState | null): BsPlan {
  const create = g.id === null;
  const kind = state?.kind ?? 'item';
  const plan: BsPlan = {
    key: g.key, id: state?.id ?? g.id, create, revid: state?.revid ?? 0, kind, rows: [], data: {}, changes: create ? 1 : 0, comments: g.comments, v1: '',
    ...(state?.missing && { missing: true }), ...(state?.redirectedFrom && { redirectedFrom: state.redirectedFrom }),
  };
  const valid: BsEdit[] = [];
  const row = (c: BsEdit, status: BsStatus, message?: string) => {
    plan.rows.push({ line: c.line, status, ...(message && { message }), command: c, v1: commandToV1(c, create ? 'LAST' : undefined) });
    if (status !== 'error') valid.push(c);
    if (status === 'new' || status === 'update' || status === 'remove') plan.changes++;
  };
  if (!create && (!state || state.missing)) {
    for (const c of g.commands) row(c, 'error', `${g.id} was not found on Wikidata.`);
    plan.v1 = '';
    return plan;
  }
  const labels = { ...(state?.labels || {}) };
  const descriptions = { ...(state?.descriptions || {}) };
  const aliases: Record<string, string[]> = clone(state?.aliases || {});
  const sitelinks = { ...(state?.sitelinks || {}) };
  const claims: Record<string, WbClaim[]> = clone(state?.claims || {});
  const touched = new Set<WbClaim>();
  const added: WbClaim[] = [];
  const removed = new Set<string>();

  for (const c of g.commands) {
    if (c.op === 'term') {
      if (c.field === 'sitelinks' && kind !== 'item') { row(c, 'error', 'Only items have sitelinks.'); continue; }
      if (c.field !== 'sitelinks' && (kind === 'lexeme' || kind === 'form' || kind === 'sense')) { row(c, 'error', 'Lexemes, forms and senses have no labels, descriptions or aliases.'); continue; }
      if (c.text.length > 250 && c.field !== 'sitelinks') { row(c, 'error', 'At most 250 characters.'); continue; }
      if (c.field === 'aliases') {
        const list = (aliases[c.lang] ||= []);
        if (list.includes(c.text) || labels[c.lang] === c.text) { row(c, 'present'); continue; }
        list.push(c.text);
        (plan.data.aliases ||= []).push({ language: c.lang, value: c.text, add: '' });
        row(c, 'new');
        continue;
      }
      if (c.field === 'sitelinks') {
        if (sitelinks[c.lang] === c.text) { row(c, 'present'); continue; }
        const had = sitelinks[c.lang];
        sitelinks[c.lang] = c.text;
        (plan.data.sitelinks ||= {})[c.lang] = { site: c.lang, title: c.text };
        row(c, had ? 'update' : 'new', had ? `Replaces “${had}”.` : undefined);
        continue;
      }
      const map = c.field === 'labels' ? labels : descriptions;
      if (map[c.lang] === c.text) { row(c, 'present'); continue; }
      const had = map[c.lang];
      map[c.lang] = c.text;
      (plan.data[c.field] ||= {})[c.lang] = { language: c.lang, value: c.text };
      row(c, had ? 'update' : 'new', had ? `Replaces “${had}”.` : undefined);
      continue;
    }
    const main = toWbSnak(c.snak);
    const key = snakKey(main);
    const list = (claims[c.snak.property] ||= []);
    const matches = list.filter((x) => snakKey(x.mainsnak) === key && !(x.id && removed.has(x.id)));
    if (c.remove) {
      const ids = matches.map((x) => x.id).filter((x): x is string => !!x);
      if (!ids.length) { row(c, 'absent', 'No statement with this value.'); continue; }
      ids.forEach((id) => removed.add(id));
      row(c, 'remove', ids.length > 1 ? `${ids.length} statements` : undefined);
      continue;
    }
    if (!matches.length) {
      const claim: WbClaim = { type: 'statement', rank: 'normal', mainsnak: main };
      for (const q of c.qualifiers) {
        const s = toWbSnak(q);
        ((claim.qualifiers ||= {})[q.property] ||= []).push(s);
      }
      for (const r of c.references) {
        const snaks: Record<string, WbSnak[]> = {};
        for (const s of r) (snaks[s.property] ||= []).push(toWbSnak(s));
        (claim.references ||= []).push({ snaks });
      }
      list.push(claim);
      added.push(claim);
      row(c, 'new');
      continue;
    }
    const target = matches[0];
    let more = 0;
    for (const q of c.qualifiers) {
      const s = toWbSnak(q);
      const have = (target.qualifiers?.[q.property] || []).some((x) => snakKey(x) === snakKey(s));
      if (have) continue;
      ((target.qualifiers ||= {})[q.property] ||= []).push(s);
      if (target['qualifiers-order'] && !target['qualifiers-order'].includes(q.property)) target['qualifiers-order'].push(q.property);
      more++;
    }
    for (const r of c.references) {
      const want = r.map(toWbSnak);
      if ((target.references || []).some((x) => refHas(x, want))) continue;
      const snaks: Record<string, WbSnak[]> = {};
      for (const s of want) (snaks[s.property] ||= []).push(s);
      (target.references ||= []).push({ snaks, 'snaks-order': Object.keys(snaks) });
      more++;
    }
    if (!more) { row(c, 'present'); continue; }
    if (target.id) touched.add(target);
    row(c, 'update', target.id ? `Adds ${more} qualifier/reference part${more === 1 ? '' : 's'} to the existing statement.` : undefined);
  }

  const claimData: BsEditData['claims'] = [];
  for (const c of touched) if (c.id && !removed.has(c.id)) claimData.push(c);
  claimData.push(...added);
  for (const id of removed) claimData.push({ id, remove: '' });
  if (claimData.length) plan.data.claims = claimData;
  plan.v1 = (create ? ['CREATE'] : []).concat(valid.map((c) => commandToV1(c, create ? 'LAST' : undefined))).join('\n');
  return plan;
}

export interface BsValidation {
  format: 'v1' | 'csv';
  errors: BsLineError[];
  plans: BsPlan[];
  counts: Record<BsStatus, number> & { entities: number; edits: number };
  ids: string[];
  v1: string;
}

export function idsToLabel(plans: BsPlan[]): string[] {
  const out = new Set<string>();
  const addValue = (s: BsSnak) => {
    out.add(s.property);
    if (s.value.type === 'entity') out.add(s.value.id);
    if (s.value.type === 'quantity' && s.value.unit) out.add(s.value.unit);
  };
  for (const p of plans) {
    if (p.id) out.add(p.id);
    for (const r of p.rows) {
      if (r.command.op !== 'claim') continue;
      addValue(r.command.snak);
      r.command.qualifiers.forEach(addValue);
      r.command.references.forEach((x) => x.forEach(addValue));
    }
  }
  return [...out];
}

export async function validateBatch(text: string): Promise<BsValidation> {
  const parsed = parseBatch(text);
  const types = await propertyTypes(propertiesOf(parsed.commands));
  const checked = checkDatatypes(parsed, types);
  const { groups, errors } = groupCommands(checked.commands);
  const states = await loadEntityStates(groups.filter((g) => g.id).map((g) => g.id!));
  const plans = groups.map((g) => planGroup(g, g.id ? states.get(g.id) ?? null : null));
  const counts = { new: 0, update: 0, present: 0, remove: 0, absent: 0, error: 0, entities: plans.length, edits: plans.filter((p) => p.changes > 0).length };
  for (const p of plans) for (const r of p.rows) counts[r.status]++;
  const allErrors = [...checked.errors, ...errors].sort((a, b) => a.line - b.line);
  counts.error += allErrors.length;
  return { format: parsed.format, errors: allErrors, plans, counts, ids: idsToLabel(plans), v1: batchToV1(checked.commands) };
}

export async function entityLabels(ids: string[], lang: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const langs = [...new Set([lang, 'en'].filter((x) => LANG_RE.test(x)))];
  const want = [...new Set(ids)].filter((x) => ENTITY_RE.test(x));
  for (const part of chunks(want, 50)) {
    const d = await call(config.wikidataApi, { action: 'wbgetentities', ids: part.join('|'), props: 'labels', languages: langs.join('|'), languagefallback: 1 });
    for (const id of part) {
      const e = d.entities?.[id];
      if (!e || e.missing !== undefined) continue;
      const terms: Record<string, { value: string }> = e.labels || e.lemmas || e.representations || {};
      const v = langs.map((l) => terms[l]?.value).find(Boolean) || Object.values(terms)[0]?.value;
      if (v) out[id] = v;
    }
  }
  return out;
}

export async function saveBsPlan(token: Token, plan: BsPlan, summary: string, baseRevid?: number): Promise<{ id: string; revid: number | null; nochange: boolean }> {
  if (!plan.changes) return { id: plan.id || '', revid: null, nochange: true };
  const api = config.wikidataApi;
  const csrf = await csrfToken(api, token);
  const d = await authedCall(api, {
    action: 'wbeditentity',
    ...(plan.create ? { new: 'item' } : { id: plan.id!, baserevid: baseRevid || plan.revid || undefined }),
    data: JSON.stringify(plan.data),
    summary,
    assert: 'user',
    token: csrf,
  }, token, true);
  if (!d.success) throw new WikiError('editfailed', 'Wikidata did not save the change.');
  return { id: d.entity?.id || plan.id || '', revid: d.entity?.lastrevid ?? null, nochange: d.entity?.nochange !== undefined };
}

export function bsSummary(changes: number, note: string, comments: string[] = []): string {
  const base = `Batch statements: ${changes} change${changes === 1 ? '' : 's'}`;
  const extra = [note.replace(/\s+/g, ' ').trim(), ...comments.map((c) => c.replace(/\s+/g, ' ').trim())].filter(Boolean).join('; ').slice(0, 300);
  return `${extra ? `${base}; ${extra}` : base} · ${SITE_NAME}`;
}

export async function planSingle(text: string): Promise<{ plan: BsPlan | null; errors: BsLineError[]; groups: number }> {
  const parsed = parseBatch(text);
  const checked = checkDatatypes(parsed, await propertyTypes(propertiesOf(parsed.commands)));
  const { groups, errors } = groupCommands(checked.commands);
  const all = [...checked.errors, ...errors];
  if (groups.length !== 1) return { plan: null, errors: all, groups: groups.length };
  const g = groups[0];
  const states = g.id ? await loadEntityStates([g.id]) : null;
  return { plan: planGroup(g, g.id ? states!.get(g.id) ?? null : null), errors: all, groups: 1 };
}
