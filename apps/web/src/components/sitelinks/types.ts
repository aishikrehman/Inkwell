export interface LangLink { lang: string; title: string; site: string | null }
export interface Candidate { qid: string; label: string; description: string; via: ('langlinks' | 'search')[]; langlinks: number; linkedTitle: string | null }
export interface PageLinkStatus {
  title: string;
  input: string;
  exists: boolean;
  redirect: boolean;
  disambig: boolean;
  qid: string | null;
  label: string;
  description: string;
  langlinks: LangLink[];
  candidates: Candidate[];
}
export interface Removable { prefix: string; title: string; site: string | null; itemTitle: string | null; covered: boolean; differs: boolean }
export interface StripPlan { title: string; revid: number; qid: string | null; oldText: string; text: string; removed: Removable[]; kept: Removable[]; html: string }
export type CheckState = 'ok' | 'missing' | 'redirect' | 'disambig' | 'notdisambig' | 'otheritem' | 'unknownwiki' | 'error';
export interface SitelinkCheck { site: string; title: string; url: string | null; state: CheckState; target?: string; pageQid?: string | null; message?: string }
export interface ItemCheck { qid: string; redirectTo: string | null; label: string; description: string; isDisambig: boolean; links: SitelinkCheck[] }

export type Pending =
  | { kind: 'connect'; page: PageLinkStatus; qid: string; label: string }
  | { kind: 'move'; page: PageLinkStatus; from: string; to: string }
  | { kind: 'create'; page: PageLinkStatus; label: string; description: string };
