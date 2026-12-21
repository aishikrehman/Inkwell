import type { Span } from './types';

export type Align = '' | 'center' | 'right';
export interface Cell { text: string; header: boolean; colspan: number; rowspan: number; attrs: string }
export interface Table { caption: string; captionAttrs: string; classes: string[]; style: string; attrs: string; align: Align; rows: Cell[][]; rowAttrs: string[] }
export interface Slot { cell: Cell | null; r: number; c: number; rs: number; cs: number }
type Grid = (Cell | null)[][];

const OPAQUE = new Set(['nowiki', 'pre', 'math', 'ref', 'syntaxhighlight', 'source', 'gallery', 'score', 'chem', 'ce', 'templatedata', 'timeline', 'graph', 'mapframe', 'maplink', 'poem', 'imagemap', 'references']);

function scan(s: string, at: (i: number) => boolean, braces = true): { open: boolean; stop: number } {
  let br = 0;
  let ln = 0;
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === '\n') ln = 0;
    if (ch === '<') {
      if (s.startsWith('<!--', i)) {
        const e = s.indexOf('-->', i + 4);
        if (e < 0) return { open: true, stop: -1 };
        i = e + 3;
        continue;
      }
      const m = /^<([a-zA-Z][\w-]*)\b[^<>]*?(\/?)>/.exec(s.slice(i, i + 1000));
      if (m) {
        i += m[0].length;
        const name = m[1].toLowerCase();
        if (!m[2] && OPAQUE.has(name)) {
          const cm = new RegExp(`</${name}\\s*>`, 'i').exec(s.slice(i));
          if (cm) i += cm.index + cm[0].length;
        }
        continue;
      }
    }
    if (braces && (ch === '{' || ch === '}')) {
      let n = 1;
      while (s[i + n] === ch) n++;
      if (n >= 2) {
        const k = n === 3 ? 1 : Math.floor(n / 2);
        br = ch === '{' ? br + k : Math.max(0, br - k);
        i += n;
        continue;
      }
    }
    if (ch === '[' && s[i + 1] === '[') { ln++; i += 2; continue; }
    if (ch === ']' && s[i + 1] === ']' && ln > 0) { ln--; i += 2; continue; }
    if (br === 0 && ln === 0 && at(i)) return { open: false, stop: i };
    i++;
  }
  return { open: br > 0, stop: -1 };
}

function splitTop(s: string, seps: string[]): string[] {
  const out: string[] = [];
  let last = 0;
  let skip = 0;
  scan(s, (i) => {
    if (i < skip) return false;
    const sep = seps.find((x) => s.startsWith(x, i));
    if (sep) { out.push(s.slice(last, i)); last = i + sep.length; skip = last; }
    return false;
  });
  out.push(s.slice(last));
  return out;
}

function firstTop(s: string, ch: string): number {
  return scan(s, (i) => s[i] === ch).stop;
}

function logicalLines(body: string): string[] {
  const breaks = (braces: boolean) => {
    const at: number[] = [];
    const r = scan(body, (i) => { if (body[i] === '\n') at.push(i); return false; }, braces);
    return { at, open: r.open };
  };
  let b = breaks(true);
  if (b.open) b = breaks(false);
  const out: string[] = [];
  let last = 0;
  for (const i of b.at) { out.push(body.slice(last, i)); last = i + 1; }
  out.push(body.slice(last));
  return out;
}

export function tableAt(text: string, pos: number): Span | null {
  const stack: number[] = [];
  let best: Span | null = null;
  let start = 0;
  while (start <= text.length) {
    let end = text.indexOf('\n', start);
    if (end < 0) end = text.length;
    const line = text.slice(start, end);
    const lead = line.length - line.trimStart().length;
    if (line.startsWith('{|', lead)) stack.push(start + lead);
    else if (line.startsWith('|}', lead) && stack.length) {
      const from = stack.pop()!;
      const to = start + lead + 2;
      if (from <= pos && pos <= to && (!best || from > best.from)) best = { from, to };
    }
    start = end + 1;
  }
  return best;
}

