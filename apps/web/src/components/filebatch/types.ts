export interface FileInfo {
  title: string;
  missing: boolean;
  thumb: string | null;
  url: string | null;
  page: string | null;
  width: number;
  height: number;
  size: number;
  mime: string;
  user: string;
  timestamp: string;
  shared: boolean;
}

export interface FileItem extends FileInfo { on: boolean }

export type ActionType = 'addcat' | 'removecat' | 'replace' | 'template' | 'append' | 'degrandparent';

export interface ActionDraft {
  id: number;
  type: ActionType;
  names: string;
  find: string;
  replace: string;
  regex: boolean;
  flags: string;
  text: string;
  mode: 'add' | 'replace';
  replaces: string;
  position: 'top' | 'bottom';
  category: string;
  depth: number;
}

export interface FilePlan {
  title: string;
  revid: number | null;
  oldText: string;
  text: string;
  changed: boolean;
  notes: string[];
  error?: string;
}

export interface PlanRow extends FilePlan { include: boolean; status: '' | 'saved' | 'unchanged' | 'error'; message: string; revidSaved: number | null; diff: string | null; diffOpen: boolean }

let seq = 1;

export function newAction(type: ActionType = 'addcat'): ActionDraft {
  return { id: seq++, type, names: '', find: '', replace: '', regex: false, flags: '', text: '', mode: 'replace', replaces: '', position: 'bottom', category: '', depth: 3 };
}

const list = (s: string) => [...new Set(s.split('\n').map((x) => x.trim()).filter(Boolean))];

export function payload(a: ActionDraft): Record<string, unknown> | null {
  switch (a.type) {
    case 'addcat':
    case 'removecat': {
      const names = list(a.names);
      return names.length ? { type: a.type, names } : null;
    }
    case 'replace':
      return a.find ? { type: 'replace', find: a.find, replace: a.replace, regex: a.regex, flags: a.flags } : null;
    case 'template':
      return a.text.trim() ? { type: 'template', text: a.text.trim(), mode: a.mode, replaces: list(a.replaces), position: a.position } : null;
    case 'append':
      return a.text.trim() ? { type: 'append', text: a.text, position: a.position } : null;
    case 'degrandparent':
      return a.category.trim() ? { type: 'degrandparent', category: a.category.trim() } : null;
  }
}

export function regexError(a: ActionDraft): string {
  if (a.type !== 'replace' || !a.regex || !a.find) return '';
  try {
    new RegExp(a.find, `g${[...new Set(a.flags.replace(/[^imsu]/g, ''))].join('')}`);
    return '';
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}
