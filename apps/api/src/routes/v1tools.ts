import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { applyRulesLimited, isTransformId, MAX_TRANSFORM_TEXT, RecipeError, runRecipe, runTransform, TransformInputError, TRANSFORM_IDS, validateRecipe, type TransformChange, type TransformContext, type TransformResult } from '@wi/core';
import { SURFACES, TOOL_IDS, TOOL_INFO } from '@wi/shared';
import { bad, body, site } from '../http';
import { cors, limited } from './public';

type Method = 'GET' | 'POST';

export const ALIASES: Record<string, Method> = {
  'cat/suggest': 'GET', 'cat/page': 'GET', 'cat/tree': 'GET', 'cat/status': 'POST', 'cat/browse': 'GET', 'cat/changes': 'GET', 'cat/analyze': 'POST', 'cat/populate': 'POST',
  'reffill/templates': 'GET', 'reffill/scan': 'POST',
  'tagger/find': 'POST', 'tagger/check': 'POST', 'tagger/load': 'POST',
  'disambig/options': 'GET', 'disambig/analyze': 'POST', 'disambig/pages': 'GET',
  'batchedit/packs': 'GET', 'batchedit/rules': 'GET', 'batchedit/test': 'POST',
  'fileusage/usage': 'POST', 'fileusage/files': 'POST',
  'redirects/resolve': 'POST', 'redirects/links': 'GET', 'redirects/exists': 'GET', 'redirects/report': 'GET',
  'drafts/space': 'GET', 'drafts/check': 'POST',
  'batchmove/check': 'POST',
  'welcome/users': 'POST', 'welcome/preview': 'POST',
  'labels/languages': 'GET', 'labels/load': 'POST', 'labels/translate': 'POST', 'labels/items': 'POST',
  'sitelinks/status': 'POST', 'sitelinks/check': 'POST',
  'wdmerge/check': 'POST', 'wdmerge/items': 'POST',
  'batchstatements/validate': 'POST', 'batchstatements/labels': 'POST',
  'wsocr/index': 'GET', 'wsocr/ocr': 'POST', 'wsocr/status': 'POST',
  'wsindex/config': 'GET', 'wsindex/status': 'GET', 'wsindex/file': 'GET',
  'import/prepare': 'POST',
};

const PREFIX: Record<string, string> = { kitcat: 'cat', importer: 'import' };
const MAX_BODY = 2 * 1024 * 1024;
const ID = /^[a-z]{1,20}$/;

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

function flat(o: Record<string, unknown>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) {
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') q.set(k, String(v));
    else if (Array.isArray(v)) q.set(k, v.filter((x) => typeof x === 'string' || typeof x === 'number').join('|'));
  }
  return q.toString();
}

async function recipeTransform(ctx: TransformContext, text: string, options: Record<string, unknown>): Promise<TransformResult> {
  let recipe;
  try {
    recipe = validateRecipe(options.recipe !== undefined ? options.recipe : { name: typeof options.name === 'string' && options.name.trim() ? options.name : 'Recipe', steps: options.steps });
  } catch (e) {
    if (e instanceof RecipeError) throw bad(e.message, e.code);
    throw e;
  }
  const r = await runRecipe({ target: ctx.target, source: ctx.source ?? null, title: ctx.title }, text, recipe, {
    run: (id, input) => runTransform(id, { ...input, runRules: applyRulesLimited }, input.text, input.options),
  });
  const changes: TransformChange[] = r.steps.flatMap((s) => s.changes.map((c) => ({ ...c, kind: `${s.tool}:${c.kind}` })));
  const notes = [...r.notes, ...r.steps.flatMap((s) => (s.error ? [`${s.label || s.tool}: ${s.error}`] : []))];
  return { text: r.text, changes, summary: r.summary, notes, data: { steps: r.steps } };
}

export function manifest() {
  return {
    transforms: [...TRANSFORM_IDS, 'recipes'],
    tools: TOOL_IDS.map((id) => ({ id, ...TOOL_INFO[id], ...SURFACES[id] })),
  };
}

export default async function v1toolRoutes(app: FastifyInstance) {
  app.addHook('onRequest', async (req, reply) => {
    if (req.url.startsWith('/api/v1/')) cors(req, reply);
  });

  app.post('/api/v1/transform/:id', { config: limited(60), bodyLimit: MAX_BODY }, async (req) => {
    const id = (req.params as Record<string, string>).id;
    if (id !== 'recipes' && !isTransformId(id)) throw bad('Unknown tool.', 'notool');
    const b = body(req);
    if (typeof b.text !== 'string') throw bad('Give the text.');
    if (b.text.length > MAX_TRANSFORM_TEXT) throw bad('The text is too long.', 'toolong');
    const [target, source] = await Promise.all([site(b.wiki), b.source === undefined || b.source === null || b.source === '' ? null : site(b.source)]);
    const ctx: TransformContext = { target, source, title: typeof b.title === 'string' ? b.title.replace(/_/g, ' ').trim().slice(0, 255) : '', runRules: applyRulesLimited };
    const options = obj(b.options);
    try {
      return id === 'recipes' ? await recipeTransform(ctx, b.text, options) : await runTransform(id, ctx, b.text, options);
    } catch (e) {
      if (e instanceof TransformInputError) throw bad(e.message, e.code);
      throw e;
    }
  });

  const alias = async (req: FastifyRequest, reply: FastifyReply) => {
    const p = req.params as Record<string, string>;
    if (!ID.test(p.tool) || !ID.test(p.op)) return reply.code(404).send({ error: 'Not found.', code: 'notfound' });
    const key = `${PREFIX[p.tool] || p.tool}/${p.op}`;
    const method = ALIASES[key];
    if (!method) return reply.code(404).send({ error: 'This endpoint is not in the public API.', code: 'notool' });
    const at = req.url.indexOf('?');
    const query = at >= 0 ? req.url.slice(at + 1) : '';
    const sent = req.method === 'POST' ? obj(req.body) : Object.fromEntries(new URLSearchParams(query));
    const qs = method === 'GET' ? (req.method === 'GET' ? query : flat(sent)) : '';
    const res = await app.inject({
      method,
      url: `/api/${key}${qs ? `?${qs}` : ''}`,
      remoteAddress: req.ip,
      ...(method === 'POST' && { payload: JSON.stringify(sent), headers: { 'content-type': 'application/json' } }),
    });
    const type = res.headers['content-type'];
    if (type) reply.type(String(type));
    const cache = res.headers['cache-control'];
    if (cache) reply.header('Cache-Control', String(cache));
    return reply.code(res.statusCode).send(res.body);
  };

  app.get('/api/v1/:tool/:op', { config: limited(60) }, alias);
  app.post('/api/v1/:tool/:op', { config: limited(60), bodyLimit: MAX_BODY }, alias);

  app.get('/gadget/manifest.json', { config: limited(120) }, async (_req, reply) => {
    return reply
      .header('Cache-Control', 'public, max-age=300')
      .header('Access-Control-Allow-Origin', '*')
      .send(manifest());
  });
}