function takeAttr(attrs: string, name: string): { value: string | null; rest: string } {
  const re = new RegExp(`(^|\\s)${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s"'|]+))`, 'i');
  const m = re.exec(attrs);
  if (!m) return { value: null, rest: attrs };
  const value = m[3] ?? m[4] ?? m[5] ?? '';
  return { value, rest: (attrs.slice(0, m.index) + ' ' + attrs.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim() };
}

function cellOf(raw: string, header: boolean): Cell {
  let attrs = '';
  let text = raw;
  const bar = firstTop(raw, '|');
  if (bar >= 0 && !raw.slice(0, bar).includes('[[')) {
    attrs = raw.slice(0, bar).trim();
    text = raw.slice(bar + 1);
  }
  const cs = takeAttr(attrs, 'colspan');
  const rs = takeAttr(cs.rest, 'rowspan');
  const span = (v: string | null) => Math.max(1, Math.min(1000, parseInt(v || '1', 10) || 1));
  return { text: text.trim(), header, colspan: span(cs.value), rowspan: span(rs.value), attrs: rs.rest };
}

const decls = (style: string) => style.split(';').map((d) => d.trim()).filter(Boolean);
const declIs = (d: string, prop: string, value?: RegExp) => {
  const m = /^([\w-]+)\s*:\s*(.*)$/.exec(d);
  return !!m && m[1].toLowerCase() === prop && (!value || value.test(m[2].trim()));
};

function readStyle(style: string): { align: Align; rest: string } {
  let list = decls(style);
  let align: Align = '';
  if (list.some((d) => declIs(d, 'margin', /(^|\s)auto(\s|$)/i))) {
    align = 'center';
    list = list.filter((d) => !declIs(d, 'margin', /(^|\s)auto(\s|$)/i));
  } else if (list.some((d) => declIs(d, 'margin-left', /^auto$/i)) && list.some((d) => declIs(d, 'margin-right', /^auto$/i))) {
    align = 'center';
    list = list.filter((d) => !declIs(d, 'margin-left', /^auto$/i) && !declIs(d, 'margin-right', /^auto$/i));
  } else if (list.some((d) => declIs(d, 'float', /^right$/i))) {
    align = 'right';
    list = list.filter((d) => !declIs(d, 'float', /^right$/i) && !declIs(d, 'margin-left', /^1em$/i));
  }
  return { align, rest: list.join('; ') };
}

export function emptyCell(header = false): Cell {
  return { text: '', header, colspan: 1, rowspan: 1, attrs: '' };
}

export function parseTable(src: string): Table {
  const lines = logicalLines(src.replace(/\r\n?/g, '\n'));
  const t: Table = { caption: '', captionAttrs: '', classes: [], style: '', attrs: '', align: '', rows: [], rowAttrs: [] };
  let i = 0;
  while (i < lines.length && !lines[i].trimStart().startsWith('{|')) i++;
  if (i < lines.length) {
    let attrs = lines[i].trimStart().slice(2).trim();
    const cls = takeAttr(attrs, 'class');
    attrs = cls.rest;
    const st = takeAttr(attrs, 'style');
    t.attrs = st.rest;
    t.classes = (cls.value || '').split(/\s+/).filter(Boolean);
    const s = readStyle(st.value || '');
    t.align = s.align;
    t.style = s.rest;
    i++;
  }
  let cur: { cell: Cell } | null = null;
  let inCaption = false;
  let depth = 0;
  const row = () => {
    if (!t.rows.length) { t.rows.push([]); t.rowAttrs.push(''); }
    return t.rows[t.rows.length - 1];
  };
  const more = (line: string) => {
    if (cur) cur.cell.text += '\n' + line;
    else if (inCaption) t.caption += '\n' + line;
  };
  for (; i < lines.length; i++) {
    const line = lines[i];
    const s = line.trimStart();
    if (depth > 0) {
      if (s.startsWith('{|')) depth++;
      else if (s.startsWith('|}')) depth--;
      more(line);
      continue;
    }
    if (s.startsWith('{|')) {
      if (!cur && !inCaption) { const c = emptyCell(); row().push(c); cur = { cell: c }; }
      depth = 1;
      more(line);
      continue;
    }
    if (s.startsWith('|}')) break;
    if (s.startsWith('|+')) {
      const c = cellOf(s.slice(2), false);
      t.caption = c.text;
      t.captionAttrs = c.attrs;
      cur = null;
      inCaption = true;
      continue;
    }
    if (s.startsWith('|-')) {
      const attrs = s.replace(/^\|-+/, '').trim();
      if (t.rows.length && !t.rows[t.rows.length - 1].length) t.rowAttrs[t.rowAttrs.length - 1] = attrs;
      else { t.rows.push([]); t.rowAttrs.push(attrs); }
      cur = null;
      inCaption = false;
      continue;
    }
    if (s.startsWith('!') || s.startsWith('|')) {
      const header = s[0] === '!';
      const parts = splitTop(s.slice(1), header ? ['!!', '||'] : ['||']);
      const r = row();
      for (const p of parts) { const c = cellOf(p, header); r.push(c); cur = { cell: c }; }
      inCaption = false;
      continue;
    }
    more(line);
  }
  for (const r of t.rows) for (const c of r) c.text = c.text.replace(/\s+$/, '');
  t.caption = t.caption.replace(/\s+$/, '');
  while (t.rows.length > 1 && !t.rows[t.rows.length - 1].length) { t.rows.pop(); t.rowAttrs.pop(); }
  return t;
}

function escapeCell(cell: string, header: boolean): string {
  const nl = cell.indexOf('\n');
  const text = nl < 0 ? cell : cell.slice(0, nl);
  const tail = nl < 0 ? '' : cell.slice(nl);
  const hit = (i: number) => text.startsWith('||', i) || (header && text.startsWith('!!', i));
  let out = '';
  let last = 0;
  scan(text, (i) => {
    if (i >= last && hit(i)) { out += text.slice(last, i) + (text[i] === '|' ? '{{!}}{{!}}' : '!&#33;'); last = i + 2; }
    return false;
  });
  return out + text.slice(last) + tail;
}

function writeCell(c: Cell): string {
  const mark = c.header ? '!' : '|';
  const attrs = [c.colspan > 1 ? `colspan="${c.colspan}"` : '', c.rowspan > 1 ? `rowspan="${c.rowspan}"` : '', c.attrs.trim()].filter(Boolean).join(' ');
  const text = escapeCell(c.text, c.header);
  const needBar = attrs || firstTop(text.split('\n')[0], '|') >= 0;
  if (needBar) return `${mark} ${attrs}${attrs ? ' ' : ''}| ${text}`.trimEnd();
  return text ? `${mark} ${text}` : mark;
}

export function tableStyle(t: Table): string {
  const add = t.align === 'center' ? ['margin: auto'] : t.align === 'right' ? ['float: right', 'margin-left: 1em'] : [];
  return [...decls(t.style), ...add].join('; ');
}

export function writeTable(t: Table): string {
  const head = ['{|'];
  if (t.classes.length) head.push(`class="${t.classes.join(' ')}"`);
  const style = tableStyle(t);
  if (style) head.push(`style="${style}"`);
  if (t.attrs.trim()) head.push(t.attrs.trim());
  const out = [head.length > 1 ? head[0] + ' ' + head.slice(1).join(' ') : head[0]];
  if (t.caption || t.captionAttrs) {
    const cap = t.caption.split('\n')[0];
    out.push(t.captionAttrs || firstTop(cap, '|') >= 0 ? `|+ ${t.captionAttrs}${t.captionAttrs ? ' ' : ''}| ${t.caption}`.trimEnd() : `|+ ${t.caption}`);
  }
  t.rows.forEach((r, i) => {
    const attrs = (t.rowAttrs[i] || '').trim();
    if (i > 0 || attrs) out.push(attrs ? `|- ${attrs}` : '|-');
    for (const c of r) out.push(writeCell(c));
  });
  out.push('|}');
  return out.join('\n');
}

export function newTable(rows: number, cols: number, header = true): Table {
  const r = Math.max(1, Math.min(200, rows));
  const c = Math.max(1, Math.min(50, cols));
  return {
    caption: '', captionAttrs: '', classes: ['wikitable'], style: '', attrs: '', align: '',
    rows: Array.from({ length: r }, (_, i) => Array.from({ length: c }, () => emptyCell(header && i === 0))),
    rowAttrs: Array.from({ length: r }, () => ''),
  };
}

function readDelimited(text: string, delim: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let i = 0;
  let fresh = true;
  while (i < text.length) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i += 2; continue; }
      if (ch === '"') { quoted = false; i++; continue; }
      field += ch; i++; continue;
    }
    if (ch === '"' && fresh) { quoted = true; fresh = false; i++; continue; }
    if (ch === delim) { row.push(field); field = ''; fresh = true; i++; continue; }
    if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; fresh = true; i++; continue; }
    field += ch; fresh = false; i++;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

