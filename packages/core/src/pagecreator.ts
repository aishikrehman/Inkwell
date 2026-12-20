import { authedCall, csrfToken, type Token } from './auth';
import { pageChanged } from './cache';
import { call, chunks, WikiError } from './http';
import type { SiteInfo } from './sites';

export type TitleMode = 'bold' | 'heading' | 'line';
export type WriteMode = 'create' | 'append' | 'prepend' | 'overwrite';

export interface BlockOptions {
  start?: string;
  end?: string;
  titleMode?: TitleMode;
  stripTitle?: boolean;
  keepMarkers?: boolean;
}

export interface DraftPage { index: number; title: string; text: string; problem?: 'notitle' | 'empty' | 'duplicate' | 'badtitle' | 'long' }

export interface Table { headers: string[]; rows: string[][]; delimiter: string }

export const DEFAULT_START = '{{-start-}}';
export const DEFAULT_END = '{{-stop-}}';
export const MAX_PAGES = 5000;
const BAD_TITLE = /[#<>[\]{}|\u0000-\u001f\u007f\ufffd]/;

const cleanTitle = (s: string) => s.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();

function titleOf(body: string, mode: TitleMode): { title: string; text: string; at: [number, number] | null } {
  if (mode === 'line') {
    const m = body.match(/^[ \t]*\n?/);
    const rest = body.slice(m ? m[0].length : 0);
    const nl = rest.indexOf('\n');
    const line = nl < 0 ? rest : rest.slice(0, nl);
    const start = body.length - rest.length;
    return { title: cleanTitle(line), text: body, at: [start, start + line.length + (nl < 0 ? 0 : 1)] };
  }
  if (mode === 'heading') {
    const m = body.match(/^(={1,6})[ \t]*(.+?)[ \t]*\1[ \t]*$/m);
    if (!m) return { title: '', text: body, at: null };
    const end = m.index! + m[0].length;
    return { title: cleanTitle(m[2].replace(/'''?/g, '')), text: body, at: [m.index!, body[end] === '\n' ? end + 1 : end] };
  }
  const m = body.match(/'''(?!')(.+?)(?<!')'''(?!')/);
  if (!m) return { title: '', text: body, at: null };
  const inner = m[1].replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1');
  return { title: cleanTitle(inner), text: body, at: [m.index!, m.index! + m[0].length] };
}

export function validTitle(t: string): boolean {
  return !!t && t.length <= 255 && !BAD_TITLE.test(t) && !/^[:\s]/.test(t) && !t.includes('~~~');
}

function markProblems(pages: DraftPage[]): DraftPage[] {
  const seen = new Set<string>();
  for (const p of pages) {
    if (p.problem) continue;
    const key = p.title.charAt(0).toUpperCase() + p.title.slice(1);
    if (!p.title) p.problem = 'notitle';
    else if (!validTitle(p.title)) p.problem = 'badtitle';
    else if (!p.text.trim()) p.problem = 'empty';
    else if (p.text.length > 2_000_000) p.problem = 'long';
    else if (seen.has(key)) p.problem = 'duplicate';
    seen.add(key);
  }
  return pages;
}

export function parseBlocks(input: string, o: BlockOptions = {}): DraftPage[] {
  const start = o.start || DEFAULT_START;
  const end = o.end || DEFAULT_END;
  const mode = o.titleMode || 'bold';
  const text = String(input || '').replace(/\r\n?/g, '\n');
  const out: DraftPage[] = [];
  let at = 0;
  while (out.length < MAX_PAGES) {
    const s = text.indexOf(start, at);
    if (s < 0) break;
    const from = s + start.length;
    const e = text.indexOf(end, from);
    const stop = e < 0 ? text.length : e;
    let body = text.slice(from, stop);
    at = e < 0 ? text.length : e + end.length;
    body = body.replace(/^[ \t]*\n/, '').replace(/\n[ \t]*$/, '');
    const found = titleOf(body, mode);
    let page = body;
    if (found.at && (mode === 'line' || o.stripTitle)) page = (body.slice(0, found.at[0]) + body.slice(found.at[1])).replace(/^\s*\n/, '');
    if (o.keepMarkers) page = `${start}\n${page}\n${end}`;
    out.push({ index: out.length, title: found.title, text: page });
  }
  return markProblems(out);
}

export function detectDelimiter(text: string): string {
  const first = String(text || '').replace(/\r\n?/g, '\n').split('\n').find((l) => l.trim()) || '';
  const counts: [string, number][] = ['\t', ',', ';', '|'].map((d) => [d, first.split(d).length - 1]);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ',';
}

export function parseTable(input: string, delimiter?: string): Table {
  const text = String(input || '').replace(/\r\n?/g, '\n').replace(/^\ufeff/, '');
  const d = delimiter || detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let started = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
      continue;
    }
    if (c === '"' && !started) { quoted = true; started = true; continue; }
    if (text.startsWith(d, i)) { row.push(cell); cell = ''; started = false; i += d.length - 1; continue; }
    if (c === '\n') {
      row.push(cell);
      if (row.some((x) => x.trim())) rows.push(row);
      row = []; cell = ''; started = false;
      continue;
    }
    cell += c;
    started = true;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  const headers = (rows.shift() || []).map((h) => h.trim());
  return { headers, rows: rows.slice(0, MAX_PAGES), delimiter: d };
}

const keyOf = (s: string) => s.trim().toLowerCase();

export function placeholders(template: string): string[] {
  const out = new Set<string>();
  for (const m of String(template || '').matchAll(/(?<!\{)\{([^{}\n|]{1,80})\}(?!\})/g)) out.add(m[1].trim());
  return [...out];
}

export function fillTemplate(template: string, values: Record<string, string>): string {
  const map = new Map(Object.entries(values).map(([k, v]) => [keyOf(k), v]));
  return String(template || '').replace(/(?<!\{)\{([^{}\n|]{1,80})\}(?!\})/g, (m, name: string) => {
    const v = map.get(keyOf(name));
    return v === undefined ? m : v;
  });
}

export function tablePages(table: Table, titleColumn: string, template: string, titleTemplate?: string): DraftPage[] {
  const col = table.headers.findIndex((h) => keyOf(h) === keyOf(titleColumn));
  const out: DraftPage[] = table.rows.map((r, index) => {
    const values: Record<string, string> = {};
    table.headers.forEach((h, i) => { if (h) values[h] = (r[i] ?? '').trim(); });
    const title = cleanTitle(titleTemplate ? fillTemplate(titleTemplate, values) : col >= 0 ? values[table.headers[col]] || '' : '');
    return { index, title, text: fillTemplate(template, values).replace(/\r\n?/g, '\n') };
  });
  return markProblems(out);
}

export interface PageState { title: string; normalized: string; exists: boolean; redirect: boolean; invalid: boolean; length: number; revid: number }

export async function pageStates(site: SiteInfo, titles: string[]): Promise<PageState[]> {
  const found = new Map<string, PageState>();
  for (const part of chunks(titles, 50)) {
    const d = await call(site.api, { action: 'query', prop: 'info', titles: part.join('|') });
    const q = d.query || {};
    const rename = new Map<string, string>();
    for (const n of q.normalized || []) rename.set(n.from, n.to);
    const byTitle = new Map<string, any>();
    for (const p of q.pages || []) byTitle.set(p.title, p);
    for (const t of part) {
      const n = rename.get(t) || t;
      const p = byTitle.get(n);
      found.set(t, {
        title: t,
        normalized: p?.title || n,
        exists: !!p && !p.missing && !p.invalid,
        redirect: !!p?.redirect,
        invalid: !p || p.invalid !== undefined,
        length: p?.length || 0,
        revid: p?.lastrevid || 0,
      });
    }
  }
  return titles.map((t) => found.get(t)!);
}

export function plannedText(mode: WriteMode, current: string | null, text: string, separator = '\n\n'): string | null {
  if (current === null) return text;
  if (mode === 'create') return null;
  if (mode === 'overwrite') return text;
  if (mode === 'append') return current.replace(/\s+$/, '') + separator + text;
  return text + separator + current.replace(/^\s+/, '');
}

export interface WriteInput { title: string; text: string; mode: WriteMode; summary: string; baseRevid?: number; minor?: boolean; separator?: string }
export interface WriteResult { title: string; revid: number | null; nochange: boolean; skipped: boolean; created: boolean }

export async function writePage(site: SiteInfo, token: Token, w: WriteInput): Promise<WriteResult> {
  const csrf = await csrfToken(site.api, token);
  const sep = w.separator ?? '\n\n';
  const params: Record<string, string | number | boolean | undefined> = {
    action: 'edit', title: w.title, summary: w.summary, minor: w.minor, assert: 'user', token: csrf,
  };
  if (w.mode === 'create') { params.text = w.text; params.createonly = true; }
  else if (w.mode === 'overwrite') { params.text = w.text; params.baserevid = w.baseRevid; }
  else if (w.mode === 'append') { params.appendtext = sep + w.text; params.nocreate = true; }
  else { params.prependtext = w.text + sep; params.nocreate = true; }
  let d;
  try {
    d = await authedCall(site.api, params, token, true);
  } catch (e) {
    if (e instanceof WikiError && e.code === 'articleexists') return { title: w.title, revid: null, nochange: true, skipped: true, created: false };
    if (e instanceof WikiError && e.code === 'missingtitle' && (w.mode === 'append' || w.mode === 'prepend')) return writePage(site, token, { ...w, mode: 'create' });
    throw e;
  }
  const e = d.edit || {};
  if (e.result !== 'Success') throw new WikiError(e.captcha ? 'captcha' : 'editfailed', e.info || 'Edit failed');
  pageChanged(site.api, e.title || w.title);
  return { title: e.title || w.title, revid: e.newrevid ?? null, nochange: e.nochange !== undefined, skipped: false, created: e.new !== undefined };
}
