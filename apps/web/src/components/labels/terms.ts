export type Field = 'labels' | 'descriptions' | 'aliases';
export type Origin = 'sitelink' | 'mt' | 'copy' | 'hand';

export interface ItemTerms {
  id: string;
  revid: number;
  missing?: boolean;
  labels: Record<string, string>;
  descriptions: Record<string, string>;
  aliases: Record<string, string[]>;
  sitelinks: Record<string, string>;
  suggest: Record<string, string>;
}

export interface TermLanguage { code: string; name: string; autonym: string }

export interface Row {
  terms: ItemTerms;
  draft: Record<Field, Record<string, string>>;
  origin: Record<string, Origin>;
  status: 'idle' | 'saving' | 'saved' | 'failed' | 'unchanged';
  error: string;
  revid: number | null;
}

export interface CellChange { field: Field; lang: string; before: string; after: string; origin?: Origin }

export const FIELDS: Field[] = ['labels', 'descriptions', 'aliases'];
export const MAX_TERM = 250;
export const ALIAS_SEP = ' | ';

export const clean = (v: string) => v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();

export function splitAliases(v: string): string[] {
  const out: string[] = [];
  for (const a of v.split('|')) {
    const c = clean(a);
    if (c && !out.includes(c)) out.push(c);
  }
  return out;
}

export function current(row: Row, field: Field, lang: string): string {
  if (field === 'aliases') return (row.terms.aliases[lang] || []).join(ALIAS_SEP);
  return row.terms[field][lang] || '';
}

export function normal(field: Field, v: string): string {
  return field === 'aliases' ? splitAliases(v).join(ALIAS_SEP) : clean(v);
}

export function isChanged(row: Row, field: Field, lang: string): boolean {
  const d = row.draft[field][lang];
  return d !== undefined && normal(field, d) !== normal(field, current(row, field, lang));
}

export function newRow(terms: ItemTerms): Row {
  return { terms, draft: { labels: {}, descriptions: {}, aliases: {} }, origin: {}, status: 'idle', error: '', revid: null };
}

export function value(row: Row, field: Field, lang: string): string {
  const d = row.draft[field][lang];
  return d !== undefined ? d : current(row, field, lang);
}

export function changesOf(row: Row): CellChange[] {
  const out: CellChange[] = [];
  for (const field of FIELDS) {
    for (const lang of Object.keys(row.draft[field]).sort()) {
      if (!isChanged(row, field, lang)) continue;
      out.push({ field, lang, before: current(row, field, lang), after: normal(field, row.draft[field][lang]), origin: row.origin[`${field}:${lang}`] });
    }
  }
  return out;
}

export function problemsOf(row: Row): Record<string, 'same' | 'long'> {
  const out: Record<string, 'same' | 'long'> = {};
  const langs = new Set<string>();
  for (const f of FIELDS) for (const l of Object.keys(row.draft[f])) if (isChanged(row, f, l)) langs.add(l);
  for (const lang of langs) {
    const label = normal('labels', value(row, 'labels', lang));
    const desc = normal('descriptions', value(row, 'descriptions', lang));
    if (label.length > MAX_TERM) out[`labels:${lang}`] = 'long';
    if (desc.length > MAX_TERM) out[`descriptions:${lang}`] = 'long';
    if (splitAliases(value(row, 'aliases', lang)).some((a) => a.length > MAX_TERM)) out[`aliases:${lang}`] = 'long';
    if (label && label === desc) {
      out[`labels:${lang}`] = 'same';
      out[`descriptions:${lang}`] = 'same';
    }
  }
  return out;
}

export function payloadOf(row: Row): { labels?: Record<string, string>; descriptions?: Record<string, string>; aliases?: Record<string, string[]> } {
  const out: { labels?: Record<string, string>; descriptions?: Record<string, string>; aliases?: Record<string, string[]> } = {};
  for (const c of changesOf(row)) {
    if (c.field === 'aliases') (out.aliases ||= {})[c.lang] = splitAliases(c.after);
    else (out[c.field] ||= {})[c.lang] = c.after;
  }
  return out;
}

const SCRIPTS = ['Latin', 'Cyrillic', 'Greek', 'Armenian', 'Georgian', 'Hebrew', 'Arabic', 'Syriac', 'Thaana', 'Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati', 'Oriya', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Sinhala', 'Thai', 'Lao', 'Tibetan', 'Myanmar', 'Khmer', 'Hangul', 'Hiragana', 'Katakana', 'Han', 'Ethiopic', 'Mongolian', 'Ol_Chiki', 'Tifinagh', 'Cherokee', 'Canadian_Aboriginal'];
const SCRIPT_RE = SCRIPTS.map((s) => [s, new RegExp(`\\p{Script=${s}}`, 'gu')] as const);

export function scriptOf(text: string): string {
  let best = '';
  let most = 0;
  for (const [name, re] of SCRIPT_RE) {
    const n = (text.match(re) || []).length;
    if (n > most) { most = n; best = name; }
  }
  return best === 'Hiragana' || best === 'Katakana' ? 'Japanese' : best;
}

export const wikidataUrl = (id: string) => `https://www.wikidata.org/wiki/${id}`;
export const wikidataDiff = (revid: number) => `https://www.wikidata.org/w/index.php?diff=${revid}`;
