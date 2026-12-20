import type { AnalyzeResult, Change, MissingPage } from '@wi/shared';

export interface ImportDraft {
  sourceTitle: string;
  sourceRevid: number;
  qid: string | null;
  ns: number;
  nsName: string;
  title: string;
  existing: string | null;
  text: string;
  analysis: Omit<AnalyzeResult, 'text'>;
  summary: string;
}

export interface Analysis {
  title: string;
  revid: number;
  oldText: string;
  text: string;
  changes: Change[];
  missing: MissingPage[];
}

export interface ImportSaved {
  revid: number;
  title: string;
  sitelink: 'set' | 'failed' | 'none';
  sitelinkError?: string;
}
