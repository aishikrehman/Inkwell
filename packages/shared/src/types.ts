export interface FixOptions {
  links: boolean;
  linksViaRedirect: boolean;
  cats: boolean;
  catsViaRedirect: boolean;
  templates: boolean;
  templatesViaRedirect: boolean;
  renameAllTemplates: boolean;
}

export const ALL_FIXES: FixOptions = {
  links: true,
  linksViaRedirect: true,
  cats: true,
  catsViaRedirect: true,
  templates: true,
  templatesViaRedirect: true,
  renameAllTemplates: false,
};

export type ChangeKind = 'link' | 'category' | 'template' | 'wrapper';

export interface Change {
  kind: ChangeKind;
  from: string;
  to: string;
  viaRedirect: boolean;
}

export interface MissingPage {
  title: string;
  resolved: string;
  qid: string;
  ns: number;
  suggested: string;
}

export interface AnalyzeResult {
  text: string;
  changes: Change[];
  missing: MissingPage[];
}

export type MtEngine = 'none' | 'mint' | 'google';

export interface WikiRef {
  dbname: string;
  url: string;
  lang: string;
  name: string;
}

export interface BootUser {
  id: number;
  username: string;
}

export interface Boot {
  user: BootUser | null;
  csrf: string | null;
  lang: string;
  features: { background: boolean; login: boolean };
}

export type RunStatus = 'queued' | 'running' | 'done' | 'stopped' | 'failed';
export type ItemStatus = 'pending' | 'saved' | 'unchanged' | 'review' | 'missing' | 'error';

export interface RunView {
  id: number;
  wiki: string;
  source: string;
  status: RunStatus;
  total: number;
  done: number;
  createdAt: string;
  items: { title: string; status: ItemStatus; changes: number; note: string | null; revid: number | null }[];
}

export const QUEUE = 'fix';
