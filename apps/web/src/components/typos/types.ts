export interface ListSource { wiki: string; page: string | null }
export interface Hit { start: number; end: number; from: string; to: string; word: string; rule: number; source: string; before: string; after: string }
export interface Form { text: string; count: number; sample: string }
export interface Group { key: string; forms: Form[]; total: number; sameLook: boolean }
export interface LocalRule { id: string; label: string; hint: string; count: number; samples: { before: string; after: string }[] }
export interface ListStatus { wiki: string; page: string | null; revid: number | null; rules: number; skipped: number; error?: string }
export interface Check {
  title: string | null;
  revid: number | null;
  text: string;
  lang: string;
  hits: Hit[];
  groups: Group[];
  localize: { rules: LocalRule[] } | null;
  lists: ListStatus[];
}
export interface PerWiki { lists: ListSource[]; rules: string; ignore: string[]; localize: string[] }

export const visible = (s: string) => s.replace(/ /g, '·').replace(/\n/g, '↵') || '∅';
