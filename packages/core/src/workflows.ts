import { authedCall, csrfToken, type Token } from './auth';
import { config } from './config';
import { WikiError } from './http';
import { combineSummaries, RecipeError, validateStep } from './recipes';
import { splitTitle, nsName, type SiteInfo } from './sites';
import { transformText, type TransformId } from './transforms';

export type WfSourceKind = 'list' | 'category' | 'embeddedin' | 'backlinks' | 'search' | 'prefix' | 'sparql';
export interface WfSource { kind: WfSourceKind; value: string; depth: number; limit: number; namespaces: number[] }
export type WfStep = ({ enabled?: false }) & (
  | { type: 'tool'; tool: TransformId; options: Record<string, unknown>; label?: string }
  | { type: 'replace'; find: string; replace: string; regex: boolean; caseSensitive: boolean }
  | { type: 'append' | 'prepend'; text: string }
  | { type: 'move'; to: string; reason: string; noredirect: boolean; movetalk: boolean }
  | { type: 'wikidata'; op: 'label' | 'description' | 'alias'; lang: string; value: string });
export interface Workflow { name: string; source: WfSource; steps: WfStep[]; summary: string; minor: boolean }
export interface WfStepResult { index: number; type: WfStep['type']; changed: boolean; note: string; error: string | null }
export interface WfWikidataOp { op: 'label' | 'description' | 'alias'; lang: string; value: string }
export interface WfPlan { title: string; text: string; changed: boolean; summary: string; steps: WfStepResult[]; move: { from: string; to: string; reason: string; noredirect: boolean; movetalk: boolean } | null; wikidata: WfWikidataOp[] }

export const MAX_WF_STEPS = 30;
const SOURCE_KINDS: WfSourceKind[] = ['list', 'category', 'embeddedin', 'backlinks', 'search', 'prefix', 'sparql'];
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const LANG = /^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/i;

export class WorkflowError extends Error {
  constructor(message: string, public code = 'badworkflow') {
    super(message);
  }
}

export function validateWfStep(v: unknown): WfStep {
  if (!isObj(v)) throw new WorkflowError('Each step must be an object.');
  const step = readStep(v);
  return v.enabled === false ? { ...step, enabled: false } : step;
}

function readStep(v: Record<string, unknown>): WfStep {
  switch (v.type) {
    case 'tool': {
      try {
        const s = validateStep(v);
        return { type: 'tool', tool: s.tool, options: s.options, ...(s.label && { label: s.label }) };
      } catch (e) {
        if (e instanceof RecipeError) throw new WorkflowError(e.message, e.code);
        throw e;
      }
    }
    case 'replace': {
      const find = str(v.find, 2000);
      if (!find) throw new WorkflowError('A replace step needs text to find.');
      const regex = v.regex === true;
      if (regex) {
        try { new RegExp(find, 'u'); } catch { throw new WorkflowError('The pattern of a replace step is not valid.'); }
      }
      return { type: 'replace', find, replace: str(v.replace, 5000), regex, caseSensitive: v.caseSensitive !== false };
    }
    case 'append':
    case 'prepend': {
      const text = str(v.text, 20_000);
      if (!text.trim()) throw new WorkflowError('Give the text to add.');
      return { type: v.type, text };
    }
    case 'move': {
      const to = str(v.to, 255).trim();
      if (!to.includes('{')) throw new WorkflowError('A move step needs a new title pattern with {title} or {name}.');
      return { type: 'move', to, reason: str(v.reason, 300), noredirect: v.noredirect === true, movetalk: v.movetalk !== false };
    }
    case 'wikidata': {
      const op = v.op === 'description' || v.op === 'alias' ? v.op : 'label';
      const lang = str(v.lang, 20).trim();
      const value = str(v.value, 250);
      if (!LANG.test(lang)) throw new WorkflowError('Give a language code for the Wikidata step.');
      if (!value.trim()) throw new WorkflowError('Give the value for the Wikidata step.');
      return { type: 'wikidata', op, lang, value };
    }
    default:
      throw new WorkflowError('Unknown step type.', 'badstep');
  }
}

export function validateWorkflow(v: unknown): Workflow {
  if (!isObj(v)) throw new WorkflowError('A workflow must be an object.');
  const name = str(v.name, 120).replace(/\s+/g, ' ').trim();
  if (!name) throw new WorkflowError('Give the workflow a name.');
  if (!Array.isArray(v.steps) || !v.steps.length) throw new WorkflowError('A workflow needs at least one step.', 'nosteps');
  if (v.steps.length > MAX_WF_STEPS) throw new WorkflowError(`A workflow can have at most ${MAX_WF_STEPS} steps.`);
  const s = isObj(v.source) ? v.source : {};
  const kind = SOURCE_KINDS.includes(s.kind as WfSourceKind) ? (s.kind as WfSourceKind) : 'list';
  const source: WfSource = {
    kind,
    value: str(s.value, kind === 'sparql' || kind === 'list' ? 100_000 : 500),
    depth: Math.max(0, Math.min(5, Math.floor(Number(s.depth) || 0))),
    limit: Math.max(1, Math.min(5000, Math.floor(Number(s.limit) || 500))),
    namespaces: Array.isArray(s.namespaces) ? s.namespaces.map(Number).filter((n) => Number.isInteger(n) && n >= 0).slice(0, 30) : [],
  };
  const steps = v.steps.map(validateWfStep);
  if (steps.filter((x) => x.type === 'move' && x.enabled !== false).length > 1) throw new WorkflowError('A workflow can move a page only once.');
  return { name, source, steps, summary: str(v.summary, 300).trim(), minor: v.minor === true };
}

