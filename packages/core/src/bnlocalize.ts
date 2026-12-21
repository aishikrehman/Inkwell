
const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
export const toBnDigits = (s: string) => s.replace(/[0-9]/g, (d) => BN_DIGITS[+d]);
export const toAsciiDigits = (s: string) => s.replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)));

export const BN_MONTHS = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'].map((m) => m.normalize('NFC'));
const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const EN_SHORT: Record<string, number> = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Sept: 8, Oct: 9, Nov: 10, Dec: 11 };
export function bnOrdinalSuffix(n: number): string {
  if (n === 1 || n === 5 || n === 7 || n === 8 || n === 9 || n === 10) return 'ম';
  if (n === 2 || n === 3) return 'য়'.normalize('NFC');
  if (n === 4) return 'র্থ';
  if (n === 6) return 'ষ্ঠ';
  return 'তম';
}

const BN_LETTER = /[\u0981-\u0983\u0985-\u09B9\u09BC-\u09CE\u09D7\u09DC-\u09DF\u09F0\u09F1]/;
const LATIN = /[A-Za-z]/;

export interface Segment { text: string; protected: boolean }

const BLOCK_TAGS = new Set([
  'math', 'chem', 'ce', 'code', 'pre', 'syntaxhighlight', 'source', 'nowiki', 'ref', 'references', 'gallery', 'score',
  'timeline', 'graph', 'mapframe', 'maplink', 'templatedata', 'templatestyles', 'imagemap', 'hiero', 'inputbox',
  'categorytree', 'charinsert', 'includeonly', 'noinclude', 'onlyinclude', 'tt', 'kbd', 'samp', 'var', 'langconvert', 'indicator',
]);
const CAT_NS = /^(category|বিষয়শ্রেণী|শ্রেণী)$/i;
const FILE_NS = /^(file|image|media|চিত্র|ফাইল|মিডিয়া)$/i;
const INTERWIKI = /^([a-z]{2,3}(-[a-z0-9]+)*|simple|wikt|wiktionary|commons|c|s|q|d|m|n|b|v|voy|meta|mw|species|wikidata|wikisource|wikiquote|wikinews|wikibooks|wikiversity|wikivoyage|incubator|phab|toollabs|foundation|wmf|outreach)$/i;
const FILE_OPTION = /^\s*(thumb|thumbnail|frame|framed|frameless|border|left|right|center|centre|none|upright|baseline|middle|sub|super|text-top|text-bottom|top|bottom|\d*x?\d+\s*px|[^=|\s]+\s*=.*|[^\s]*\d[^\s]*)\s*$/i;

const norm = (s: string) => s.normalize('NFC');
const CAT_NS_N = new RegExp(norm(CAT_NS.source), 'i');
const FILE_NS_N = new RegExp(norm(FILE_NS.source), 'i');
function matchBraces(t: string, i: number): number {
  let depth = 0;
  let j = i;
  while (j < t.length) {
    if (t.startsWith('<!--', j)) { const e = t.indexOf('-->', j + 4); j = e < 0 ? t.length : e + 3; continue; }
    if (t[j] === '{' && t[j + 1] === '{') { depth++; j += 2; continue; }
    if (t[j] === '}' && t[j + 1] === '}') { depth--; j += 2; if (depth === 0) return j; continue; }
    j++;
  }
  return -1;
}
function matchLink(t: string, i: number): number {
  let depth = 0;
  let j = i;
  while (j < t.length) {
    if (t[j] === '[' && t[j + 1] === '[') { depth++; j += 2; continue; }
    if (t[j] === ']' && t[j + 1] === ']') { depth--; j += 2; if (depth === 0) return j; continue; }
    if (t[j] === '{' && t[j + 1] === '{') { const e = matchBraces(t, j); if (e < 0) return -1; j = e; continue; }
    if (t[j] === '\n' && t[j + 1] === '\n') return -1;
    j++;
  }
  return -1;
}
function topPipes(t: string, a: number, b: number): number[] {
  const out: number[] = [];
  let j = a;
  while (j < b) {
    if (t[j] === '[' && t[j + 1] === '[') { const e = matchLink(t, j); j = e < 0 || e > b ? j + 2 : e; continue; }
    if (t[j] === '{' && t[j + 1] === '{') { const e = matchBraces(t, j); j = e < 0 || e > b ? j + 2 : e; continue; }
    if (t[j] === '|') out.push(j);
    j++;
  }
  return out;
}

