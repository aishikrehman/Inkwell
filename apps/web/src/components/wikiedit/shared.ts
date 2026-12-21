export interface EditPage {
  title: string;
  exists: boolean;
  text: string;
  revid: number;
  timestamp: string | null;
  starttimestamp: string;
  qid: string | null;
  redirect: boolean;
  contentmodel: string;
  rtl: boolean;
  lang: string;
  protection: { type: string; level: string }[];
  ns: number;
}

export interface ToolUse {
  links?: number;
  catsAdded?: number;
  catsRemoved?: number;
  catsChanged?: number;
  catsSorted?: boolean;
  defaultsort?: boolean;
  refs?: number;
  tagsAdded?: string[];
  tagsRemoved?: string[];
  rules?: string[];
  dabs?: number;
  translated?: number;
  files?: number;
  redirects?: number;
  imported?: string;
  ocr?: boolean;
}

export interface Proposal { tool: string; label: string; basis: string; text: string; use: ToolUse; note?: string }

export interface Ctx { wiki: string; source: string; title: string; text: string; lang: string; sourceLang: string; rtl: boolean }

export interface Sel { from: number; to: number; text: string }

export interface SaveAnswer {
  conflict: boolean;
  code?: string;
  current?: EditPage;
  revid?: number | null;
  nochange?: boolean;
  title?: string;
  timestamp?: string | null;
  summary?: string;
}

export function mergeUse(a: ToolUse, b: ToolUse): ToolUse {
  const out: ToolUse = { ...a };
  const nums = ['links', 'catsAdded', 'catsRemoved', 'catsChanged', 'refs', 'dabs', 'translated', 'files', 'redirects'] as const;
  for (const k of nums) if (b[k]) out[k] = (out[k] || 0) + (b[k] || 0);
  if (b.catsSorted) out.catsSorted = true;
  if (b.defaultsort) out.defaultsort = true;
  if (b.ocr) out.ocr = true;
  if (b.imported) out.imported = b.imported;
  const lists = ['tagsAdded', 'tagsRemoved', 'rules'] as const;
  for (const k of lists) if (b[k]?.length) out[k] = [...new Set([...(out[k] || []), ...(b[k] || [])])];
  return out;
}

export function useCount(u: ToolUse): number {
  return (u.links || 0) + (u.catsAdded || 0) + (u.catsRemoved || 0) + (u.catsChanged || 0) + (u.catsSorted ? 1 : 0) + (u.defaultsort ? 1 : 0) + (u.refs || 0)
    + (u.tagsAdded?.length || 0) + (u.tagsRemoved?.length || 0) + (u.rules?.length || 0) + (u.dabs || 0) + (u.translated || 0)
    + (u.files || 0) + (u.redirects || 0) + (u.imported ? 1 : 0) + (u.ocr ? 1 : 0);
}

export const draftKey = (wiki: string, title: string) => `wi-wikiedit-draft:${wiki}:${title}`;
export interface Draft { text: string; revid: number; at: number }
