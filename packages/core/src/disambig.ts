import { protectedRanges, type ProtectKind, type Range } from './batchedit';
import { call, chunks, WikiError } from './http';
import { readPage } from './pages';
import { fullTitle, splitTitle, type SiteInfo } from './sites';

type Site = Pick<SiteInfo, 'namespaces' | 'lookup' | 'interwiki'>;

export interface LinkOccurrence {
  id: number;
  start: number;
  end: number;
  raw: string;
  target: string;
  label: string | null;
  key: string;
  section: string;
  before: string;
  after: string;
  dab?: string;
  first?: number;
}

export type LinkAction = 'keep' | 'unlink' | 'retarget';
export interface LinkChoice { start: number; end: number; raw: string; action: LinkAction; to?: string }
export interface ChoiceResult { text: string; applied: number; retargeted: number; unlinked: number; skipped: number }

export interface DabOption { target: string; description: string; missing: boolean; disambig: boolean; redirect: boolean }

const LINK_RE = /\[\[([^\[\]|\n]+)(?:\|([^\[\]\n]*))?\]\]/g;
const DAB_SKIP: ProtectKind[] = ['comments', 'nowiki', 'code'];
const DUP_SKIP: ProtectKind[] = ['comments', 'nowiki', 'code', 'templates', 'refs'];

const ucfirst = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

export function linkKey(site: Site, target: string): string | null {
  let t = target.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  const colon = t.startsWith(':');
  if (colon) t = t.slice(1).trim();
  t = t.split('#')[0].trim();
  if (!t) return null;
  const i = t.indexOf(':');
  if (i > 0) {
    const prefix = t.slice(0, i).trim().toLowerCase();
    if (site.interwiki.some((w) => w.prefix.toLowerCase() === prefix)) return null;
  }
  const { ns, rest } = splitTitle(site as SiteInfo, t);
  if (!colon && (ns === 6 || ns === 14)) return null;
  if (!rest) return null;
  const first = site.namespaces.get(ns)?.firstLetter ?? true;
  return fullTitle(site as SiteInfo, ns, first ? ucfirst(rest) : rest);
}

function sectionsOf(text: string): { at: number; name: string }[] {
  const out: { at: number; name: string }[] = [];
  for (const m of text.matchAll(/^(={1,6})\s*(.+?)\s*\1\s*$/gm)) out.push({ at: m.index!, name: m[2] });
  return out;
}

export function parseLinks(text: string, site: Site, skip: ProtectKind[] = DAB_SKIP): LinkOccurrence[] {
  const ranges: Range[] = protectedRanges(text, skip);
  const inSkip = (i: number) => ranges.some((r) => i >= r.start && i < r.end);
  const heads = sectionsOf(text);
  const out: LinkOccurrence[] = [];
  for (const m of text.matchAll(LINK_RE)) {
    const start = m.index!;
    if (inSkip(start)) continue;
    const key = linkKey(site, m[1]);
    if (!key) continue;
    const end = start + m[0].length;
    let section = '';
    for (const h of heads) if (h.at <= start) section = h.name;
    out.push({
      id: out.length,
      start,
      end,
      raw: m[0],
      target: m[1].trim(),
      label: m[2] === undefined ? null : m[2],
      key,
      section,
      before: text.slice(Math.max(0, start - 80), start).split('\n').pop() || '',
      after: text.slice(end, end + 80).split('\n')[0],
    });
  }
  return out;
}

export function findDuplicateLinks(text: string, site: Site, opts: { perSection?: boolean } = {}): LinkOccurrence[] {
  const seen = new Map<string, number>();
  const out: LinkOccurrence[] = [];
  for (const l of parseLinks(text, site, DUP_SKIP)) {
    const k = opts.perSection ? `${l.section}\u0000${l.key}` : l.key;
    const first = seen.get(k);
    if (first === undefined) seen.set(k, l.id);
    else out.push({ ...l, first });
  }
  return out;
}