export function detectDelimiter(text: string): string {
  const first = text.split('\n').find((l) => l.trim()) || '';
  if (first.includes('\t')) return '\t';
  const count = (ch: string) => readDelimited(first, ch)[0]?.length || 0;
  const best = [',', ';', '|'].map((ch) => [ch, count(ch)] as const).sort((a, b) => b[1] - a[1])[0];
  return best[1] > 1 ? best[0] : '\t';
}

export function fromDelimited(text: string, header = true): Table {
  const src = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  const data = readDelimited(src, detectDelimiter(src)).filter((r) => r.some((f) => f.trim()));
  const width = Math.max(1, ...data.map((r) => r.length));
  const t = newTable(Math.max(1, data.length), width, header);
  data.forEach((r, i) => r.forEach((f, j) => { t.rows[i][j].text = f.trim().replace(/\n/g, '<br />'); }));
  return t;
}

function expand(t: Table, copy: boolean): Grid {
  const g: Grid = t.rows.map(() => []);
  t.rows.forEach((row, r) => {
    let c = 0;
    for (const orig of row) {
      while (g[r][c]) c++;
      const cell = copy ? { ...orig } : orig;
      const rs = Math.min(cell.rowspan, t.rows.length - r);
      for (let i = 0; i < rs; i++) for (let j = 0; j < cell.colspan; j++) if (!g[r + i][c + j]) g[r + i][c + j] = cell;
      c += cell.colspan;
    }
  });
  const width = Math.max(1, ...g.map((r) => r.length));
  for (const r of g) for (let c = 0; c < width; c++) r[c] = r[c] || null;
  return g;
}

