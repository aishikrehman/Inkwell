import type { Step as ToolStep, StepTool } from '@/components/recipes/shared';

export type SourceKind = 'list' | 'category' | 'embeddedin' | 'backlinks' | 'search' | 'prefix' | 'sparql';
export interface Source { kind: SourceKind; value: string; depth: number; limit: number; namespaces: number[] }
export type WfStep = { enabled?: false } & (
  | { type: 'tool'; tool: StepTool; options: Record<string, unknown>; label?: string }
  | { type: 'replace'; find: string; replace: string; regex: boolean; caseSensitive: boolean }
  | { type: 'append' | 'prepend'; text: string }
  | { type: 'move'; to: string; reason: string; noredirect: boolean; movetalk: boolean }
  | { type: 'wikidata'; op: 'label' | 'description' | 'alias'; lang: string; value: string });
export interface Workflow { name: string; source: Source; steps: WfStep[]; summary: string; minor: boolean }
export interface Saved { id: number; name: string; wiki: string; updatedAt: string; workflow: Workflow | null }
export interface StepResult { index: number; type: string; changed: boolean; note: string; error: string | null }
export interface Plan { title: string; text: string; changed: boolean; summary: string; steps: StepResult[]; move: { from: string; to: string } | null; wikidata: { op: string; lang: string; value: string }[]; revid: number; qid: string | null; diff: string }

export const SOURCES: { value: SourceKind; label: string; field: string }[] = [
  { value: 'list', label: 'Pasted list', field: 'Titles' },
  { value: 'category', label: 'Pages in a category', field: 'Category' },
  { value: 'embeddedin', label: 'Pages using a template', field: 'Template' },
  { value: 'backlinks', label: 'Pages linking to a page', field: 'Page' },
  { value: 'search', label: 'Search results', field: 'Search' },
  { value: 'prefix', label: 'Pages starting with', field: 'Title starts with' },
  { value: 'sparql', label: 'SPARQL query', field: 'Query' },
];

export const STEP_TYPES: { value: WfStep['type']; label: string; icon: string }[] = [
  { value: 'tool', label: 'Tool from Recipes', icon: 'tool' },
  { value: 'replace', label: 'Find and replace', icon: 'replace' },
  { value: 'append', label: 'Add text at the end', icon: 'row-insert-bottom' },
  { value: 'prepend', label: 'Add text at the top', icon: 'row-insert-top' },
  { value: 'move', label: 'Move the page', icon: 'arrows-right-left' },
  { value: 'wikidata', label: 'Wikidata label or description', icon: 'database-edit' },
];

export function newStep(type: WfStep['type'], tool: StepTool = 'kitcat', options: Record<string, unknown> = {}): WfStep {
  switch (type) {
    case 'tool': return { type, tool, options };
    case 'replace': return { type, find: '', replace: '', regex: false, caseSensitive: true };
    case 'append': case 'prepend': return { type, text: '' };
    case 'move': return { type, to: '{name}', reason: '', noredirect: false, movetalk: true };
    default: return { type: 'wikidata', op: 'description', lang: '', value: '' };
  }
}

export const blank = (): Workflow => ({ name: '', source: { kind: 'list', value: '', depth: 0, limit: 500, namespaces: [] }, steps: [], summary: '', minor: false });
export const asToolStep = (s: WfStep) => s as unknown as ToolStep;
