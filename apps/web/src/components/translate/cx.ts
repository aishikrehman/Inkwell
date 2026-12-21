import type { MtEngine } from '@wi/shared';
import { readStore, writeStore } from '@/lib/store';

export type BlockKind = 'heading' | 'prose' | 'list' | 'template' | 'table' | 'media' | 'meta';
export type RedMode = 'translate' | 'ill' | 'plain';
export type Where = 'main' | 'user' | 'draft';
export interface CxBlock { id: string; kind: BlockKind; source: string; readable: string; start: string }
export interface CxSection { id: string; heading: string; level: number; blocks: CxBlock[] }
export interface RedLink { title: string; count: number }
export interface RedPage { kind: 'template' | 'category'; title: string }
export interface ParamReport { template: string; renamed: [string, string][]; unknown: string[] }
export interface GlossaryEntry { from: string; to: string }
export interface DraftRef { id: number; progress: number; updatedAt: string; sourceRevid: number; status: string }

export interface CxLoaded {
  sourceTitle: string;
  sourceRevid: number;
  qid: string | null;
  ns: number;
  existing: string | null;
  title: string;
  sections: CxSection[];
  changes: { kind: string; from: string; to: string }[];
  missing: { title: string; suggested: string }[];
  redLinks: RedLink[];
  redPages: RedPage[];
  params: ParamReport[];
  wrappers: string[];
  attribution: string;
  draft: DraftRef | null;
  hasDraft: boolean;
}

export interface BlockState { src: string; text: string; mt: string | null }
export interface CxState { v: 1; blocks: Record<string, BlockState>; red: Record<string, RedMode>; title: string; where: Where }

export interface DraftRow { id: number; source: string; wiki: string; sourceTitle: string; title: string; progress: number; status: string; publishedTitle: string | null; publishedRevid: number | null; updatedAt: string }
export interface Review { title: string; text: string; diff: string; html: string; summary: string; exists: boolean }
export interface Published { revid: number | null; title: string; sitelink: 'set' | 'failed' | 'none'; sitelinkError?: string }

export const ENGINES: { value: MtEngine; label: string }[] = [
  { value: 'mint', label: 'MinT (Wikimedia)' },
  { value: 'google', label: 'Google Translate' },
  { value: 'none', label: 'None — links only' },
];

export const PROSE = new Set<BlockKind>(['heading', 'prose', 'list', 'table']);
export const NEARLY_UNEDITED = 0.1;

export function changedShare(machine: string, final: string): number {
  const a = machine.split(/\s+/).filter(Boolean);
  const b = final.split(/\s+/).filter(Boolean);
  if (!a.length && !b.length) return 0;
  if (!a.length || !b.length) return 1;
  let prev = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    prev = cur;
  }
  return 1 - prev[b.length] / Math.max(a.length, b.length);
}

export function sectionShare(blocks: CxBlock[], state: Record<string, BlockState>): number | null {
  let weight = 0;
  let sum = 0;
  for (const b of blocks) {
    const s = state[b.id];
    if (!s?.mt || !s.text.trim()) continue;
    const w = Math.max(1, s.mt.length);
    weight += w;
    sum += w * changedShare(s.mt, s.text);
  }
  return weight ? sum / weight : null;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function applyGlossary(text: string, glossary: GlossaryEntry[]): string {
  let out = text;
  for (const g of [...glossary].filter((x) => x.from.trim() && x.to.trim()).sort((a, b) => b.from.length - a.from.length)) {
    out = out.replace(new RegExp(`(^|[^\\p{L}\\p{N}])(${escapeRe(g.from.trim())})(?=$|[^\\p{L}\\p{N}])`, 'giu'), (_m, pre: string) => pre + g.to.trim());
  }
  return out;
}

const glossaryKey = (from: string, to: string) => `wi-translate-glossary:${from}>${to}`;
export const readGlossary = (from: string, to: string) => readStore<GlossaryEntry[]>(glossaryKey(from, to), []);
export const writeGlossary = (from: string, to: string, list: GlossaryEntry[]) => writeStore(glossaryKey(from, to), list);

export function parseGlossary(text: string): GlossaryEntry[] {
  const t = text.trim();
  if (t.startsWith('[') || t.startsWith('{')) {
    const data = JSON.parse(t) as unknown;
    const list = Array.isArray(data) ? data : Array.isArray((data as { terms?: unknown }).terms) ? (data as { terms: unknown[] }).terms : [];
    return list.flatMap((x) => {
      const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
      return typeof o.from === 'string' && typeof o.to === 'string' ? [{ from: o.from, to: o.to }] : [];
    });
  }
  return t.split(/\r?\n/).flatMap((line) => {
    const cells = line.includes('\t') ? line.split('\t') : line.split(',');
    const [from, to] = cells.map((c) => c.trim().replace(/^"(.*)"$/, '$1').replace(/""/g, '"'));
    return from && to && !(from === 'from' && to === 'to') ? [{ from, to }] : [];
  });
}

const localKey = (source: string, wiki: string, title: string) => `wi-translate-draft:${source}:${wiki}:${title}`;
export const readLocalDraft = (source: string, wiki: string, title: string) => readStore<CxState | null>(localKey(source, wiki, title), null);
export const writeLocalDraft = (source: string, wiki: string, title: string, state: CxState | null) => {
  if (state) writeStore(localKey(source, wiki, title), state);
  else try { localStorage.removeItem(localKey(source, wiki, title)); } catch {}
};

export function freshState(data: CxLoaded): CxState {
  const blocks: Record<string, BlockState> = {};
  for (const s of data.sections) for (const b of s.blocks) blocks[b.id] = { src: b.source, text: b.start, mt: null };
  const red: Record<string, RedMode> = {};
  for (const r of data.redLinks) red[r.title] = 'translate';
  return { v: 1, blocks, red, title: data.title, where: data.existing ? 'user' : 'main' };
}

export function mergeState(data: CxLoaded, saved: Partial<CxState> | null): CxState {
  const base = freshState(data);
  if (!saved || typeof saved !== 'object') return base;
  const old = saved.blocks && typeof saved.blocks === 'object' ? saved.blocks : {};
  const bySrc = new Map<string, BlockState>();
  for (const v of Object.values(old)) if (v && typeof v.src === 'string') bySrc.set(v.src, v);
  for (const s of data.sections) for (const b of s.blocks) {
    const hit = old[b.id]?.src === b.source ? old[b.id] : bySrc.get(b.source);
    if (hit && typeof hit.text === 'string') base.blocks[b.id] = { src: b.source, text: hit.text, mt: typeof hit.mt === 'string' ? hit.mt : null };
  }
  if (saved.red && typeof saved.red === 'object') for (const [k, v] of Object.entries(saved.red)) if (k in base.red && (v === 'translate' || v === 'ill' || v === 'plain')) base.red[k] = v;
  if (typeof saved.title === 'string' && saved.title.trim()) base.title = saved.title;
  if (saved.where === 'main' || saved.where === 'user' || saved.where === 'draft') base.where = saved.where;
  return base;
}

export function progressOf(sections: CxSection[], state: CxState): number {
  let all = 0;
  let done = 0;
  for (const s of sections) for (const b of s.blocks) {
    if (!PROSE.has(b.kind)) continue;
    all++;
    if (state.blocks[b.id]?.text.trim()) done++;
  }
  return all ? Math.round((done / all) * 100) : 0;
}