const RE_URL = /(?:https?|ftp):\/\/[^\s<>[\]{}|"]+/y;
const RE_EXT = /\[(?:(?:https?|ftp|irc|ircs|news|mailto):|\/\/)[^\s\]<>"]*/y;
const RE_ENTITY = /&(?:[a-zA-Z][a-zA-Z0-9]{1,30}|#\d{1,7}|#[xX][0-9a-fA-F]{1,6});/y;
const RE_MAGIC = /__[^_\s]{2,40}__/y;
const RE_MAGICLINK = /(?:ISBN|PMID|RFC)\s+[0-9Xx][0-9Xx\- ]*[0-9Xx]/y;
const RE_TAG = /<\/?([a-zA-Z][a-zA-Z0-9]*)\b[^<>]*>/y;

function at(re: RegExp, t: string, i: number): RegExpExecArray | null {
  re.lastIndex = i;
  return re.exec(t);
}
export function protectMask(t: string): Uint8Array {
  const mask = new Uint8Array(t.length);
  const prot = (a: number, b: number) => { for (let k = Math.max(0, a); k < Math.min(b, t.length); k++) mask[k] = 1; };

  const scan = (start: number, end: number) => {
    let i = start;
    while (i < end) {
      const c = t[i];
      if (c === '<') {
        if (t.startsWith('<!--', i)) { const e = t.indexOf('-->', i + 4); const stop = e < 0 ? t.length : e + 3; prot(i, stop); i = stop; continue; }
        const m = at(RE_TAG, t, i);
        if (m) {
          const name = m[1].toLowerCase();
          const close = m[0].startsWith('</');
          const selfClose = /\/>$/.test(m[0]);
          if (!close && !selfClose && BLOCK_TAGS.has(name)) {
            const re = new RegExp(`</${name}\\s*>`, 'ig');
            re.lastIndex = i + m[0].length;
            const cm = re.exec(t);
            const stop = cm ? cm.index + cm[0].length : t.length;
            prot(i, stop);
            i = stop;
            continue;
          }
          prot(i, i + m[0].length);
          i += m[0].length;
          continue;
        }
      } else if (c === '{' && t[i + 1] === '{') {
        const e = matchBraces(t, i);
        const stop = e < 0 ? t.length : e;
        prot(i, stop);
        i = stop;
        continue;
      } else if (c === '[' && t[i + 1] === '[') {
        const e = matchLink(t, i);
        if (e < 0) { prot(i, i + 2); i += 2; continue; }
        const inner0 = i + 2;
        const inner1 = e - 2;
        const pipes = topPipes(t, inner0, inner1);
        const target = t.slice(inner0, pipes.length ? pipes[0] : inner1).trim();
        const leadingColon = target.startsWith(':');
        const nsm = target.replace(/^:/, '').match(/^([^:]+):/);
        const ns = nsm ? nsm[1].trim() : '';
        if (!leadingColon && ns && (CAT_NS_N.test(ns) || (INTERWIKI.test(ns) && !FILE_NS_N.test(ns)))) { prot(i, e); i = e; continue; }
        if (!leadingColon && ns && FILE_NS_N.test(ns)) {
          const last = pipes.length ? pipes[pipes.length - 1] : -1;
          const cap = last >= 0 ? t.slice(last + 1, inner1) : '';
          if (last >= 0 && cap.trim() && !FILE_OPTION.test(cap)) {
            prot(i, last + 1);
            scan(last + 1, inner1);
            prot(inner1, e);
          } else prot(i, e);
          i = e;
          continue;
        }
        if (!pipes.length) { prot(i, e); i = e; continue; }
        prot(i, pipes[0] + 1);
        scan(pipes[0] + 1, inner1);
        prot(inner1, e);
        i = e;
        continue;
      } else if (c === '[') {
        const m = at(RE_EXT, t, i);
        if (m) {
          prot(i, i + m[0].length);
          const close = t.indexOf(']', i + m[0].length);
          const nl = t.indexOf('\n', i);
          if (close >= 0 && (nl < 0 || close < nl)) { scan(i + m[0].length, close); prot(close, close + 1); i = close + 1; } else i += m[0].length;
          continue;
        }
      } else if (c === 'h' || c === 'f') {
        const m = at(RE_URL, t, i);
        if (m) { prot(i, i + m[0].length); i += m[0].length; continue; }
      } else if (c === '&') {
        const m = at(RE_ENTITY, t, i);
        if (m) { prot(i, i + m[0].length); i += m[0].length; continue; }
      } else if (c === '_' && t[i + 1] === '_') {
        const m = at(RE_MAGIC, t, i);
        if (m) { prot(i, i + m[0].length); i += m[0].length; continue; }
      } else if (c === 'I' || c === 'P' || c === 'R') {
        const m = at(RE_MAGICLINK, t, i);
        if (m) { prot(i, i + m[0].length); i += m[0].length; continue; }
      }
      i++;
    }
  };
  scan(0, t.length);

  let tableDepth = 0;
  let pos = 0;
  while (pos <= t.length) {
    let nl = t.indexOf('\n', pos);
    if (nl < 0) nl = t.length;
    if (!mask[pos] || pos === nl) {
      const line = t.slice(pos, nl);
      const lead = line.length - line.trimStart().length;
      const s = line.trimStart();
      const p0 = pos + lead;
      if (s.startsWith('{|')) { tableDepth++; prot(pos, nl); }
      else if (tableDepth > 0 && s.startsWith('|}')) { tableDepth--; prot(pos, nl); }
      else if (tableDepth > 0 && s.startsWith('|-')) prot(pos, nl);
      else if (tableDepth > 0 && (s.startsWith('|') || s.startsWith('!'))) {
        const header = s.startsWith('!');
        const caption = s.startsWith('|+');
        const mark = caption ? 2 : 1;
        prot(pos, p0 + mark);
        const cells: [number, number][] = [];
        let cs = p0 + mark;
        for (let k = cs; k < nl; k++) {
          if (mask[k]) continue;
          if ((t[k] === '|' && t[k + 1] === '|' && !mask[k + 1]) || (header && t[k] === '!' && t[k + 1] === '!' && !mask[k + 1])) {
            cells.push([cs, k]);
            prot(k, k + 2);
            k++;
            cs = k + 1;
          }
        }
        cells.push([cs, nl]);
        for (const [a, b] of cells) {
          for (let k = a; k < b; k++) {
            if (mask[k]) continue;
            if (t[k] === '|') { prot(a, k + 1); break; }
          }
        }
      } else if (tableDepth === 0 && line.startsWith(' ') && line.trim()) prot(pos, nl);
      else if (/^#\s*(redirect|পুনর্নির্দেশ)/i.test(s)) prot(pos, nl);
    } else if (tableDepth > 0) {
      const s = t.slice(pos, nl).trimStart();
      if (s.startsWith('|}') && !mask[pos + (t.slice(pos, nl).length - s.length)]) tableDepth--;
    }
    pos = nl + 1;
  }
  return mask;
}

export function segment(t: string): Segment[] {
  const mask = protectMask(t);
  const out: Segment[] = [];
  let i = 0;
  while (i < t.length) {
    const p = mask[i] === 1;
    let j = i + 1;
    while (j < t.length && (mask[j] === 1) === p) j++;
    out.push({ text: t.slice(i, j), protected: p });
    i = j;
  }
  return out;
}

export type RuleId = 'chars' | 'zw' | 'nfc' | 'ordinals' | 'ampm' | 'units' | 'months' | 'digits' | 'dari' | 'spaces';
export interface RuleInfo { id: RuleId; label: string; hint: string }
export const RULES: RuleInfo[] = [
  { id: 'digits', label: 'ASCII digits → Bangla digits', hint: '1971 → ১৯৭১, not next to Latin words (COVID-19, Windows 10 stay)' },
  { id: 'months', label: 'English month names → Bangla', hint: 'January → জানুয়ারি, Jan → জানুয়ারি (short forms only next to a number)' },
  { id: 'ampm', label: 'AM / PM → পূর্বাহ্ণ / অপরাহ্ণ', hint: '10:30 AM → ১০:৩০ পূর্বাহ্ণ' },
  { id: 'units', label: 'Units after numbers', hint: 'km → কিমি, kg → কেজি, m → মিটার; % stays' },
  { id: 'ordinals', label: 'English ordinal suffixes', hint: '১st → ১ম, ২nd → ২য়, ৪th → ৪র্থ' },
  { id: 'dari', label: 'Full stop → দাঁড়ি (।)', hint: 'Only after a Bangla letter and before a space / line end; abbreviations and decimals skipped' },
  { id: 'spaces', label: 'Double spaces', hint: 'Two or more spaces inside a line → one' },
  { id: 'zw', label: 'ZWNJ / ZWJ junk', hint: 'Removes zero-width characters that join nothing (keeps র\u200D\u09CDয and real conjunct breaks)' },
  { id: 'nfc', label: 'Vowel-sign order / NFC', hint: 'Unicode NFC, vowel sign typed before its consonant, nukta after a vowel sign' },
  { id: 'chars', label: 'Wrong characters', hint: 'ASCII | or ৷ used as দাঁড়ি, Latin I / l after a Bangla word' },
];
export const RULE_ORDER: RuleId[] = ['chars', 'zw', 'nfc', 'ordinals', 'ampm', 'units', 'months', 'digits', 'dari', 'spaces'];

export interface Sample { before: string; after: string }
export interface LocalizeResult { text: string; counts: Record<RuleId, number>; samples: Record<RuleId, Sample[]>; segments: number; protectedChars: number }
interface Ctx { run: string; before: string; after: string; pre: string; post: string; lineStart: boolean; lineText: string }
function seeThrough(p: string): string {
  if (/^<\/?[a-zA-Z][^<>]*>$/.test(p) && !/^<\/?(ref|br|references)\b/i.test(p)) return '';
  if (/^&[#a-zA-Z0-9]+;$/.test(p)) return ' ';
  if (/^\]\]$/.test(p) || /^\[\[[^\[\]{}]*\|$/.test(p) || p === ']') return '';
  if (/^\[\[[^\[\]{}|]*\]\]$/.test(p) && !/^\[\[[^:\]]+:/.test(p)) return p.slice(2, -2);
  if (/^\[(?:https?:|ftp:)?\/\/\S*$/.test(p)) return ' ';
  return '\n';
}
function rep(s: string, re: RegExp, fn: (m: RegExpExecArray, s: string) => string | null, hit: (b: string, a: string) => void): string {
  let out = '';
  let last = 0;
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m[0] === '') { re.lastIndex++; continue; }
    const r = fn(m, s);
    if (r !== null && r !== m[0]) {
      out += s.slice(last, m.index) + r;
      last = m.index + m[0].length;
      hit(s.slice(Math.max(0, m.index - 12), m.index + m[0].length + 6), s.slice(Math.max(0, m.index - 12), m.index) + r + s.slice(m.index + m[0].length, m.index + m[0].length + 6));
    }
  }
  return out + s.slice(last);
}

const isBnLetter = (ch: string | undefined) => !!ch && BN_LETTER.test(ch);
const isLatin = (ch: string | undefined) => !!ch && LATIN.test(ch);
function prevWord(s: string, i: number): string {
  let j = i - 1;
  while (j >= 0 && /[ \t,()"'“”‘’]/.test(s[j])) j--;
  const end = j + 1;
  while (j >= 0 && /[^\s,()"'“”‘’]/.test(s[j])) j--;
  return s.slice(j + 1, end);
}
function nextWord(s: string, i: number): string {
  let j = i;
  while (j < s.length && /[ \t,()"'“”‘’]/.test(s[j])) j++;
  const start = j;
  while (j < s.length && /[^\s,()"'“”‘’]/.test(s[j])) j++;
  return s.slice(start, j);
}
const latinWord = (w: string) => /[A-Za-z]/.test(w) && !/[\u0980-\u09FF]/.test(w);

const WORD_CH = /[A-Za-z\u0981-\u0983\u0985-\u09B9\u09BC-\u09CE\u09D7\u09DC-\u09DF\u200C\u200D]/;
function letterWordBefore(s: string, i: number): string {
  let j = i - 1;
  let skipped = 0;
  while (j >= 0 && s[j] !== '\n' && !WORD_CH.test(s[j]) && skipped < 16) { j--; skipped++; }
  const end = j + 1;
  while (j >= 0 && WORD_CH.test(s[j])) j--;
  return s.slice(j + 1, end);
}
function letterWordAfter(s: string, i: number): string {
  let j = i;
  let skipped = 0;
  while (j < s.length && s[j] !== '\n' && !WORD_CH.test(s[j]) && skipped < 16) { j++; skipped++; }
  const start = j;
  while (j < s.length && WORD_CH.test(s[j])) j++;
  return s.slice(start, j);
}
const latinNeighbour = (s: string, a: number, b: number) => latinWord(letterWordBefore(s, a)) || latinWord(letterWordAfter(s, b));
function latinAround(s: string, c: Ctx, a: number, b: number): boolean {
  return latinNeighbour(c.pre + s + c.post, c.pre.length + a, c.pre.length + b);
}
const bnWord = (w: string) => /[\u0980-\u09FF]/.test(w);

const BN_NUM = '[0-9০-৯]';
const NUM_ANY = /[0-9০-৯]/;

const ABBR = new Set([
  'ডা', 'ড', 'মো', 'মোঃ', 'মি', 'মিস', 'মিসেস', 'সা', 'রা', 'আ', 'স', 'খ্রি', 'খ্রিঃ', 'খ্রিস্টপূ', 'পৃ', 'নং', 'লি', 'কো', 'প্রা', 'জে', 'অধ্যা',
  'ইঞ্জি', 'শা', 'মহা', 'মৃ', 'আনু', 'প্রফে', 'মোহা', 'মুহা', 'মুহ', 'আব্দু', 'শে', 'মৌ', 'অনু', 'পূ', 'উ', 'দ', 'ব', 'প', 'চ', 'বি', 'এ', 'সি', 'ডি', 'ই', 'এফ', 'জি', 'এইচ', 'আই',
  'কে', 'এল', 'এম', 'এন', 'ও', 'পি', 'কিউ', 'আর', 'এস', 'টি', 'ইউ', 'ভি', 'ডব্লিউ', 'এক্স', 'ওয়াই', 'জেড', 'জুনি', 'সিনি', 'লে', 'ক্যা', 'জেন',
  'কর্নে', 'বিগ্রে', 'সং', 'সম্পা', 'প্রকা', 'ডঃ', 'রহ', 'আঃ', 'রাঃ', 'সাঃ', 'ইং', 'বাং', 'হি', 'বঙ্গা', 'দ্র',
].map(norm));

const UNITS: [RegExp, string][] = ([
  ['km²|km2|sq\\.? ?km|square kilometres|square kilometers', 'বর্গকিমি'],
  ['km/h|kmph|km/hr', 'কিমি/ঘণ্টা'],
  ['mph', 'মাইল/ঘণ্টা'],
  ['m²|m2|sq\\.? ?m', 'বর্গমিটার'],
  ['km', 'কিমি'],
  ['kg', 'কেজি'],
  ['cm', 'সেমি'],
  ['mm', 'মিমি'],
  ['mg', 'মিগ্রা'],
  ['MW', 'মেগাওয়াট'],
  ['kW', 'কিলোওয়াট'],
  ['ha', 'হেক্টর'],
  ['ft', 'ফুট'],
  ['mi', 'মাইল'],
  ['m', 'মিটার'],
  ['g', 'গ্রাম'],
] as [string, string][]).map(([u, bn]) => [new RegExp(`(${BN_NUM}(?:[0-9০-৯.,]*${BN_NUM})?)(\\s?)(?:${u})(?![A-Za-z0-9²³/])`, 'g'), norm(bn)]);

type RuleFn = (s: string, c: Ctx, hit: (b: string, a: string) => void) => string;

const RULE_FNS: Record<RuleId, RuleFn> = {
  chars(s, c, hit) {
    s = rep(s, /৷/g, () => '।', hit);
    if (!/^\s*[|!{]/.test(c.lineText)) {
      s = rep(s, /\|/g, (m, str) => {
        const i = m.index;
        const prev = str[i - 1] === ' ' ? str[i - 2] : str[i - 1];
        const next = i + 1 < str.length ? str[i + 1] : c.after[0];
        return isBnLetter(prev) && (next === undefined || /\s/.test(next)) ? '।' : null;
      }, hit);
    }
    s = rep(s, /[Il]/g, (m, str) => {
      const i = m.index;
      const next = i + 1 < str.length ? str[i + 1] : c.after[0];
      return isBnLetter(str[i - 1]) && (next === undefined || /\s/.test(next)) ? '।' : null;
    }, hit);
    return s;
  },
  zw(s, _c, hit) {
    s = rep(s, /[\u200B\uFEFF]/g, () => '', hit);
    s = rep(s, /[\u200C\u200D]+/g, (m, str) => {
      const prev = str[m.index - 1];
      const next = str[m.index + m[0].length];
      const first = m[0][0];
      if (prev === '\u09CD' && first === '\u200C') return m[0].length === 1 ? null : first;
      const between = isBnLetter(prev) && isBnLetter(next);
      if (between) return m[0].length === 1 ? null : first;
      return '';
    }, hit);
    return s;
  },
  nfc(s, c, hit) {
    const startOk = (m: RegExpExecArray) => m.index > 0 || m[1] !== '' || c.before === '' || /[\s(“"]$/.test(c.before);
    s = rep(s, /(^|[^\u0980-\u09FF\u200C\u200D\]}>'])\u09C7([\u0995-\u09B9\u09DC-\u09DF])\u09BE/g, (m) => (startOk(m) ? `${m[1]}${m[2]}\u09CB` : null), hit);
    s = rep(s, /(^|[^\u0980-\u09FF\u200C\u200D\]}>'])([\u09BF\u09C7\u09C8])([\u0995-\u09B9\u09DC-\u09DF])/g, (m) => (startOk(m) ? `${m[1]}${m[3]}${m[2]}` : null), hit);
    s = rep(s, /([\u0995-\u09B9])([\u09BE-\u09CC])\u09BC/g, (m) => (/[\u09A1\u09A2\u09AF]/.test(m[1]) ? `${m[1]}\u09BC${m[2]}` : `${m[1]}${m[2]}`), hit);
    s = rep(s, /[\u0980-\u09FF\u200C\u200D]+/g, (m) => { const n = m[0].normalize('NFC'); return n === m[0] ? null : n; }, hit);
    return s;
  },
  ordinals(s, c, hit) {
    return rep(s, /([0-9০-৯]+)(st|nd|rd|th)(?![A-Za-z])/g, (m, str) => {
      const ascii = /[0-9]/.test(m[1]);
      if (ascii && latinAround(str, c, m.index, m.index + m[0].length)) return null;
      if (isLatin(str[m.index - 1])) return null;
      const n = parseInt(toAsciiDigits(m[1]), 10);
      return m[1] + bnOrdinalSuffix(n);
    }, hit);
  },
  ampm(s, c, hit) {
    return rep(s, /([0-9০-৯]{1,2}(?:[:.][0-9০-৯]{2})?)(\s?)(a\.m\.|p\.m\.|A\.M\.|P\.M\.|AM|PM|am|pm)(?![A-Za-z])/g, (m, str) => {
      if (isLatin(str[m.index - 1]) || /[-–0-9০-৯]/.test(str[m.index - 1] ?? '')) return null;
      if (latinAround(str, c, m.index, m.index + m[0].length)) return null;
      const hour = parseInt(toAsciiDigits(m[1]), 10);
      if (!(hour >= 1 && hour <= 12)) return null;
      const pm = /p/i.test(m[3]);
      return `${m[1]} ${pm ? 'অপরাহ্ণ' : 'পূর্বাহ্ণ'}`;
    }, hit);
  },
  units(s, _c, hit) {
    for (const [re, bn] of UNITS) {
      s = rep(s, re, (m, str) => (isLatin(str[m.index - 1]) ? null : `${m[1]}${m[2]}${bn}`), hit);
    }
    return s;
  },
  months(s, c, hit) {
    const names = [...EN_MONTHS, ...Object.keys(EN_SHORT)];
    const re = new RegExp(`(?<![A-Za-z])(${names.join('|')}|${EN_MONTHS.map((n) => n.toUpperCase()).join('|')})(\\.?)(?![A-Za-z])`, 'g');
    return rep(s, re, (m, str) => {
      const name = m[1];
      const full = EN_MONTHS.findIndex((n) => n.toLowerCase() === name.toLowerCase());
      const idx = full >= 0 ? full : EN_SHORT[name];
      if (idx === undefined) return null;
      const end = m.index + m[0].length;
      const pw = prevWord(str, m.index);
      const nw = nextWord(str, end);
      const nearNum = NUM_ANY.test(pw.slice(-1)) || /^[0-9০-৯]/.test(nw) || /(st|nd|rd|th|ম|য়|র্থ|ষ্ঠ|তম)$/.test(pw) && NUM_ANY.test(pw);
      const shortForm = full < 0 || name === 'May';
      if (shortForm && !nearNum) return null;
      if (latinAround(str, c, m.index, end)) return null;
      if (!nearNum && !(bnWord(pw) || bnWord(nw))) return null;
      const keepDot = m[2] && full >= 0 ? m[2] : '';
      return BN_MONTHS[idx] + keepDot;
    }, hit);
  },
  digits(s, c, hit) {
    return rep(s, /[0-9]+(?:[.,:/–-][0-9]+)*/g, (m, str) => {
      const i = m.index;
      const end = i + m[0].length;
      const p1 = str[i - 1];
      const n1 = str[end];
      if (isLatin(p1) || isLatin(n1) || p1 === '_' || n1 === '_') return null;
      if (/[-–./]/.test(p1 ?? '') && isLatin(str[i - 2])) return null;
      if (/[-–]/.test(n1 ?? '') && isLatin(str[end + 1])) return null;
      if (latinAround(str, c, i, end)) return null;
      if (/[0-9]{9,}/.test(m[0]) || (m[0].replace(/[^0-9]/g, '').length >= 9 && !/[.,]/.test(m[0]))) return null;
      return toBnDigits(m[0]);
    }, hit);
  },
  dari(s, c, hit) {
    return rep(s, /\./g, (m, str) => {
      const i = m.index;
      if (!isBnLetter(str[i - 1])) return null;
      const next = i + 1 < str.length ? str[i + 1] : undefined;
      if (next !== undefined) {
        if (!/[ \t\n]/.test(next)) return null;
      } else {
        const a = c.after;
        if (!(a === '' || /^[ \t\n]/.test(a) || /^<ref[\s>]/i.test(a) || a.startsWith('{{'))) return null;
      }
      let j = i - 1;
      while (j >= 0 && /[\u0980-\u09FF\u200C\u200D]/.test(str[j])) j--;
      const word = str.slice(j + 1, i);
      if (ABBR.has(word)) return null;
      const lineBefore = str.slice(str.lastIndexOf('\n', i) + 1, i);
      if (lineBefore.lastIndexOf('(') > lineBefore.lastIndexOf(')')) return null;
      if ([...word].length === 1) return null;
      if (str[j] === '.') return null;
      if (j >= 1 && str[j] === ' ' && str[j - 1] === '.' && [...word].length <= 3) return null;
      const rest = str.slice(i + 1, i + 12);
      const nm = rest.match(/^[ \t]+([\u0980-\u09FF\u200C\u200D]{1,4})\./);
      if (nm && (ABBR.has(nm[1]) || [...nm[1]].length <= 2)) return null;
      return '।';
    }, hit);
  },
  spaces(s, c, hit) {
    return rep(s, / {2,}/g, (m, str) => {
      const i = m.index;
      const prev = i > 0 ? str[i - 1] : c.before.slice(-1);
      const nextI = i + m[0].length;
      const next = nextI < str.length ? str[nextI] : c.after[0];
      if (!prev || prev === '\n' || !next || next === '\n') return null;
      return ' ';
    }, hit);
  },
};

export const allOn = (): Record<RuleId, boolean> => Object.fromEntries(RULE_ORDER.map((r) => [r, true])) as Record<RuleId, boolean>;
export function localize(text: string, enabled: Partial<Record<RuleId, boolean>> = allOn()): LocalizeResult {
  const segs = segment(text);
  const counts = Object.fromEntries(RULE_ORDER.map((r) => [r, 0])) as Record<RuleId, number>;
  const samples = Object.fromEntries(RULE_ORDER.map((r) => [r, [] as Sample[]])) as Record<RuleId, Sample[]>;
  let out = '';
  let protectedChars = 0;
  let offset = 0;
  for (let k = 0; k < segs.length; k++) {
    const seg = segs[k];
    if (seg.protected) { out += seg.text; protectedChars += seg.text.length; offset += seg.text.length; continue; }
    const before = text.slice(Math.max(0, offset - 40), offset);
    const after = text.slice(offset + seg.text.length, offset + seg.text.length + 40);
    let pre = '';
    for (let j = k - 1; j >= 0 && pre.length < 40 && !pre.includes('\n'); j--) pre = (segs[j].protected ? seeThrough(segs[j].text) : segs[j].text) + pre;
    pre = pre.slice(pre.lastIndexOf('\n') + 1);
    let post = '';
    for (let j = k + 1; j < segs.length && post.length < 40 && !post.includes('\n'); j++) post += segs[j].protected ? seeThrough(segs[j].text) : segs[j].text;
    post = post.includes('\n') ? post.slice(0, post.indexOf('\n')) : post;
    const lines = seg.text.split('\n');
    const lineStartIdx = text.lastIndexOf('\n', offset - 1) + 1;
    const converted = lines.map((ln, li) => {
      const isFirst = li === 0;
      const isLast = li === lines.length - 1;
      const absStart = isFirst ? offset : -1;
      const fullLineStart = isFirst ? lineStartIdx : 0;
      let lineText: string;
      if (isFirst) {
        const e = text.indexOf('\n', offset);
        lineText = text.slice(fullLineStart, e < 0 ? text.length : e);
      } else if (isLast) {
        const e = text.indexOf('\n', offset + seg.text.length);
        lineText = ln + text.slice(offset + seg.text.length, e < 0 ? text.length : e);
      } else lineText = ln;
      const ctx: Ctx = {
        run: ln,
        before: isFirst ? before : '\n',
        after: isLast ? after : '\n',
        pre: isFirst ? pre : '',
        post: isLast ? post : '',
        lineStart: !isFirst || absStart === lineStartIdx,
        lineText,
      };
      let s = ln;
      for (const id of RULE_ORDER) {
        if (!enabled[id]) continue;
        s = RULE_FNS[id](s, ctx, (b, a) => {
          counts[id]++;
          if (samples[id].length < 6) samples[id].push({ before: b, after: a });
        });
      }
      return s;
    });
    out += converted.join('\n');
    offset += seg.text.length;
  }
  return { text: out, counts, samples, segments: segs.length, protectedChars };
}
export const protectedParts = (text: string) => segment(text).filter((s) => s.protected).map((s) => s.text);
