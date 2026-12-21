export type StubFrom = 'category' | 'template' | 'short' | 'list';
export interface StubRow { title: string; size: number; touched: string; user: string; qid: string | null }
export interface StubFindResult { rows: StubRow[]; scanned: number; truncated: boolean; categories: number }
export interface StubDefaults { category: string | null; template: string | null; asbox: string | null }
export interface StubSection { index: string; number: string; level: number; heading: string; anchor: string; size: number | null }
export interface StubSource { wiki: string; lang: string; url: string; title: string; size: number; lead: number | null; sections: StubSection[] | null; error?: string }
export interface StubFact { property: string; label: string; datatype: string; values: string[]; external: boolean }
export interface StubSources { title: string; size: number; qid: string | null; label: string; description: string; own: StubSection[]; sources: StubSource[]; others: number; facts: StubFact[] }

export function bytes(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  if (n < 1000) return `${n} B`;
  return `${(n / 1000).toLocaleString(undefined, { maximumFractionDigits: n < 10_000 ? 1 : 0 })} kB`;
}

export function articleUrl(base: string, title: string, anchor = ''): string {
  const path = encodeURIComponent(title.replace(/ /g, '_')).replace(/%3A/gi, ':').replace(/%2F/gi, '/');
  return `${base}/wiki/${path}${anchor ? `#${encodeURIComponent(anchor.replace(/ /g, '_'))}` : ''}`;
}
