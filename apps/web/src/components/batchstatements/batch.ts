export type BsValue =
  | { type: 'entity'; id: string }
  | { type: 'string'; text: string }
  | { type: 'monolingual'; lang: string; text: string }
  | { type: 'quantity'; amount: string; tolerance?: string; unit?: string }
  | { type: 'time'; time: string; precision: number; julian?: boolean }
  | { type: 'globe'; lat: number; lon: number; precision: number }
  | { type: 'somevalue' }
  | { type: 'novalue' };

export interface BsSnak { property: string; value: BsValue; raw: string }
export type BsField = 'labels' | 'descriptions' | 'aliases' | 'sitelinks';
export type BsEdit =
  | { line: number; op: 'term'; entity: string; field: BsField; lang: string; text: string; comment?: string }
  | { line: number; op: 'claim'; entity: string; remove: boolean; snak: BsSnak; qualifiers: BsSnak[]; references: BsSnak[][]; comment?: string };
export type BsStatus = 'new' | 'update' | 'present' | 'remove' | 'absent' | 'error';
export interface BsRow { line: number; status: BsStatus; message?: string; command: BsEdit; v1: string }
export interface BsPlan {
  key: string; id: string | null; create: boolean; revid: number; kind: string; missing?: boolean; redirectedFrom?: string;
  rows: BsRow[]; changes: number; comments: string[]; v1: string;
}
export interface BsLineError { line: number; message: string }
export interface BsValidation {
  format: 'v1' | 'csv';
  errors: BsLineError[];
  counts: Record<BsStatus, number> & { entities: number; edits: number };
  plans: BsPlan[];
  labels: Record<string, string>;
  v1: string;
}
export interface BsSaveResult { id: string; revid: number | null; nochange: boolean; changes: number; plan: BsPlan; errors: BsLineError[] }

export const STATUS: Record<BsStatus, { cls: string; label: string; icon: string }> = {
  new: { cls: 'is-new', label: 'New', icon: 'plus' },
  update: { cls: 'is-update', label: 'Adds to existing', icon: 'pencil-plus' },
  present: { cls: 'is-present', label: 'Already present', icon: 'check' },
  remove: { cls: 'is-remove', label: 'Remove', icon: 'minus' },
  absent: { cls: 'is-present', label: 'Nothing to remove', icon: 'circle-dashed' },
  error: { cls: 'is-error', label: 'Error', icon: 'alert-triangle' },
};

export const FIELD_LABEL: Record<BsField, string> = { labels: 'Label', descriptions: 'Description', aliases: 'Alias', sitelinks: 'Sitelink' };

export const wikidataUrl = (id: string) => {
  const m = /^(L\d+)-([FS]\d+)$/.exec(id);
  if (m) return `https://www.wikidata.org/wiki/Lexeme:${m[1]}#${id}`;
  if (id.startsWith('P')) return `https://www.wikidata.org/wiki/Property:${id}`;
  if (id.startsWith('L')) return `https://www.wikidata.org/wiki/Lexeme:${id}`;
  return `https://www.wikidata.org/wiki/${id}`;
};
export const wikidataDiff = (revid: number) => `https://www.wikidata.org/wiki/Special:Diff/${revid}`;

export function timeText(time: string, precision: number): string {
  const m = /^([+-])(\d+)-(\d\d)-(\d\d)/.exec(time);
  if (!m) return time;
  const year = `${m[1] === '-' ? '-' : ''}${Number(m[2])}`;
  if (precision >= 11) return `${year}-${m[3]}-${m[4]}`;
  if (precision === 10) return `${year}-${m[3]}`;
  if (precision === 9) return year;
  if (precision === 8) return `${year}s`;
  if (precision === 7) return `${Math.ceil(Number(m[2]) / 100)}. c.`;
  return `${year} (±10^${9 - precision})`;
}


export const EXAMPLE_V1 = [
  'Q4115189\tLen\t"Wikidata Sandbox"',
  'Q4115189\tAen\t"Sandbox item"',
  'Q4115189\tP31\tQ5\tP580\t+2001-01-15T00:00:00Z/11\tS854\t"https://www.wikidata.org/"',
  'Q4115189\tP1476\ten:"An example title"',
  'Q4115189\tP2048\t1.80~0.05U11573',
  'Q4115189\tP625\t@23.7104/90.4074',
  'Q4115189\tP569\t+1952-03-11T00:00:00Z/11 /* example comment */',
  'Q13406268\tP1082\t1500',
  '-Q13406268\tP31\tQ5',
].join('\n');

export const EXAMPLE_CSV = [
  'qid,Len,Den,P31,qal580,S854,#',
  'Q4115189,Wikidata Sandbox,,Q5,+2001-01-15T00:00:00Z/11,https://www.wikidata.org/,a comment',
  'Q13406268,,sandbox item,Q5,,,',
].join('\n');
