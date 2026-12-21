import type { FastifyInstance, FastifyRequest } from 'fastify';
import { combineSummaries, diff, edit, parseRecipeJson, readPage, RecipeError, runRecipe, STARTER_RECIPES, TRANSFORM_IDS, validateRecipe, WikiError, type Recipe, type SiteInfo } from '@wi/core';
import { logEdit } from '../edits';
import { bad, body, revid, site, text, title, tokenOf } from '../http';
import { cors, limited } from './public';

const MAX_TEXT = 2 * 1024 * 1024;

function recipeOf(b: Record<string, unknown>): Recipe {
  try {
    if (b.recipe !== undefined) return validateRecipe(b.recipe);
    return validateRecipe({ name: typeof b.name === 'string' && b.name.trim() ? b.name : 'Recipe', steps: b.steps });
  } catch (e) {
    if (e instanceof RecipeError) throw bad(e.message, e.code);
    throw e;
  }
}

const optionalSite = async (v: unknown): Promise<SiteInfo | null> => (typeof v === 'string' && v.trim() ? site(v) : null);

async function prepare(req: FastifyRequest) {
  const b = body(req);
  const [target, source] = await Promise.all([site(b.wiki), optionalSite(b.source)]);
  const recipe = recipeOf(b);
  let content: string;
  let page: { title: string; revid: number } | null = null;
  if (typeof b.text === 'string') {
    if (b.text.length > MAX_TEXT) throw bad('The page text is too long.', 'toolong');
    content = b.text;
  } else {
    const t = title(b.title);
    const found = await readPage(target, t, b.follow === true);
    if (!found) throw new WikiError('missingtitle', `${t} was not found on ${target.dbname}.`);
    content = found.text;
    page = { title: found.title, revid: found.revid };
  }
  const pageTitle = page?.title || (typeof b.title === 'string' ? b.title.replace(/_/g, ' ').trim().slice(0, 255) : '');
  const result = await runRecipe({ target, source, title: pageTitle }, content, recipe, { stopOnError: b.stopOnError === true });
  return { target, recipe, page, pageTitle, content, result };
}

export default async function recipeRoutes(app: FastifyInstance) {
  app.get('/api/recipes/starters', async (req, reply) => {
    reply.header('Cache-Control', 'public, max-age=3600');
    return { recipes: STARTER_RECIPES, tools: TRANSFORM_IDS };
  });

  app.post('/api/recipes/run', async (req) => {
    const { target, recipe, page, pageTitle, content, result } = await prepare(req);
    const d = result.changed && pageTitle ? await diff(target, pageTitle, result.text) : '';
    return { recipe: recipe.name, title: pageTitle, revid: page?.revid ?? 0, oldText: content, ...result, diff: d };
  });

  app.post('/api/recipes/load', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    const page = await readPage(target, t, true);
    if (!page) throw new WikiError('missingtitle', `${t} was not found on ${target.dbname}.`);
    try {
      return { title: page.title, revid: page.revid, recipes: parseRecipeJson(page.text) };
    } catch (e) {
      if (e instanceof RecipeError) throw bad(e.message, e.code);
      throw e;
    }
  });

  app.post('/api/recipes/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    const content = text(b.text);
    if (content.length > MAX_TEXT) throw bad('The page text is too long.', 'toolong');
    const given = typeof b.summary === 'string' ? b.summary.slice(0, 400) : '';
    const sum = combineSummaries([given], typeof b.note === 'string' ? b.note : '');
    const changes = Math.max(0, Math.min(10_000, Math.floor(Number(b.changes) || 0)));
    const token = await tokenOf(req);
    const r = await edit(target.api, token, { title: t, text: content, summary: sum, baseRevid: revid(b.baseRevid), minor: b.minor === true });
    await logEdit(req, { tool: 'recipes', wiki: target.dbname, title: r.title || t, revid: r.revid, summary: sum, changes, nochange: r.nochange });
    return { revid: r.revid, nochange: r.nochange, title: r.title || t, summary: sum };
  });

  app.post('/api/v1/recipe', { config: limited(20) }, async (req, reply) => {
    cors(req, reply);
    const { recipe, page, pageTitle, result } = await prepare(req);
    return { recipe: recipe.name, title: pageTitle, revid: page?.revid ?? 0, ...result };
  });
}
