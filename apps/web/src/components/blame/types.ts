export interface Rev {
  revid: number;
  parentid: number;
  timestamp: string;
  user: string;
  comment: string;
  size: number;
  delta: number | null;
  tags: string[];
  minor: boolean;
  userhidden?: boolean;
  commenthidden?: boolean;
}

export interface BlameResult {
  method: 'wikiwho' | 'bisect';
  title: string;
  found: boolean;
  inLatest: boolean;
  added: Rev | null;
  first: Rev | null;
  revertOf: Rev | null;
  parts: { revid: number; user: string; timestamp: string; tokens: number }[];
  requests: number;
  checked: number;
  revisions: number;
  truncated: boolean;
  exhausted: boolean;
  fallback: string;
}

export interface History { title: string; revs: Rev[]; more: boolean; requests: number; wikiwho: boolean }

export interface Compare { from: number; to: number; html: string; firstText: string | null }

export const signed = (n: number | null) => (n === null ? '?' : `${n > 0 ? '+' : n < 0 ? '−' : '±'}${Math.abs(n).toLocaleString()}`);