async function linkedDisambigs(site: SiteInfo, title: string): Promise<{ map: Map<string, string>; dabs: string[] }> {
  const map = new Map<string, string>();
  const dabs = new Set<string>();
  const redirects: { from: string; to: string }[] = [];
  let cont: Record<string, string> = {};
  for (let round = 0; round < 50; round++) {
    const d = await call(site.api, { action: 'query', titles: title, generator: 'links', gpllimit: 'max', prop: 'pageprops', ppprop: 'disambiguation', redirects: true, ...cont });
    for (const r of d.query?.redirects || []) redirects.push({ from: r.from, to: r.to });
    for (const p of d.query?.pages || []) if (p.pageprops && 'disambiguation' in p.pageprops) dabs.add(p.title);
    if (!d.continue) break;
    cont = d.continue;
  }
  for (const d of dabs) map.set(d, d);
  for (const r of redirects) if (dabs.has(r.to)) map.set(r.from, r.to);
  return { map, dabs: [...dabs].sort((a, b) => a.localeCompare(b)) };
}

export interface DisambigAnalysis { title: string; revid: number; timestamp: string; text: string; links: LinkOccurrence[]; dabs: string[]; hidden: string[] }

export async function findDisambigLinks(site: SiteInfo, title: string): Promise<DisambigAnalysis> {
  const page = await readPage(site, title);
  if (!page) throw new WikiError('missingtitle', `${title} does not exist.`);
  const { map, dabs } = await linkedDisambigs(site, page.title);
  const links = parseLinks(page.text, site).flatMap((l) => {
    const dab = map.get(l.key);
    return dab ? [{ ...l, dab }] : [];
  });
  const found = new Set(links.map((l) => l.dab));
  return { title: page.title, revid: page.revid, timestamp: page.timestamp, text: page.text, links, dabs, hidden: dabs.filter((d) => !found.has(d)) };
}

export interface DuplicateAnalysis { title: string; revid: number; timestamp: string; text: string; links: LinkOccurrence[]; firsts: LinkOccurrence[] }

export async function analyzeDuplicates(site: SiteInfo, title: string, perSection = false): Promise<DuplicateAnalysis> {
  const page = await readPage(site, title);
  if (!page) throw new WikiError('missingtitle', `${title} does not exist.`);
  const all = parseLinks(page.text, site, DUP_SKIP);
  const links = findDuplicateLinks(page.text, site, { perSection });
  const ids = new Set(links.map((l) => l.first));
  return { title: page.title, revid: page.revid, timestamp: page.timestamp, text: page.text, links, firsts: all.filter((l) => ids.has(l.id)) };
}