function collapse(g: Grid, base: Table, rowAttrs: string[]): Table {
  const seen = new Set<Cell>();
  const rows: Cell[][] = g.map((row, r) => {
    const out: Cell[] = [];
    const lastCell = row.reduce((n, s, c) => (s ? c : n), -1);
    row.forEach((s, c) => {
      if (c > lastCell) return;
      if (!s) { const e = emptyCell(); row[c] = e; seen.add(e); out.push(e); return; }
      if (seen.has(s)) return;
      seen.add(s);
      let cs = 0;
      while (row[c + cs] === s) cs++;
      let rs = 0;
      while (g[r + rs]?.[c] === s) rs++;
      out.push({ ...s, colspan: cs, rowspan: rs });
    });
    return out;
  });
  return { ...base, classes: [...base.classes], rows, rowAttrs: rowAttrs.slice(0, rows.length) };
}

const transpose = (g: Grid): Grid => {
  const w = g[0]?.length || 0;
  return Array.from({ length: w }, (_, c) => g.map((r) => r[c]));
};

function box(g: Grid, cell: Cell): { r0: number; r1: number; c0: number; c1: number } {
  let r0 = Infinity, r1 = -1, c0 = Infinity, c1 = -1;
  g.forEach((row, r) => row.forEach((s, c) => {
    if (s === cell) { r0 = Math.min(r0, r); r1 = Math.max(r1, r); c0 = Math.min(c0, c); c1 = Math.max(c1, c); }
  }));
  return { r0, r1, c0, c1 };
}

