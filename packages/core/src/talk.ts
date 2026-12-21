import { authedCall, csrfToken, type Token } from './auth';
import { TtlCache, pageChanged } from './cache';
import { call, chunks, WikiError } from './http';
import { splitTitle, type SiteInfo } from './sites';

export interface TalkLocale {
  months: string[][];
  utc: string[];
  offsetMinutes: number;
  digits: string;
  userPrefixes: string[];
  specialPrefixes: string[];
  unsigned: string[];
  outdent: string[];
}

export interface TalkComment {
  start: number;
  end: number;
  text: string;
  prefix: string;
  depth: number;
  author: string | null;
  time: number | null;
  timeText: string | null;
}

export interface TalkThread {
  heading: string;
  key: string;
  occurrence: number;
  level: number;
  start: number;
  end: number;
  text: string;
  bytes: number;
  comments: TalkComment[];
  firstTime: number | null;
  lastTime: number | null;
  authors: string[];
}

export interface ParsedTalk {
  text: string;
  headerEnd: number;
  threads: TalkThread[];
}

const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export const DEFAULT_TALK_LOCALE: TalkLocale = {
  months: EN_MONTHS.map((m) => [m, m.slice(0, 3)]),
  utc: ['UTC'],
  offsetMinutes: 0,
  digits: '0123456789',
  userPrefixes: ['User', 'User talk'],
  specialPrefixes: ['Special'],
  unsigned: ['unsigned', 'unsigned2', 'unsigned ip', 'unsignedip'],
  outdent: ['od', 'outdent'],
};

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const flexSpace = (s: string) => escRe(s.trim()).replace(/(?:\\ |[ _])+/g, '[ _]+');
const fold = (s: string) => s.normalize('NFD').toLowerCase().replace(/\.$/, '');
const uniq = <T>(xs: T[]) => [...new Set(xs)];

export function digitValue(ch: string): number {
  const cp = ch.codePointAt(0)!;
  let first = cp;
  while (first > 0 && /\p{Nd}/u.test(String.fromCodePoint(first - 1))) first--;
  return (cp - first) % 10;
}

export const talkNumber = (s: string) => Number([...s].map((c) => (/\p{Nd}/u.test(c) ? String(digitValue(c)) : c)).join(''));

export function localDigits(n: number | string, digits: string): string {
  const d = [...digits];
  if (d.length !== 10) return String(n);
  return String(n).replace(/[0-9]/g, (x) => d[Number(x)]);
}

interface TimeMatchers { res: { re: RegExp; order: 'tdmy' | 'tmdy' | 'dmyt' }[]; month: Map<string, number> }
const matcherCache = new WeakMap<TalkLocale, TimeMatchers>();

function matchers(loc: TalkLocale): TimeMatchers {
  const hit = matcherCache.get(loc);
  if (hit) return hit;
  const month = new Map<string, number>();
  const names: string[] = [];
  const add = (name: string, i: number) => {
    const n = name.trim().replace(/\.$/, '');
    if (!n) return;
    month.set(fold(n), i);
    names.push(n);
  };
  loc.months.forEach((list, i) => list.forEach((n) => add(n, i)));
  EN_MONTHS.forEach((m, i) => { add(m, i); add(m.slice(0, 3), i); });
  const alt = uniq(names).sort((a, b) => b.length - a.length).map((n) => escRe(n).normalize('NFC')).join('|');
  const D = '\\p{Nd}';
  const M = `(${alt})\\.?`;
  const TZ = '\\s*\\(([^()\\n]{1,16})\\)';
  const out: TimeMatchers = {
    month,
    res: [
      { order: 'tdmy', re: new RegExp(`(${D}{1,2}):(${D}{2}),?\\s*(${D}{1,2})\\.?\\s+${M},?\\s+(${D}{4})${TZ}`, 'giu') },
      { order: 'tmdy', re: new RegExp(`(${D}{1,2}):(${D}{2}),?\\s*${M}\\s+(${D}{1,2}),?\\s+(${D}{4})${TZ}`, 'giu') },
      { order: 'dmyt', re: new RegExp(`(${D}{1,2})\\.?\\s+${M}\\s+(${D}{4}),?\\s+(${D}{1,2}):(${D}{2})${TZ}`, 'giu') },
    ],
  };
  matcherCache.set(loc, out);
  return out;
}

export interface SigTime { index: number; length: number; time: number; text: string }

