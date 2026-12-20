export interface IndexFile {
  title: string;
  exists: boolean;
  shared: boolean;
  mime: string;
  pages: number;
  size: number;
  width: number;
  height: number;
  url: string | null;
  thumb: string | null;
  metadata: Record<string, string>;
}

export interface IndexField { key: string; label: string; type: string; values: { value: string; label: string }[]; default: string; header: boolean }

export interface ProofreadConfig {
  indexNs: number;
  pageNs: number;
  indexPrefix: string;
  pagePrefix: string;
  levels: { level: number; name: string }[];
  fields: IndexField[];
  fieldsFrom: string | null;
}

export interface PageRow { title: string; n: number | null; label: string; exists: boolean; quality: number | null; transcludedIn: string[] }

export interface IndexStatus {
  index: string;
  exists: boolean;
  file: string;
  pageCount: number;
  rows: PageRow[];
  counts: { total: number; missing: number; notTranscluded: number; byQuality: Record<string, number> };
  truncated: boolean;
}

export const QUALITY_COLOR: Record<string, string> = { 0: '#dddddd', 1: '#ffa0a0', 2: '#b0b0ff', 3: '#ffe867', 4: '#90ff90' };