function rowInsert(g: Grid, at: number, edge: boolean): Grid {
  const w = g[0]?.length || 1;
  const above = g[at - 1];
  const below = g[at];
  const row = Array.from({ length: w }, (_, c) => {
    const a = above?.[c];
    if (a && below && below[c] === a) return a;
    const up = above ? !!above[c]?.header : edge;
    const down = below ? !!below[c]?.header : edge;
    return emptyCell(up && down && !!(above || below));
  });
  return [...g.slice(0, at), row, ...g.slice(at)];
}

function rowRemove(g: Grid, at: number): Grid {
  if (g.length <= 1) return g;
  return g.filter((_, r) => r !== at);
}

function rowMove(g: Grid, at: number, dir: -1 | 1): Grid | null {
  const other = at + dir;
  if (other < 0 || other >= g.length) return null;
  const lo = Math.min(at, other);
  const crosses = (r: number) => g[r].some((s, c) => s && ((r > 0 && g[r - 1][c] === s) || (r + 1 < g.length && g[r + 1][c] === s)));
  if (crosses(lo) || crosses(lo + 1)) return null;
  const out = g.slice();
  [out[at], out[other]] = [out[other], out[at]];
  return out;
}

function mergeNext(g: Grid, r: number, c: number): Grid | null {
  const cell = g[r]?.[c];
  if (!cell) return null;
  const b = box(g, cell);
  const next = g[b.r0][b.c1 + 1];
  if (next === undefined) return null;
  const out = g.map((row) => row.slice());
  if (!next) {
    for (let i = b.r0; i <= b.r1; i++) if (out[i][b.c1 + 1]) return null;
    for (let i = b.r0; i <= b.r1; i++) out[i][b.c1 + 1] = cell;
    return out;
  }
  const nb = box(g, next);
  if (nb.r0 !== b.r0 || nb.r1 !== b.r1) return null;
  const merged = { ...cell, text: [cell.text, next.text].filter((x) => x.trim()).join(' ') };
  for (let i = b.r0; i <= b.r1; i++) for (let j = b.c0; j <= nb.c1; j++) out[i][j] = merged;
  return out;
}

function edit(t: Table, f: (g: Grid) => Grid | null, rowAttrs?: (a: string[]) => string[]): Table {
  const g = f(expand(t, true));
  if (!g) return t;
  return collapse(g, t, rowAttrs ? rowAttrs(t.rowAttrs.slice()) : t.rowAttrs.slice());
}

function editCols(t: Table, f: (g: Grid) => Grid | null): Table {
  return edit(t, (g) => { const out = f(transpose(g)); return out && transpose(out); });
}

export function layout(t: Table): Slot[][] {
  const g = expand(t, false);
  const seen = new Set<Cell>();
  return g.map((row, r) => {
    const out: Slot[] = [];
    row.forEach((s, c) => {
      if (!s) { out.push({ cell: null, r, c, rs: 1, cs: 1 }); return; }
      if (seen.has(s)) return;
      seen.add(s);
      let cs = 0;
      while (row[c + cs] === s) cs++;
      let rs = 0;
      while (g[r + rs]?.[c] === s) rs++;
      out.push({ cell: s, r, c, rs, cs });
    });
    return out;
  });
}

export function size(t: Table): { rows: number; cols: number } {
  const g = expand(t, false);
  return { rows: g.length, cols: g[0]?.length || 0 };
}

export function cellAt(t: Table, r: number, c: number): Cell | null {
  return expand(t, false)[r]?.[c] || null;
}

export function setCell(t: Table, r: number, c: number, text: string): Table {
  return edit(t, (g) => {
    if (!g[r] || c >= g[r].length) return null;
    const out = g.map((row) => row.slice());
    out[r][c] = { ...(out[r][c] || emptyCell(out[0]?.[c]?.header && r === 0)), text };
    return out;
  });
}

