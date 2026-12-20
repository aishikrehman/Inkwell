export interface CleanOptions { hyphens: boolean; unwrap: boolean; spaces: boolean }
export interface Rule { find: string; replace: string; regex: boolean; on: boolean }

export interface OcrRow {
  title: string;
  n: number | null;
  label: string;
  exists: boolean;
  quality: number | null;
  wanted: boolean;
  on: boolean;
  raw: string;
  text: string;
  image: string | null;
  status: '' | 'working' | 'ocr' | 'saved' | 'unchanged' | 'error' | 'skipped';
  message: string;
  revid: number | null;
}

export interface OcrPage { title: string; n: number | null; label: string; exists: boolean; quality: number | null; wanted: boolean }

const MARKUP_START = /^\s*(?:[*#:;|!=]|\{\||\{\{|<|----)/;
const MARKUP_END = /(?:\}\}|\|\}|>)\s*$/;

export function ruleError(r: Rule): string {
  if (!r.regex || !r.find) return '';
  try {
    new RegExp(r.find, 'gu');
    return '';
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

export function cleanText(text: string, o: CleanOptions, rules: Rule[]): string {
  let s = text.replace(/\r\n?/g, '\n').replace(/\f/g, '\n');
  if (o.hyphens) s = s.replace(/([\p{L}\p{M}])[-‐¬­]\n[ \t]*([\p{L}\p{M}])/gu, '$1$2');
  if (o.unwrap) {
    const lines = s.split('\n');
    const out: string[] = [];
    for (const line of lines) {
      const prev = out.length ? out[out.length - 1] : null;
      const join = prev !== null && prev.trim() !== '' && line.trim() !== '' && !MARKUP_START.test(line) && !MARKUP_START.test(prev) && !MARKUP_END.test(prev);
      if (join) out[out.length - 1] = `${prev!.replace(/[ \t]+$/, '')} ${line.replace(/^[ \t]+/, '')}`;
      else out.push(line);
    }
    s = out.join('\n');
  }
  if (o.spaces) s = s.replace(/[ \t\u00a0]{2,}/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/ +([,.;:!?।])/g, '$1');
  for (const r of rules) {
    if (!r.on || !r.find) continue;
    if (r.regex) {
      if (ruleError(r)) continue;
      s = s.replace(new RegExp(r.find, 'gu'), r.replace);
    } else {
      s = s.split(r.find).join(r.replace);
    }
  }
  return s.trim();
}

export function parseRules(raw: string): Rule[] {
  const out: Rule[] = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    const re = line.startsWith('re:');
    const body = re ? line.slice(3) : line;
    const i = body.indexOf('\t') >= 0 ? body.indexOf('\t') : body.indexOf(' => ');
    if (i < 0) continue;
    const sep = body[i] === '\t' ? 1 : 4;
    out.push({ find: body.slice(0, i), replace: body.slice(i + sep), regex: re, on: true });
  }
  return out;
}

export function rulesText(rules: Rule[]): string {
  return rules.map((r) => `${r.regex ? 're:' : ''}${r.find}\t${r.replace}`).join('\n');
}
