import type * as LibModule from '../lib';
import type { Ui, Dialog } from './ui';

export type Lib = typeof LibModule;
export type SiteInfo = LibModule.SiteInfo;
export type Where = LibModule.Where;

export interface UserConfig { tools?: string[] | string; api?: string; site?: string; css?: boolean }

export interface Page {
  db: string;
  title: string;
  ns: number;
  canonicalNs: string;
  id: number;
  revid: number;
  exists: boolean;
  action: string;
  isRedirect: boolean;
  model: string;
  contentLang: string;
  userLang: string;
  user: string | null;
  skin: string;
}

export interface EditorHandle { kind: 'textarea' | 've'; get(): string; set(text: string): void; summary(text: string): void }

export interface Source { title: string; text: string; revid: number | null; timestamp: string | null; fromEditor: boolean }

export interface ReviewInput { text: string; summary: string; changes?: { kind: string; from: string; to: string; label?: string }[]; notes?: string[] }
export interface ReviewOptions { back?: () => void; minor?: boolean; onSaved?: (revid: number | null) => void }

export interface SaveInput { title: string; text: string; summary: string; baseRevid?: number | null; minor?: boolean; createOnly?: boolean; section?: string; sectionTitle?: string; appendText?: string }
export interface SaveResult { revid: number | null; nochange: boolean; title: string }

export interface SiteSettings { stubTemplates: string[]; redlinkTemplates: string[]; welcomeTemplates: string[]; disabledTools: string[]; belowCategories: string[] }

export interface Ctx {
  id: string;
  label: string;
  page: Page;
  lib: Lib;
  ui: Ui;
  api: any;
  settings: SiteSettings;
  editor: EditorHandle | null;
  foreign(db: string): Promise<any>;
  site(): Promise<SiteInfo>;
  siteOf(db: string): Promise<SiteInfo>;
  dialog(title?: string, wide?: boolean): Dialog;
  diff(oldText: string, newText: string): Promise<string>;
  save(input: SaveInput): Promise<SaveResult>;
  load(): Promise<Source>;
  review(dlg: Dialog, src: Source, result: ReviewInput, opts?: ReviewOptions): void;
  msg(key: string, ...args: (string | number)[]): string;
  log(...args: unknown[]): void;
  store: { get<T>(key: string, fallback: T): T; set(key: string, value: unknown): void };
  siteUrl(path: string, query?: Record<string, string>): string;
  wikiPicker(value: string, onChange: (db: string) => void): HTMLElement;
  afterSave(data: unknown): void;
}

export interface ToolDef {
  label?: string;
  where?: Where[];
  init?(ctx: Ctx): void;
  run?(ctx: Ctx): void | Promise<void>;
  editor?(ctx: Ctx): void | Promise<void>;
  afterSave?(ctx: Ctx, data: unknown): void | Promise<void>;
}

export interface GadgetApi {
  version: string;
  lib: Lib;
  ui: Ui;
  register(id: string, def: ToolDef): void;
  open(id: string): void;
  tools(): string[];
  log(...args: unknown[]): void;
  started?: boolean;
}