export function insertRow(t: Table, r: number, below = false): Table {
  return edit(t, (g) => rowInsert(g, below ? r + 1 : r, false), (a) => { a.splice(below ? r + 1 : r, 0, ''); return a; });
}

export function insertColumn(t: Table, c: number, after = false): Table {
  return editCols(t, (g) => rowInsert(g, after ? c + 1 : c, true));
}

export function removeRow(t: Table, r: number): Table {
  if (size(t).rows <= 1) return t;
  return edit(t, (g) => rowRemove(g, r), (a) => { a.splice(r, 1); return a; });
}

export function removeColumn(t: Table, c: number): Table {
  if (size(t).cols <= 1) return t;
  return editCols(t, (g) => rowRemove(g, c));
}

export function moveRow(t: Table, r: number, dir: -1 | 1): Table {
  return edit(t, (g) => rowMove(g, r, dir), (a) => {
    const o = r + dir;
    if (o >= 0 && o < a.length) [a[r], a[o]] = [a[o], a[r]];
    return a;
  });
}

export function moveColumn(t: Table, c: number, dir: -1 | 1): Table {
  return editCols(t, (g) => rowMove(g, c, dir));
}

export function canMoveRow(t: Table, r: number, dir: -1 | 1): boolean {
  return moveRow(t, r, dir) !== t;
}

export function canMoveColumn(t: Table, c: number, dir: -1 | 1): boolean {
  return moveColumn(t, c, dir) !== t;
}

export function mergeRight(t: Table, r: number, c: number): Table {
  return edit(t, (g) => mergeNext(g, r, c));
}

export function mergeDown(t: Table, r: number, c: number): Table {
  return editCols(t, (g) => mergeNext(g, c, r));
}

export function split(t: Table, r: number, c: number): Table {
  return edit(t, (g) => {
    const cell = g[r]?.[c];
    if (!cell) return null;
    const b = box(g, cell);
    if (b.r0 === b.r1 && b.c0 === b.c1) return null;
    const out = g.map((row) => row.slice());
    for (let i = b.r0; i <= b.r1; i++) for (let j = b.c0; j <= b.c1; j++) if (i !== b.r0 || j !== b.c0) out[i][j] = emptyCell(cell.header);
    return out;
  });
}

function setHeaders(t: Table, pick: (r: number, c: number) => boolean): Table {
  return edit(t, (g) => {
    const cells = new Set<Cell>();
    g.forEach((row, r) => row.forEach((s, c) => { if (s && pick(r, c)) cells.add(s); }));
    if (!cells.size) return null;
    const on = [...cells].some((s) => !s.header);
    const swap = new Map<Cell, Cell>([...cells].map((s) => [s, { ...s, header: on }]));
    return g.map((row) => row.map((s) => (s && swap.get(s)) || s));
  });
}

export function toggleHeaderCell(t: Table, r: number, c: number): Table {
  return setHeaders(t, (i, j) => i === r && j === c);
}

export function toggleHeaderRow(t: Table, r = 0): Table {
  return setHeaders(t, (i) => i === r);
}

export function toggleHeaderColumn(t: Table, c = 0): Table {
  return setHeaders(t, (_, j) => j === c);
}

export function canMergeRight(t: Table, r: number, c: number): boolean {
  return mergeRight(t, r, c) !== t;
}

export function canMergeDown(t: Table, r: number, c: number): boolean {
  return mergeDown(t, r, c) !== t;
}

export function isMerged(t: Table, r: number, c: number): boolean {
  const cell = cellAt(t, r, c);
  return !!cell && (cell.colspan > 1 || cell.rowspan > 1);
}

export function cloneTable(t: Table): Table {
  return { ...t, classes: [...t.classes], rowAttrs: [...t.rowAttrs], rows: t.rows.map((r) => r.map((c) => ({ ...c }))) };
}