function plainLine(line: string): string {
  return line
    .replace(/^[*#:;]+\s*/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<ref[^>]*\/>|<ref[\s\S]*?<\/ref>/gi, '')
    .replace(/\{\{[^{}]*\}\}/g, '')
    .replace(/\[\[(?:[^\[\]|]*\|)?([^\[\]]*)\]\]/g, '$1')
    .replace(/'{2,}/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function disambigEntries(text: string, site: Site, self?: string): { target: string; description: string }[] {
  const out: { target: string; description: string }[] = [];
  const seen = new Set<string>(self ? [self] : []);
  const add = (raw: string, description: string) => {
    const key = linkKey(site, raw);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push({ target: key, description });
  };
  const clean = text.replace(/<!--[\s\S]*?-->/g, '');
  for (const line of clean.split('\n')) {
    if (!/^[*#]/.test(line)) continue;
    const m = line.match(/\[\[([^\[\]|\n]+)(?:\|[^\[\]\n]*)?\]\]/);
    if (m) add(m[1], plainLine(line));
  }
  for (const m of clean.matchAll(LINK_RE)) add(m[1], '');
  return out;
}

export async function disambigOptions(site: SiteInfo, title: string): Promise<{ title: string; options: DabOption[] }> {
  const page = await readPage(site, title, true);
  if (!page) throw new WikiError('missingtitle', `${title} does not exist.`);
  const entries = disambigEntries(page.text, site, page.title).slice(0, 500);
  const info = new Map<string, { missing: boolean; disambig: boolean; redirect: boolean }>();
  for (const part of chunks(entries.map((e) => e.target), 50)) {
    const d = await call(site.api, { action: 'query', titles: part.join('|'), prop: 'info|pageprops', ppprop: 'disambiguation' }, { post: true });
    const norm = new Map<string, string>((d.query?.normalized || []).map((n: { from: string; to: string }) => [n.to, n.from]));
    for (const p of d.query?.pages || []) {
      const v = { missing: !!p.missing, disambig: !!(p.pageprops && 'disambiguation' in p.pageprops), redirect: !!p.redirect };
      info.set(p.title, v);
      const from = norm.get(p.title);
      if (from) info.set(from, v);
    }
  }
  return {
    title: page.title,
    options: entries.map((e) => ({ ...e, ...(info.get(e.target) || { missing: false, disambig: false, redirect: false }) })),
  };
}

const same = (a: string, b: string) => ucfirst(a.replace(/_/g, ' ').trim()) === ucfirst(b.replace(/_/g, ' ').trim());

export function applyLinkChoices(text: string, choices: LinkChoice[], site?: Site): ChoiceResult {
  let out = text;
  let applied = 0;
  let retargeted = 0;
  let unlinked = 0;
  let skipped = 0;
  const sorted = [...choices].filter((c) => c.action !== 'keep').sort((a, b) => b.start - a.start);
  let floor = Infinity;
  for (const c of sorted) {
    const m = c.raw.match(/^\[\[([^\[\]|\n]+)(?:\|([^\[\]\n]*))?\]\]$/);
    if (!m || c.end > floor || out.slice(c.start, c.end) !== c.raw) { skipped++; continue; }
    const written = m[1].trim().replace(/^:/, '');
    const shown = m[2] === undefined || m[2] === '' ? written : m[2];
    let rep: string;
    if (c.action === 'unlink') {
      rep = shown;
      unlinked++;
    } else {
      const to = (c.to || '').replace(/_/g, ' ').trim();
      if (!to || /[\[\]|{}<>\n]/.test(to)) { skipped++; continue; }
      const ns = site ? splitTitle(site as SiteInfo, to).ns : 0;
      const target = ns === 6 || ns === 14 ? `:${to}` : to;
      rep = same(to, shown) && ns === 0 ? `[[${shown}]]` : `[[${target}|${shown}]]`;
      retargeted++;
    }
    out = out.slice(0, c.start) + rep + out.slice(c.end);
    floor = c.start;
    applied++;
  }
  return { text: out, applied, retargeted, unlinked, skipped };
}

export async function disambigLinkPages(site: SiteInfo, limit = 500): Promise<{ titles: string[]; pairs: { page: string; dab: string }[]; truncated: boolean }> {
  const rows: { title: string; value: string }[] = [];
  let cont: Record<string, string> = {};
  let truncated = false;
  for (;;) {
    const d = await call(site.api, { action: 'query', list: 'querypage', qppage: 'DisambiguationPageLinks', qplimit: Math.min(500, limit - rows.length), ...cont });
    for (const r of d.query?.querypage?.results || []) rows.push({ title: r.title, value: String(r.value ?? '') });
    if (!d.continue) break;
    if (rows.length >= limit) { truncated = true; break; }
    cont = d.continue;
  }
  const ids = [...new Set(rows.map((r) => r.value).filter((v) => /^\d+$/.test(v)))];
  const byId = new Map<string, string>();
  for (const part of chunks(ids, 50)) {
    const d = await call(site.api, { action: 'query', pageids: part.join('|') }, { post: true });
    for (const p of d.query?.pages || []) if (p.title && !p.missing) byId.set(String(p.pageid), p.title);
  }
  const pairs = rows.map((r) => (byId.has(r.value) ? { page: byId.get(r.value)!, dab: r.title } : { page: r.title, dab: '' }));
  return { titles: [...new Set(pairs.map((p) => p.page))], pairs, truncated };
}