export function fillTitle(site: SiteInfo, pattern: string, title: string): string {
  const { ns, rest } = splitTitle(site, title);
  const base = rest.replace(/\s*\([^()]*\)\s*$/, '');
  return pattern.replace(/\{(title|name|base|ns)\}/g, (_m, k: string) => (k === 'title' ? title : k === 'name' ? rest : k === 'base' ? base : nsName(site, ns)));
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function replaceStep(text: string, s: Extract<WfStep, { type: 'replace' }>): string {
  const flags = `g${s.caseSensitive ? '' : 'i'}u`;
  const re = new RegExp(s.regex ? s.find : escapeRe(s.find), flags);
  return text.replace(re, s.regex ? s.replace : s.replace.replace(/\$/g, '$$$$'));
}

const STEP_NOTE: Record<string, (s: any) => string> = {
  replace: (s) => `${s.find} → ${s.replace}`,
  append: () => '+',
  prepend: () => '+',
};

export async function planWorkflow(ctx: { target: SiteInfo; source?: SiteInfo | null }, title: string, text: string, wf: Workflow): Promise<WfPlan> {
  let cur = text;
  const summaries: string[] = [];
  const steps: WfStepResult[] = [];
  let move: WfPlan['move'] = null;
  const wikidata: WfWikidataOp[] = [];
  for (const [index, step] of wf.steps.entries()) {
    const base: WfStepResult = { index, type: step.type, changed: false, note: '', error: null };
    if (step.enabled === false) { steps.push(base); continue; }
    try {
      if (step.type === 'tool') {
        const r = await transformText(step.tool, { target: ctx.target, source: ctx.source ?? null, title, text: cur, options: step.options });
        const changed = r.text !== cur;
        if (changed) summaries.push(r.summary);
        steps.push({ ...base, changed, note: changed ? `${Math.max(1, r.changes.length)}` : '' });
        cur = r.text;
      } else if (step.type === 'replace' || step.type === 'append' || step.type === 'prepend') {
        const next = step.type === 'replace' ? replaceStep(cur, step) : step.type === 'append' ? `${cur.replace(/\s+$/, '')}\n${fillTitle(ctx.target, step.text, title)}` : `${fillTitle(ctx.target, step.text, title)}\n${cur}`;
        steps.push({ ...base, changed: next !== cur, note: next !== cur ? STEP_NOTE[step.type](step) : '' });
        cur = next;
      } else if (step.type === 'move') {
        const to = fillTitle(ctx.target, step.to, title).replace(/\s+/g, ' ').trim();
        if (to && to !== title) move = { from: title, to, reason: fillTitle(ctx.target, step.reason, title), noredirect: step.noredirect, movetalk: step.movetalk };
        steps.push({ ...base, changed: !!move, note: move ? `→ ${to}` : '' });
      } else if (step.type === 'wikidata') {
        const value = fillTitle(ctx.target, step.value, title).trim();
        if (value) wikidata.push({ op: step.op, lang: step.lang, value });
        steps.push({ ...base, changed: !!value, note: value ? `${step.op} (${step.lang}): ${value}` : '' });
      }
    } catch (e) {
      steps.push({ ...base, error: (e as Error).message || String(e) });
    }
  }
  return { title, text: cur, changed: cur !== text, summary: combineSummaries(summaries, wf.summary), steps, move, wikidata };
}

export async function applyWikidataOps(token: Token, qid: string, ops: WfWikidataOp[], summary: string): Promise<number> {
  if (!/^Q[1-9]\d*$/.test(qid)) throw new WikiError('noitem', 'This page has no Wikidata item.');
  if (!ops.length) return 0;
  const d = await authedCall(config.wikidataApi, { action: 'wbgetentities', ids: qid, props: 'labels|descriptions|aliases' }, token);
  const e = d.entities?.[qid] || {};
  let done = 0;
  for (const op of ops) {
    if (op.op === 'label' && e.labels?.[op.lang]?.value === op.value) continue;
    if (op.op === 'description' && e.descriptions?.[op.lang]?.value === op.value) continue;
    if (op.op === 'alias' && (e.aliases?.[op.lang] || []).some((a: { value: string }) => a.value === op.value)) continue;
    const csrf = await csrfToken(config.wikidataApi, token);
    const params = op.op === 'label'
      ? { action: 'wbsetlabel', value: op.value }
      : op.op === 'description' ? { action: 'wbsetdescription', value: op.value } : { action: 'wbsetaliases', add: op.value };
    await authedCall(config.wikidataApi, { ...params, id: qid, language: op.lang, summary, assert: 'user', token: csrf }, token, true);
    done++;
  }
  return done;
}