export function findSigTimes(line: string, loc: TalkLocale = DEFAULT_TALK_LOCALE): SigTime[] {
  const m = matchers(loc);
  const src = line.normalize('NFC');
  const out: SigTime[] = [];
  for (const { re, order } of m.res) {
    re.lastIndex = 0;
    for (let x = re.exec(src); x; x = re.exec(src)) {
      const [h, mi, d, mo, y, tz] = order === 'tdmy' ? [x[1], x[2], x[3], x[4], x[5], x[6]]
        : order === 'tmdy' ? [x[1], x[2], x[4], x[3], x[5], x[6]]
          : [x[4], x[5], x[1], x[2], x[3], x[6]];
      const mon = m.month.get(fold(mo));
      const [H, Mi, Dd, Y] = [h, mi, d, y].map(talkNumber);
      if (mon === undefined || H > 23 || Mi > 59 || Dd < 1 || Dd > 31) continue;
      const isUtc = loc.utc.some((u) => fold(u) === fold(tz.trim())) || /^utc$/i.test(tz.trim());
      const time = Date.UTC(Y, mon, Dd, H, Mi) - (isUtc ? 0 : loc.offsetMinutes * 60_000);
      out.push({ index: x.index, length: x[0].length, time, text: x[0] });
    }
  }
  return out.sort((a, b) => a.index - b.index).filter((s, i, all) => !all.slice(0, i).some((p) => p.index + p.length > s.index));
}

export function formatSigTime(ms: number, loc: TalkLocale = DEFAULT_TALK_LOCALE): string {
  const d = new Date(ms + loc.offsetMinutes * 60_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const tz = loc.offsetMinutes ? '' : loc.utc[loc.utc.length - 1] || 'UTC';
  const s = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}, ${d.getUTCDate()} ${loc.months[d.getUTCMonth()]?.[0] || EN_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  return localDigits(s, loc.digits) + (tz ? ` (${tz})` : '');
}

export function maskWikitext(text: string): string {
  const blank = (s: string) => s.replace(/[^\n]/g, ' ');
  return text
    .replace(/<!--[\s\S]*?(?:-->|$)/g, blank)
    .replace(/<(nowiki|pre|syntaxhighlight|source|math|code)\b[^>]*?(?:\/>|>[\s\S]*?<\/\1\s*>)/gi, blank);
}

export const normUser = (u: string) => {
  const t = u.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

const decodeNum = (s: string) => s.replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_m, n: string) => String.fromCodePoint(parseInt(n, 16)));

interface AuthorRes { link: RegExp; unsigned: RegExp | null; outdent: RegExp | null }
const authorCache = new WeakMap<TalkLocale, AuthorRes>();
function authorRes(loc: TalkLocale): AuthorRes {
  const hit = authorCache.get(loc);
  if (hit) return hit;
  const users = uniq([...loc.userPrefixes, 'User', 'User talk']).filter(Boolean).sort((a, b) => b.length - a.length).map(flexSpace).join('|');
  const special = uniq([...loc.specialPrefixes, 'Special']).filter(Boolean).map(flexSpace).join('|');
  const tpl = (names: string[]) => (names.filter((n) => n.trim()).length ? names.filter((n) => n.trim()).map(flexSpace).join('|') : null);
  const un = tpl(loc.unsigned);
  const od = tpl(loc.outdent);
  const out: AuthorRes = {
    link: new RegExp(`\\[\\[\\s*:?\\s*(?:(?:${users})\\s*:\\s*|(?:${special})\\s*:\\s*[^/\\]|\\n]+/\\s*)([^|\\]#/\\n]+)`, 'giu'),
    unsigned: un ? new RegExp(`\\{\\{\\s*(?:subst:\\s*)?(?:${un})\\s*\\|\\s*(?:1\\s*=\\s*)?([^|}]+)`, 'giu') : null,
    outdent: od ? new RegExp(`^\\s*\\{\\{\\s*(?:${od})\\s*[|}]`, 'iu') : null,
  };
  authorCache.set(loc, out);
  return out;
}

function authorOf(rawLine: string, before: number, loc: TalkLocale): string | null {
  const r = authorRes(loc);
  const head = decodeNum(rawLine.slice(0, before));
  let who: string | null = null;
  for (const m of head.matchAll(r.link)) who = m[1];
  if (!who && r.unsigned) for (const m of decodeNum(rawLine).matchAll(r.unsigned)) who = m[1];
  return who ? normUser(who) : null;
}

export const byteLength = (s: string) => new TextEncoder().encode(s).length;

const HEADING = /^(={1,6})(.+?)(={1,6})[ \t]*$/;
export const cleanHeading = (raw: string) => raw.replace(/<!--[\s\S]*?-->/g, '').trim().replace(/^=+|=+$/g, '').trim();

