export type RangeStyle = 'normal' | 'roman' | 'highroman' | 'empty' | 'label';

export interface PageRange { id: number; from: number; to: number; style: RangeStyle; start: number | null; label: string }

const ROMAN: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];

export function roman(n: number): string {
  if (!Number.isInteger(n) || n < 1 || n > 3999) return String(n);
  let out = '';
  let left = n;
  for (const [v, s] of ROMAN) while (left >= v) { out += s; left -= v; }
  return out;
}

const valid = (r: PageRange) => Number.isInteger(r.from) && Number.isInteger(r.to) && r.from >= 1 && r.to >= r.from;

export function sortedRanges(ranges: PageRange[]): PageRange[] {
  return ranges.filter(valid).sort((a, b) => a.from - b.from || a.to - b.to);
}

const quote = (s: string) => (/^[^\s"'<>/=]+$/.test(s) ? s : `"${s.replace(/"/g, '')}"`);

export function pagelistTag(ranges: PageRange[]): string {
  const parts: string[] = [];
  for (const r of sortedRanges(ranges)) {
    const span = `${r.from}to${r.to}`;
    if (r.style === 'label') {
      const label = r.label.trim();
      if (label) parts.push(`${r.from === r.to ? r.from : span}=${quote(label)}`);
      continue;
    }
    if (r.start !== null && Number.isInteger(r.start) && r.start >= 1) parts.push(`${r.from}=${r.start}`);
    if (r.style !== 'normal') parts.push(`${span}=${r.style}`);
  }
  return parts.length ? `<pagelist ${parts.join(' ')} />` : '<pagelist />';
}

export function pageLabels(ranges: PageRange[], count: number): string[] {
  const list = sortedRanges(ranges);
  const restarts = list.filter((r) => r.style !== 'label' && r.start !== null && Number.isInteger(r.start) && r.start >= 1).map((r) => [r.from, r.start as number] as const);
  const out: string[] = [];
  for (let p = 1; p <= count; p++) {
    let base: readonly [number, number] = [1, 1];
    for (const r of restarts) if (r[0] <= p) base = r;
    const num = p - base[0] + base[1];
    const covering = list.filter((r) => r.from <= p && r.to >= p);
    const label = [...covering].reverse().find((r) => r.style === 'label' && r.label.trim());
    if (label) { out.push(label.label.trim()); continue; }
    const mode = [...covering].reverse().find((r) => r.style !== 'label' && r.style !== 'normal');
    if (!mode) out.push(String(num));
    else if (mode.style === 'roman') out.push(roman(num));
    else if (mode.style === 'highroman') out.push(roman(num).toUpperCase());
    else out.push('');
  }
  return out;
}

export function indexText(keys: string[], values: Record<string, string>): string {
  const lines = keys.map((k) => `|${k}=${(values[k] ?? '').replace(/\r/g, '').trim()}`);
  return `{{:MediaWiki:Proofreadpage_index_template\n${lines.join('\n')}\n}}`;
}
