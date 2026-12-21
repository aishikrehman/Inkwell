import { SITE_NAME, SUMMARY_TAIL } from '@wi/shared';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { combineSummaries, parseRecipeJson, RecipeError, recipeId, recipesJson, runRecipe, STARTER_RECIPES, validateRecipe, validateRecipes, type TransformRunner } from './recipes';
import { bn, en } from './test/fake';

test('validates a recipe and drops unknown fields', () => {
  const r = validateRecipe({ name: '  My   recipe ', extra: 1, steps: [{ tool: 'kitcat', options: { tidy: { sort: true } }, label: 'Sort' }, { tool: 'redirects', enabled: false }] });
  assert.equal(r.name, 'My recipe');
  assert.equal(r.id, 'my-recipe');
  assert.deepEqual(r.steps, [{ tool: 'kitcat', options: { tidy: { sort: true } }, label: 'Sort' }, { tool: 'redirects', options: {}, enabled: false }]);
  assert.throws(() => validateRecipe({ name: 'x', steps: [] }), RecipeError);
  assert.throws(() => validateRecipe({ name: 'x', steps: [{ tool: 'nope' }] }), /Unknown tool/);
  assert.throws(() => validateRecipe({ name: '', steps: [{ tool: 'kitcat' }] }), /name/);
  assert.throws(() => validateRecipe({ name: 'x', steps: [{ tool: 'kitcat', options: [] }] }), /options/);
  assert.throws(() => validateRecipe({ name: 'x', steps: Array.from({ length: 21 }, () => ({ tool: 'kitcat' })) }), /at most 20/);
});

test('reads recipe lists from JSON pages and keeps ids unique', () => {
  const list = parseRecipeJson('{"recipes":[{"name":"A","steps":[{"tool":"linkfixer"}]},{"name":"a","steps":[{"tool":"reffill"}]}]}');
  assert.deepEqual(list.map((r) => r.id), ['a', 'a-2']);
  assert.equal(validateRecipes([{ name: 'B', steps: [{ tool: 'tagger' }] }]).length, 1);
  assert.equal(validateRecipes({ name: 'C', steps: [{ tool: 'tagger' }] })[0].name, 'C');
  assert.throws(() => parseRecipeJson('{nope'), /not valid JSON/);
  assert.deepEqual(parseRecipeJson(recipesJson(STARTER_RECIPES)), STARTER_RECIPES);
  assert.equal(recipeId('বিষয়শ্রেণী সাজাও!'), 'বিষয়শ্রেণী-সাজাও');
});

test('starter recipes are valid', () => {
  for (const r of STARTER_RECIPES) assert.deepEqual(validateRecipe(r), r);
  assert.deepEqual(STARTER_RECIPES[0].steps.map((s) => s.tool), ['linkfixer', 'reffill', 'kitcat']);
  assert.deepEqual(STARTER_RECIPES[1].steps.map((s) => s.tool), ['linkfixer', 'kitcat']);
});

test('combines step summaries with the suffix once', () => {
  assert.equal(combineSummaries([`Fixed 2 links · ${SITE_NAME}`, '', `${SITE_NAME}`, `Sorted categories · ${SITE_NAME}`, `Fixed 2 links · ${SITE_NAME}`]), `Fixed 2 links; Sorted categories · ${SITE_NAME}`);
  assert.equal(combineSummaries([], 'manual check'), `manual check · ${SITE_NAME}`);
  assert.equal(combineSummaries([]), `${SITE_NAME}`);
});

test('chains steps, keeps per-step changes and goes on after a failing step', async () => {
  const seen: { id: string; text: string; source: string | null; title: string }[] = [];
  const run: TransformRunner = async (id, input) => {
    seen.push({ id, text: input.text, source: input.source?.dbname ?? null, title: input.title });
    if (id === 'reffill') throw Object.assign(new Error('Citoid is down'), { code: 'citoid' });
    if (id === 'linkfixer') return { text: input.text.replace('[[Paris]]', '[[প্যারিস]]'), changes: [{ kind: 'link', from: 'Paris', to: 'প্যারিস' }], summary: `১টি সংযোগ ঠিক করা হয়েছে · ${SITE_NAME}`, notes: ['one note'] };
    return { text: input.text + '\n[[বিষয়শ্রেণী:ক]]', changes: [{ kind: 'sort', from: '', to: '' }], summary: `বিষয়শ্রেণী সাজানো হয়েছে · ${SITE_NAME}`, notes: [] };
  };
  const recipe = validateRecipe({ name: 'Tidy', steps: [{ tool: 'linkfixer' }, { tool: 'reffill' }, { tool: 'tagger', enabled: false }, { tool: 'kitcat', options: { tidy: { sort: true } } }] });
  const r = await runRecipe({ target: bn, source: en, title: 'ঢাকা' }, 'x [[Paris]]', recipe, { run });
  assert.equal(r.text, 'x [[প্যারিস]]\n[[বিষয়শ্রেণী:ক]]');
  assert.equal(r.changed, true);
  assert.deepEqual(seen.map((s) => s.id), ['linkfixer', 'reffill', 'kitcat']);
  assert.equal(seen[1].text, 'x [[প্যারিস]]');
  assert.equal(seen[0].source, 'enwiki');
  assert.equal(seen[0].title, 'ঢাকা');
  assert.deepEqual(r.steps.map((s) => [s.tool, s.changed, s.skipped, s.error]), [['linkfixer', true, false, null], ['reffill', false, false, 'Citoid is down'], ['tagger', false, true, null], ['kitcat', true, false, null]]);
  assert.equal(r.steps[1].code, 'citoid');
  assert.equal(r.summary, `১টি সংযোগ ঠিক করা হয়েছে; বিষয়শ্রেণী সাজানো হয়েছে · ${SITE_NAME}`);
  assert.deepEqual(r.notes, ['linkfixer: one note']);
  assert.equal(r.changes, 2);

  const stopped = await runRecipe({ target: bn }, 'x', recipe, { run, stopOnError: true });
  assert.deepEqual(stopped.steps.map((s) => s.skipped), [false, false, true, true]);
});

test('runs real offline transforms in order', async () => {
  const recipe = validateRecipe({
    name: 'Files',
    steps: [
      { tool: 'fileusage', options: { from: 'ফাইল:A.jpg', to: 'ফাইল:B.jpg' } },
      { tool: 'fileusage', options: { from: 'ফাইল:B.jpg', to: 'ফাইল:C.jpg' } },
      { tool: 'fileusage', options: { from: 'ফাইল:Z.jpg', to: 'ফাইল:Y.jpg' } },
    ],
  });
  const r = await runRecipe({ target: bn, title: 'ক' }, 'a [[ফাইল:A.jpg|thumb]] b', recipe);
  assert.equal(r.text, 'a [[ফাইল:C.jpg|thumb]] b');
  assert.deepEqual(r.steps.map((s) => s.changed), [true, true, false]);
  assert.ok(r.summary.endsWith(SUMMARY_TAIL));
  assert.equal(r.summary.split(`${SITE_NAME}`).length, 2);

  const bad = await runRecipe({ target: bn }, 'x', validateRecipe({ name: 'No source', steps: [{ tool: 'linkfixer' }] }));
  assert.equal(bad.steps[0].code, 'nosource');
  assert.equal(bad.changed, false);
});