function splitComments(text: string, masked: string, from: number, to: number, loc: TalkLocale): TalkComment[] {
  const out: TalkComment[] = [];
  const od = authorRes(loc).outdent;
  let start = -1;
  let pos = from;
  const push = (end: number, author: string | null, time: number | null, timeText: string | null) => {
    if (start < 0) return;
    const body = text.slice(start, end);
    const first = body.split('\n', 1)[0];
    const prefix = od?.test(first) ? '' : (/^[:*#]+/.exec(first)?.[0] ?? '');
    out.push({ start, end, text: body, prefix, depth: prefix.length, author, time, timeText });
    start = -1;
  };
  while (pos < to) {
    let nl = text.indexOf('\n', pos);
    if (nl < 0 || nl > to) nl = to;
    const line = text.slice(pos, nl);
    if (start < 0 && line.trim()) start = pos;
    if (start >= 0) {
      const times = findSigTimes(masked.slice(pos, nl), loc);
      const last = times[times.length - 1];
      if (last) push(nl, authorOf(line, last.index, loc), last.time, last.text);
    }
    pos = nl + 1;
  }
  if (start >= 0) {
    let end = to;
    while (end > start && /\s/.test(text[end - 1])) end--;
    if (end > start) push(end, null, null, null);
  }
  return out;
}

export function parseTalk(text: string, loc: TalkLocale = DEFAULT_TALK_LOCALE): ParsedTalk {
  const masked = maskWikitext(text);
  const heads: { start: number; lineEnd: number; level: number }[] = [];
  let s = 0;
  while (s <= text.length) {
    let e = text.indexOf('\n', s);
    if (e < 0) e = text.length;
    const m = HEADING.exec(masked.slice(s, e));
    if (m && m[2].trim()) {
      const level = Math.min(m[1].length, m[3].length);
      if (level <= 2) heads.push({ start: s, lineEnd: e, level });
    }
    s = e + 1;
  }
  const seen = new Map<string, number>();
  const threads: TalkThread[] = heads.map((h, i) => {
    const end = i + 1 < heads.length ? heads[i + 1].start : text.length;
    const heading = cleanHeading(text.slice(h.start, h.lineEnd));
    const occurrence = seen.get(heading) ?? 0;
    seen.set(heading, occurrence + 1);
    const comments = splitComments(text, masked, Math.min(h.lineEnd + 1, end), end, loc);
    const times = masked.slice(h.start, end).split('\n').flatMap((l) => findSigTimes(l, loc).map((x) => x.time));
    const body = text.slice(h.start, end);
    return {
      heading, key: occurrence ? `${heading} #${occurrence + 1}` : heading, occurrence, level: h.level,
      start: h.start, end, text: body, bytes: byteLength(body), comments,
      firstTime: times.length ? Math.min(...times) : null,
      lastTime: times.length ? Math.max(...times) : null,
      authors: uniq(comments.map((c) => c.author).filter((a): a is string => Boolean(a))),
    };
  });
  return { text, headerEnd: heads.length ? heads[0].start : text.length, threads };
}

export interface ArchiveRules { olderThanDays: number; keepAtLeast: number; pinTemplates: string[]; minComments?: number }
export type ThreadStatus = 'old' | 'recent' | 'undated' | 'pinned' | 'keep';

export function pinnedRe(names: string[]): RegExp {
  const alts = names.map((n) => n.trim()).filter(Boolean).map(flexSpace);
  return new RegExp(`\\{\\{\\s*(?:${alts.length ? alts.join('|') : '(?!)'})\\s*(?:\\||\\}\\})|\\[\\[User:DoNotArchiveUntil\\]\\]`, 'iu');
}

export function applyKeep<S extends string>(p: ParsedTalk, st: S[], keep: number, isCandidate: (i: number) => boolean, kept: S): S[] {
  const out = [...st];
  const total = p.threads.filter((t) => t.level === 2).length;
  const cand = p.threads.map((_, i) => i).filter(isCandidate).sort((a, b) => (p.threads[b].lastTime ?? 0) - (p.threads[a].lastTime ?? 0));
  let leaving = cand.length;
  for (const i of cand) {
    if (total - leaving >= keep) break;
    out[i] = kept;
    leaving--;
  }
  return out;
}

export function threadStatuses(p: ParsedTalk, o: ArchiveRules, now = Date.now()): ThreadStatus[] {
  const pin = pinnedRe(o.pinTemplates);
  const cutoff = now - o.olderThanDays * 86_400_000;
  const st: ThreadStatus[] = p.threads.map((t) => {
    if (t.level !== 2) return 'keep';
    if (pin.test(t.text)) return 'pinned';
    if (t.lastTime === null) return 'undated';
    if (o.minComments && t.comments.filter((c) => c.time !== null).length < o.minComments) return 'recent';
    return t.lastTime < cutoff ? 'old' : 'recent';
  });
  return applyKeep(p, st, o.keepAtLeast, (i) => st[i] === 'old', 'keep');
}

export type ArchiveKind = 'numbered' | 'dated';

export function archiveKind(pattern: string): ArchiveKind | null {
  const p = pattern.trim();
  if (!p.startsWith('{page}/') || /[[\]|#<>\n{}]/.test(p.replace(/\{(page|n|year|month|monthname)\}/g, ''))) return null;
  const n = (p.match(/\{n\}/g) || []).length;
  const y = /\{year\}/.test(p);
  if (n === 1 && !y && !/\{month(name)?\}/.test(p)) return 'numbered';
  if (n === 0 && y) return 'dated';
  return null;
}

export interface ArchiveNaming { pattern: string; page: string; digits: string | null; months: string[][] }

export function archiveName(a: ArchiveNaming, v: { n?: number; time?: number }): string {
  const d = (x: number | string) => (a.digits ? localDigits(x, a.digits) : String(x));
  const date = v.time !== undefined ? new Date(v.time) : null;
  return a.pattern
    .replace(/\{page\}/g, a.page)
    .replace(/\{n\}/g, d(v.n ?? 1))
    .replace(/\{year\}/g, date ? d(date.getUTCFullYear()) : '')
    .replace(/\{month\}/g, date ? d(String(date.getUTCMonth() + 1).padStart(2, '0')) : '')
    .replace(/\{monthname\}/g, date ? (a.months[date.getUTCMonth()]?.[0] || EN_MONTHS[date.getUTCMonth()]) : '');
}

export function archiveSortKey(a: ArchiveNaming, title: string): number | null {
  const parts = a.pattern.replace(/\{page\}/g, '\u0000').split(/(\{n\}|\{year\}|\{month\}|\{monthname\})/);
  const groups: string[] = [];
  const src = parts.map((x) => {
    if (x === '{n}' || x === '{year}' || x === '{month}') { groups.push(x); return '(\\p{Nd}+)'; }
    if (x === '{monthname}') { groups.push(x); return '([^/]+?)'; }
    return x.split('\u0000').map(escRe).join(escRe(a.page));
  }).join('');
  const m = new RegExp(`^${src}$`, 'u').exec(title.normalize('NFC'));
  if (!m) return null;
  let n = 0, y = 0, mo = 0;
  groups.forEach((g, i) => {
    const v = m[i + 1];
    if (g === '{n}') n = talkNumber(v);
    else if (g === '{year}') y = talkNumber(v);
    else if (g === '{month}') mo = talkNumber(v);
    else {
      const f = fold(v);
      const k = a.months.findIndex((list) => list.some((x) => fold(x) === f));
      const e = EN_MONTHS.findIndex((x) => fold(x) === f);
      mo = (k >= 0 ? k : e) + 1;
    }
  });
  if ([n, y, mo].some((x) => !Number.isFinite(x))) return null;
  return groups.includes('{n}') ? n : y * 100 + mo;
}

export const archivePrefix = (pattern: string, page: string) => pattern.replace(/\{page\}/g, page).split(/\{(?:n|year|month|monthname)\}/)[0];

export interface ExistingArchive { title: string; key: number; bytes: number }

export interface ArchiveTexts { newHeader: string; linksLabel: string }

export interface ArchivePlanInput {
  talk: ParsedTalk;
  title: string;
  selected: number[];
  naming: ArchiveNaming;
  archives: ExistingArchive[];
  texts: Record<string, string | null>;
  maxBytes: number;
  header: ArchiveTexts;
  boxTemplate: string | null;
  boxNames: string[];
  counterTemplates: string[];
}

export interface ArchiveAssignment { index: number; key: string; heading: string; bytes: number; lastTime: number | null; target: string }
export interface ArchiveEdit { title: string; before: string; after: string; isNew: boolean; threads: number }
export interface ArchivePlan { assignments: ArchiveAssignment[]; edits: ArchiveEdit[]; targets: string[]; newTitles: string[] }

export const ARCHIVE_LINKS_MARK = '<!-- archive-links -->';

function bumpCounters(header: string, n: number, names: string[], digits: string | null): string {
  let out = header;
  for (const name of names.map((x) => x.trim()).filter(Boolean)) {
    const re = new RegExp(`(\\{\\{\\s*${flexSpace(name)}\\b[^]*?\\|\\s*(?:counter|current-index)\\s*=\\s*)(\\p{Nd}+)`, 'iu');
    out = out.replace(re, (_m, pre: string, cur: string) => {
      const v = Math.max(talkNumber(cur) || 0, n);
      const bn = /[^0-9]/.test(cur);
      return `${pre}${bn && digits ? localDigits(v, digits) : v}`;
    });
  }
  return out;
}

export function buildArchivePlan(i: ArchivePlanInput): ArchivePlan {
  const { talk, title, naming } = i;
  const kind = archiveKind(naming.pattern);
  if (!kind) throw new WikiError('badpattern', 'Bad archive pattern.');
  const sel = uniq(i.selected).filter((x) => talk.threads[x]).sort((a, b) => a - b);
  const header = (k: number, name: string) => {
    const prev = kind === 'numbered' && k > 1 ? archiveName(naming, { n: k - 1 }) : '';
    const text = i.header.newHeader.split('\n').filter((l) => prev || !l.includes('{prev}')).join('\n')
      .replace(/\{page\}/g, title).replace(/\{prev\}/g, prev ? `[[${prev}]]` : '').replace(/\{archive\}/g, name).trim();
    return text ? `${text}\n\n` : '';
  };
  const assignments: ArchiveAssignment[] = [];
  const existing = new Map(i.archives.map((a) => [a.title, a]));
  if (kind === 'numbered') {
    const latest = i.archives.length ? i.archives.reduce((a, b) => (b.key > a.key ? b : a)) : null;
    let n = latest ? latest.key : 1;
    let isNew = !latest;
    let size = latest ? latest.bytes : byteLength(header(n, archiveName(naming, { n })));
    let used = 0;
    for (const idx of sel) {
      const t = talk.threads[idx];
      const b = byteLength(t.text.replace(/\s+$/, '')) + 2;
      if (size + b > i.maxBytes && (used > 0 || !isNew)) {
        n += 1;
        isNew = true;
        size = byteLength(header(n, archiveName(naming, { n })));
        used = 0;
      }
      size += b;
      used++;
      assignments.push({ index: idx, key: t.key, heading: t.heading, bytes: t.bytes, lastTime: t.lastTime, target: archiveName(naming, { n }) });
    }
  } else {
    for (const idx of sel) {
      const t = talk.threads[idx];
      if (t.lastTime === null) continue;
      assignments.push({ index: idx, key: t.key, heading: t.heading, bytes: t.bytes, lastTime: t.lastTime, target: archiveName(naming, { time: t.lastTime }) });
    }
  }
  const byTarget = new Map<string, number[]>();
  for (const a of assignments) byTarget.set(a.target, [...(byTarget.get(a.target) ?? []), a.index]);
  const keyOf = (name: string) => archiveSortKey(naming, name) ?? 0;
  const targets = [...byTarget.keys()].sort((a, b) => keyOf(a) - keyOf(b));
  const edits: ArchiveEdit[] = [];
  const newTitles: string[] = [];
  for (const target of targets) {
    const idxs = byTarget.get(target)!;
    const threads = idxs.map((x) => talk.threads[x]).sort((a, b) => (kind === 'dated' ? (a.lastTime ?? 0) - (b.lastTime ?? 0) : 0));
    const body = threads.map((t) => t.text.replace(/\s+$/, '')).join('\n\n');
    const has = existing.has(target) && i.texts[target] !== null && i.texts[target] !== undefined;
    const before = has ? i.texts[target]! : '';
    const after = has ? `${before.replace(/\s+$/, '')}${before.trim() ? '\n\n' : ''}${body}\n` : `${header(keyOf(target), target)}${body}\n`;
    if (!has) newTitles.push(target);
    edits.push({ title: target, before, after, isNew: !has, threads: idxs.length });
  }
  const drop = new Set(assignments.map((a) => a.index));
  const maxKey = Math.max(0, ...i.archives.map((a) => a.key), ...targets.map(keyOf));
  let head = kind === 'numbered' ? bumpCounters(talk.text.slice(0, talk.headerEnd), maxKey, i.counterTemplates, naming.digits) : talk.text.slice(0, talk.headerEnd);
  const kept = talk.threads.filter((_, x) => !drop.has(x)).map((t) => t.text);
  if (assignments.length) {
    const all = uniq([...i.archives.map((a) => a.title), ...targets]).sort((a, b) => keyOf(a) - keyOf(b));
    const label = (name: string) => {
      if (kind === 'numbered') return naming.digits ? localDigits(keyOf(name), naming.digits) : String(keyOf(name));
      return name.slice(archivePrefix(naming.pattern, title).length) || name;
    };
    const linksLine = `${ARCHIVE_LINKS_MARK}${i.header.linksLabel} ${all.map((t) => `[[${t}|${label(t)}]]`).join(', ')}`;
    const box = i.boxTemplate?.trim() || null;
    const boxNames = uniq([...i.boxNames, ...(box ? [box] : [])]).map((x) => x.trim()).filter(Boolean);
    const hasBox = boxNames.length > 0 && new RegExp(`\\{\\{\\s*(?:${boxNames.map(flexSpace).join('|')})\\s*[|}]`, 'iu').test(head);
    if (head.includes(ARCHIVE_LINKS_MARK)) {
      head = head.replace(new RegExp(`${escRe(ARCHIVE_LINKS_MARK)}[^\\n]*`), () => linksLine);
    } else if (!hasBox) {
      const add = box ? `{{${box}}}` : linksLine;
      const h = head.replace(/\s+$/, '');
      const m = /<\/noinclude>$/i.exec(h);
      head = m ? `${h.slice(0, m.index)}\n${add}${m[0]}\n\n` : `${h}${h ? '\n' : ''}${add}\n\n`;
    }
    edits.push({ title, before: talk.text, after: `${head}${kept.join('')}`.replace(/\s+$/, '') + '\n', isNew: false, threads: assignments.length });
  }
  return { assignments, edits, targets, newTitles };
}

export interface ReplyAnchor { heading: string; occurrence?: number; commentIndex?: number; author?: string | null; timeText?: string | null }

export function findThread(p: ParsedTalk, heading: string, occurrence = 0): TalkThread | null {
  return p.threads.find((t) => t.heading === heading && t.occurrence === occurrence) ?? null;
}

export function locateAnchor(p: ParsedTalk, a: ReplyAnchor): { thread: TalkThread; index: number } | null {
  let thread = findThread(p, a.heading, a.occurrence ?? 0);
  if (!thread) {
    const same = p.threads.filter((t) => t.heading === a.heading);
    if (same.length === 1) thread = same[0];
  }
  if (!thread) return null;
  const idx = a.commentIndex ?? -1;
  if (idx < 0) return { thread, index: -1 };
  const fp = (c: TalkComment) => (a.timeText ? c.timeText === a.timeText : true) && (a.author ? c.author === a.author : true);
  const c = thread.comments[idx];
  if (c && fp(c)) return { thread, index: idx };
  if (!a.timeText && !a.author) return null;
  const j = thread.comments.findIndex(fp);
  return j >= 0 ? { thread, index: j } : null;
}

export function indentReply(body: string, prefix: string): string {
  return body.replace(/\r\n?/g, '\n').split('\n').map((l) => l.trimEnd()).filter((l) => l.trim()).map((l) => prefix + l).join('\n');
}

export function withSignature(body: string, sign: boolean): string {
  const t = body.replace(/\s+$/, '');
  if (!sign || /~~~~\s*$/.test(t)) return t;
  return `${t} ~~~~`;
}

export function insertReply(p: ParsedTalk, at: { thread: TalkThread; index: number }, body: string, sign: boolean): { text: string; inserted: string; offset: number } {
  const { thread, index } = at;
  const cs = thread.comments;
  let prefix: string;
  let offset: number;
  if (index < 0 || !cs.length) {
    prefix = ':';
    const last = cs[cs.length - 1];
    offset = last ? last.end : thread.start + thread.text.replace(/\s+$/, '').length;
  } else {
    const parent = cs[index];
    prefix = `${parent.prefix.replace(/#/g, '*') || ''}:`;
    let j = index + 1;
    while (j < cs.length && cs[j].depth > parent.depth) j++;
    offset = cs[j - 1].end;
  }
  const inserted = indentReply(withSignature(body, sign), prefix);
  return { text: `${p.text.slice(0, offset)}\n${inserted}${p.text.slice(offset)}`, inserted, offset };
}

export function appendTopic(text: string, heading: string, body: string, sign: boolean): { text: string; inserted: string } {
  const inserted = `== ${heading.trim()} ==\n${withSignature(body.replace(/\r\n?/g, '\n').trim(), sign)}`;
  const base = text.replace(/\s+$/, '');
  return { text: `${base}${base ? '\n\n' : ''}${inserted}\n`, inserted };
}

export interface VoteGroup { label: string; words: string[] }
export interface VoteCount { label: string; count: number; users: string[] }
export interface VoteTally { groups: VoteCount[]; unsigned: number; voters: number }

export function parseVoteGroups(spec: string): VoteGroup[] {
  const out: VoteGroup[] = [];
  for (const raw of spec.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf(':');
    const label = (i > 0 ? line.slice(0, i) : line).trim();
    const words = (i > 0 ? line.slice(i + 1) : line).split(/[,،、]/).map((w) => w.trim()).filter(Boolean);
    if (label && words.length) out.push({ label, words });
  }
  return out;
}

export function commentVote(text: string, groups: VoteGroup[]): number {
  const masked = maskWikitext(text);
  let best = -1;
  let at = Infinity;
  groups.forEach((g, gi) => {
    for (const w of g.words) {
      const ww = flexSpace(w);
      const res = [
        new RegExp(`\\{\\{\\s*(?:${ww})\\s*[|}]`, 'iu'),
        new RegExp(`'''[^'\\n]{0,40}?(?<![\\p{L}\\p{M}])(?:${ww})(?![\\p{L}\\p{M}])[^'\\n]{0,40}?'''`, 'iu'),
      ];
      for (const re of res) {
        const m = re.exec(masked);
        if (m && m.index < at) { at = m.index; best = gi; }
      }
    }
  });
  return best;
}

export function tallyVotes(thread: TalkThread, groups: VoteGroup[]): VoteTally {
  const last = new Map<string, number>();
  let unsigned = 0;
  for (const c of thread.comments) {
    const g = commentVote(c.text, groups);
    if (g < 0) continue;
    if (!c.author) { unsigned++; continue; }
    last.set(c.author, g);
  }
  const out: VoteCount[] = groups.map((g) => ({ label: g.label, count: 0, users: [] }));
  for (const [u, g] of last) { out[g].count++; out[g].users.push(u); }
  return { groups: out, unsigned, voters: last.size };
}

const localeCache = new TtlCache<Promise<TalkLocale>>(6 * 3600_000);

export async function talkLocale(site: SiteInfo): Promise<TalkLocale> {
  const hit = localeCache.get(site.dbname);
  if (hit) return hit;
  const p = loadLocale(site);
  localeCache.set(site.dbname, p);
  p.catch(() => localeCache.dropPrefix(site.dbname));
  return p;
}

async function loadLocale(site: SiteInfo): Promise<TalkLocale> {
  const long = EN_MONTHS.map((m) => m.toLowerCase());
  const gen = long.map((m) => `${m}-gen`);
  const short = long.map((m) => m.slice(0, 3));
  const [msgs, info, digits] = await Promise.all([
    call(site.api, { action: 'query', meta: 'allmessages', ammessages: [...long, ...gen, ...short, 'timezone-utc'].join('|'), amlang: site.lang }),
    call(site.api, { action: 'query', meta: 'siteinfo', siprop: 'general' }),
    call(site.api, { action: 'expandtemplates', text: '{{formatnum:1234567890|NOSEP}}', prop: 'wikitext' }).catch(() => null),
  ]);
  const m = new Map<string, string>();
  for (const x of msgs.query?.allmessages || []) if (x.missing === undefined && typeof x.content === 'string') m.set(x.name, x.content.trim());
  const months = long.map((k, i) => uniq([m.get(k), m.get(gen[i]), m.get(short[i])].filter((x): x is string => !!x)));
  const g = info.query?.general || {};
  const tz = typeof g.timezone === 'string' ? g.timezone : 'UTC';
  const offset = Number(g.timeoffset) || 0;
  const raw = [...String(digits?.expandtemplates?.wikitext || '')];
  const local = raw.length === 10 && raw.every((c) => /\p{Nd}/u.test(c)) ? raw[9] + raw.slice(0, 9).join('') : '0123456789';
  const prefixes = (ids: number[]) => {
    const out: string[] = [];
    for (const id of ids) {
      const ns = site.namespaces.get(id);
      if (ns) out.push(ns.name, ns.canonical);
    }
    for (const [k, id] of site.lookup) if (ids.includes(id)) out.push(k);
    return uniq(out.filter(Boolean));
  };
  return {
    months: months.map((list, i) => (list.length ? list : [EN_MONTHS[i]])),
    utc: uniq(['UTC', m.get('timezone-utc') || ''].filter(Boolean)),
    offsetMinutes: tz === 'UTC' ? 0 : offset,
    digits: local,
    userPrefixes: prefixes([2, 3]),
    specialPrefixes: prefixes([-1]),
    unsigned: DEFAULT_TALK_LOCALE.unsigned,
    outdent: DEFAULT_TALK_LOCALE.outdent,
  };
}

export function withTemplates(loc: TalkLocale, o: { unsigned?: string[]; outdent?: string[] }): TalkLocale {
  if (!o.unsigned?.length && !o.outdent?.length) return loc;
  return { ...loc, unsigned: uniq([...loc.unsigned, ...(o.unsigned || [])]), outdent: uniq([...loc.outdent, ...(o.outdent || [])]) };
}

export interface TalkPage { title: string; ns: number; revid: number; text: string; timestamp: string }

export async function readTalkPage(site: SiteInfo, title: string): Promise<TalkPage | null> {
  const d = await call(site.api, { action: 'query', titles: title, prop: 'revisions', rvprop: 'content|ids|timestamp', rvslots: 'main', redirects: true });
  const p = d.query?.pages?.[0];
  if (!p || p.missing !== undefined || p.invalid !== undefined) return null;
  const rev = p.revisions?.[0];
  return { title: p.title, ns: p.ns, revid: rev?.revid ?? 0, text: rev?.slots?.main?.content ?? '', timestamp: rev?.timestamp ?? '' };
}

export async function findArchives(site: SiteInfo, naming: ArchiveNaming): Promise<ExistingArchive[]> {
  const full = archivePrefix(naming.pattern, naming.page);
  const { ns, rest } = splitTitle(site, full);
  const titles: string[] = [];
  let cont: Record<string, string> = {};
  for (let i = 0; i < 10; i++) {
    const d = await call(site.api, { action: 'query', list: 'allpages', apnamespace: ns, apprefix: rest, aplimit: 'max', ...cont });
    for (const p of d.query?.allpages || []) titles.push(p.title);
    if (!d.continue) break;
    cont = d.continue;
  }
  const found = titles.map((t) => ({ t, key: archiveSortKey(naming, t) })).filter((x): x is { t: string; key: number } => x.key !== null);
  const out: ExistingArchive[] = [];
  for (const part of chunks(found, 50)) {
    const d = await call(site.api, { action: 'query', titles: part.map((x) => x.t).join('|'), prop: 'info' });
    const len = new Map<string, number>((d.query?.pages || []).map((p: { title: string; length?: number }) => [p.title, p.length ?? 0]));
    for (const x of part) out.push({ title: x.t, key: x.key, bytes: len.get(x.t) ?? 0 });
  }
  return out.sort((a, b) => a.key - b.key);
}

export async function pageTexts(site: SiteInfo, titles: string[]): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {};
  for (const t of titles) out[t] = null;
  for (const part of chunks(titles, 50)) {
    if (!part.length) continue;
    const d = await call(site.api, { action: 'query', titles: part.join('|'), prop: 'revisions', rvprop: 'content', rvslots: 'main' });
    const rename = new Map<string, string>();
    for (const n of d.query?.normalized || []) rename.set(n.to, n.from);
    for (const p of d.query?.pages || []) {
      const key = rename.get(p.title) ?? p.title;
      out[key] = p.missing !== undefined ? null : (p.revisions?.[0]?.slots?.main?.content ?? '');
    }
  }
  return out;
}

export async function existingTemplates(site: SiteInfo, names: string[]): Promise<Set<string>> {
  const list = uniq(names.map((n) => n.trim()).filter(Boolean));
  if (!list.length) return new Set();
  const tplNs = site.namespaces.get(10)?.name || 'Template';
  const d = await call(site.api, { action: 'query', titles: list.map((n) => `${tplNs}:${n}`).join('|'), redirects: true });
  const q = d.query || {};
  const hop = new Map<string, string>([...(q.normalized || []), ...(q.redirects || [])].map((r: { from: string; to: string }) => [r.from, r.to]));
  const ok = new Set<string>((q.pages || []).filter((p: { missing?: boolean }) => p.missing === undefined).map((p: { title: string }) => p.title));
  const final = (t: string) => { let x = t; for (let k = 0; k < 5 && hop.has(x); k++) x = hop.get(x)!; return x; };
  return new Set(list.filter((n) => ok.has(final(`${tplNs}:${n}`))));
}

export async function saveTalkText(site: SiteInfo, token: Token, o: { title: string; text: string; summary: string; baseTimestamp?: string; createOnly?: boolean; nocreate?: boolean }): Promise<{ title: string; revid: number | null; nochange: boolean }> {
  const csrf = await csrfToken(site.api, token);
  const d = await authedCall(site.api, {
    action: 'edit', title: o.title, text: o.text, summary: o.summary, basetimestamp: o.baseTimestamp || undefined,
    createonly: o.createOnly || undefined, nocreate: o.nocreate || undefined, assert: 'user', token: csrf,
  }, token, true);
  const e = d.edit || {};
  if (e.result !== 'Success') throw new WikiError(e.captcha ? 'captcha' : 'editfailed', e.info || 'Edit failed');
  pageChanged(site.api, e.title || o.title);
  return { title: e.title || o.title, revid: e.newrevid ?? null, nochange: e.nochange !== undefined };
}
