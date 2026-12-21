import { SITE_NAME } from '@wi/shared';
import type { SiteInfo } from './sites';
import { TRANSFORM_IDS, transformText, type TransformChange, type TransformId, type TransformInput, type TransformResult } from './transforms';
import { SUMMARY_SUFFIX, withSuffix } from './edittext';

export interface RecipeStep { tool: TransformId; options: Record<string, unknown>; enabled?: boolean; label?: string }
export interface Recipe { id: string; name: string; description?: string; steps: RecipeStep[] }
export interface RecipeContext { target: SiteInfo; source?: SiteInfo | null; title?: string }
export interface StepResult { index: number; tool: TransformId; label?: string; skipped: boolean; changed: boolean; changes: TransformChange[]; notes: string[]; summary: string; error: string | null; code: string | null }
export interface RecipeResult { text: string; changed: boolean; changes: number; steps: StepResult[]; summary: string; notes: string[] }
export type TransformRunner = (id: TransformId, input: TransformInput) => Promise<TransformResult>;

export const MAX_RECIPE_STEPS = 20;
export const MAX_RECIPES = 100;
const MAX_OPTIONS_JSON = 50_000;

export class RecipeError extends Error {
  constructor(message: string, public code = 'badrecipe') {
    super(message);
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const clean = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

export function recipeId(name: string): string {
  const s = name.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return s || 'recipe';
}

export function validateStep(v: unknown): RecipeStep {
  if (!isObj(v)) throw new RecipeError('Each step must be an object.');
  const tool = String(v.tool ?? v.id ?? '');
  if (!(TRANSFORM_IDS as readonly string[]).includes(tool)) throw new RecipeError(`Unknown tool in a step: ${tool.slice(0, 40) || '(none)'}.`, 'badtool');
  const options = v.options === undefined || v.options === null ? {} : v.options;
  if (!isObj(options)) throw new RecipeError('Step options must be an object.');
  if (JSON.stringify(options).length > MAX_OPTIONS_JSON) throw new RecipeError('Step options are too large.');
  const step: RecipeStep = { tool: tool as TransformId, options: JSON.parse(JSON.stringify(options)) as Record<string, unknown> };
  if (v.enabled === false) step.enabled = false;
  const label = clean(v.label, 100);
  if (label) step.label = label;
  return step;
}

export function validateRecipe(v: unknown): Recipe {
  if (!isObj(v)) throw new RecipeError('A recipe must be an object.');
  const name = clean(v.name, 100);
  if (!name) throw new RecipeError('Give the recipe a name.');
  if (!Array.isArray(v.steps) || !v.steps.length) throw new RecipeError('A recipe needs at least one step.', 'nosteps');
  if (v.steps.length > MAX_RECIPE_STEPS) throw new RecipeError(`A recipe can have at most ${MAX_RECIPE_STEPS} steps.`);
  const out: Recipe = { id: recipeId(clean(v.id, 60) || name), name, steps: v.steps.map(validateStep) };
  const description = clean(v.description, 500);
  if (description) out.description = description;
  return out;
}

export function validateRecipes(v: unknown): Recipe[] {
  const list = Array.isArray(v) ? v : isObj(v) && Array.isArray(v.recipes) ? v.recipes : isObj(v) && Array.isArray(v.steps) ? [v] : null;
  if (!list) throw new RecipeError('Give a list of recipes, or an object with a "recipes" list.');
  if (list.length > MAX_RECIPES) throw new RecipeError(`Give at most ${MAX_RECIPES} recipes.`);
  const seen = new Set<string>();
  return list.map((x) => {
    const r = validateRecipe(x);
    let id = r.id;
    for (let i = 2; seen.has(id); i++) id = `${r.id}-${i}`;
    seen.add(id);
    return { ...r, id };
  });
}

export function parseRecipeJson(text: string): Recipe[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new RecipeError('The page is not valid JSON.', 'badjson');
  }
  return validateRecipes(data);
}

export function recipesJson(recipes: Recipe[]): string {
  return JSON.stringify({ recipes: recipes.map(({ id, name, description, steps }) => ({ id, name, ...(description && { description }), steps })) }, null, 2);
}

export const STARTER_RECIPES: Recipe[] = [
  {
    id: 'tidy-article',
    name: 'Tidy article',
    description: 'Fixes links, fills bare references and sorts categories.',
    steps: [
      { tool: 'linkfixer', options: {} },
      { tool: 'reffill', options: {} },
      { tool: 'kitcat', options: { tidy: { sort: true } } },
    ],
  },
  {
    id: 'after-import',
    name: 'After import',
    description: 'Fixes links of an imported page and sorts its categories.',
    steps: [
      { tool: 'linkfixer', options: {} },
      { tool: 'kitcat', options: { tidy: { sort: true } } },
    ],
  },
];

const bare = (s: string): string => {
  let x = s.trim();
  if (x.endsWith(SUMMARY_SUFFIX)) x = x.slice(0, -SUMMARY_SUFFIX.length).trim();
  if (x === `${SITE_NAME}`) return '';
  return x;
};

export function combineSummaries(parts: string[], note = ''): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    const b = bare(p);
    if (b && !seen.has(b)) { seen.add(b); out.push(b); }
  }
  const n = clean(note, 200);
  if (n) out.push(n);
  return withSuffix(out.join('; '));
}

export async function runRecipe(ctx: RecipeContext, text: string, recipe: Recipe, opts: { run?: TransformRunner; stopOnError?: boolean } = {}): Promise<RecipeResult> {
  const run = opts.run || transformText;
  const steps: StepResult[] = [];
  const notes: string[] = [];
  let cur = text;
  let stopped = false;
  for (const [index, step] of recipe.steps.entries()) {
    const base: StepResult = { index, tool: step.tool, ...(step.label && { label: step.label }), skipped: false, changed: false, changes: [], notes: [], summary: '', error: null, code: null };
    if (step.enabled === false || stopped) {
      steps.push({ ...base, skipped: true });
      continue;
    }
    try {
      const r = await run(step.tool, { target: ctx.target, source: ctx.source ?? null, title: ctx.title || '', text: cur, options: step.options });
      const changed = r.text !== cur;
      steps.push({ ...base, changed, changes: r.changes, notes: r.notes, summary: changed ? r.summary : '' });
      for (const n of r.notes) notes.push(`${step.label || step.tool}: ${n}`);
      cur = r.text;
    } catch (e) {
      const err = e as Error & { code?: string };
      steps.push({ ...base, error: err.message || String(e), code: typeof err.code === 'string' ? err.code : null });
      if (opts.stopOnError) stopped = true;
    }
  }
  const changes = steps.reduce((n, s) => n + (s.changed ? Math.max(1, s.changes.length) : 0), 0);
  return { text: cur, changed: cur !== text, changes, steps, summary: combineSummaries(steps.map((s) => s.summary)), notes };
}
