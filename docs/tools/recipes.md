# Recipes

Runs several text tools (transforms) on a page, in order, as one edit with one summary.

| Method | Path | Body | Answer |
|---|---|---|---|
| GET | `/api/recipes/starters` | | `{ recipes, tools }` starter recipes and the transform ids a step can use |
| POST | `/api/recipes/run` | `{ wiki, source?, title, text?, recipe, stopOnError? }` (or `steps` instead of `recipe`) | `{ recipe, title, revid, oldText, text, changed, changes, steps[], summary, notes, diff }` |
| POST | `/api/recipes/load` | `{ wiki, title }` | `{ title, revid, recipes }` read from a JSON page on the wiki |
| POST | `/api/recipes/save` (login) | `{ wiki, title, text, baseRevid, summary, changes, note?, minor? }` | `{ revid, nochange, title, summary }` |
| POST | `/api/v1/recipe` (public, CORS, 20/min) | as `/api/recipes/run` | as run, without `oldText`/`diff` |

A recipe: `{ "id", "name", "description?", "steps": [{ "tool": "linkfixer", "options": {}, "enabled?": false, "label?": "" }] }` with at most 20 steps; `tool` is a transform id (`linkfixer`, `kitcat`, `reffill`, `tagger`, `disambig`, `batchedit`, `translate`, `fileusage`, `redirects`) and `options` are that transform's options (see SURFACES.md). A recipe page holds `{ "recipes": [...] }`, a list, or one recipe.

## How it works

- Core `recipes.ts`: `validateRecipe(s)`, `parseRecipeJson`, `recipesJson`, `STARTER_RECIPES` ("Tidy article": linkfixer, reffill, kitcat sort; "After import": linkfixer, kitcat sort), `runRecipe(ctx, text, recipe, { stopOnError })`.
- Each step gets the text from the step before. A failing step is reported (`error`, `code`) and the run goes on, unless `stopOnError`. The summary joins the summaries of the steps that changed something and ends with ` · Inkwell` once.
- Recipes live in the browser (`wi-recipes:list`); share them as JSON or load them from a wiki page. The tool never writes the recipe page.
- Page lists: every page is run first (pause/stop), then the review list shows a diff per page; saving uses the delay setting.
