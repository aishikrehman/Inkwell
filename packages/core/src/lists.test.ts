import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fetchList, toSourceTitles } from './lists';
import { WikiError } from './http';
import { bn, en, stubFetch } from './test/fake';

type Member = [number, string];
const tree: Record<string, Member[][]> = {
  'Category:Root': [[[0, 'Apple'], [14, 'Category:Sub']], [[0, 'Banana'], [0, 'Redirect page']]],
  'Category:Sub': [[[0, 'Cherry'], [14, 'Category:Root'], [14, 'Category:Sub2'], [0, 'Apple']]],
  'Category:Sub2': [[[0, 'Date'], [10, 'Template:T'], [14, 'Category:Sub3']]],
  'Category:Sub3': [[[0, 'Elder']]],
  'Category:Other': [[[0, 'Banana'], [0, 'Cherry'], [0, 'Fig']]],
};

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

function stubLists() {
  stub = stubFetch({
    [en.api]: (p) => {
      if (p.get('list') === 'categorymembers') {
        const pages = tree[p.get('cmtitle')!] || [[]];
        const i = Number(p.get('cmcontinue') || 0);
        const rows = pages[i].map(([ns, title]) => ({ ns, title }));
        return { query: { categorymembers: rows }, ...(i + 1 < pages.length && { continue: { cmcontinue: String(i + 1), continue: '-||' } }) };
      }
      if (p.get('prop') === 'info') {
        return { query: { pages: p.get('titles')!.split('|').map((title) => ({ title, ...(title.startsWith('Redirect') && { redirect: true }) })) } };
      }
      throw new Error(`Unexpected ${p}`);
    },
  });
  return stub;
}

const catCalls = () => stub!.calls.filter((c) => c.params.get('list') === 'categorymembers').map((c) => `${c.params.get('cmtitle')}@${c.params.get('cmcontinue') || 0}`);

test('category paging follows continue and keeps the continue token', async () => {
  stubLists();
  const r = await fetchList(en, 'category', { title: 'Root' });
  assert.deepEqual(r, { titles: ['Apple', 'Category:Sub', 'Banana', 'Redirect page'], truncated: false });
  assert.deepEqual(catCalls(), ['Category:Root@0', 'Category:Root@1']);
  assert.equal(stub!.calls[1].params.get('continue'), '-||');
});

test('category depth recursion visits each category once', async () => {
  stubLists();
  const r = await fetchList(en, 'category', { title: 'Category:Root', depth: 2 });
  assert.deepEqual(r.titles, ['Apple', 'Category:Sub', 'Banana', 'Redirect page', 'Cherry', 'Category:Root', 'Category:Sub2', 'Date', 'Template:T', 'Category:Sub3']);
  assert.deepEqual(catCalls(), ['Category:Root@0', 'Category:Root@1', 'Category:Sub@0', 'Category:Sub2@0']);
});

test('category depth is capped and namespaces filter results', async () => {
  stubLists();
  const r = await fetchList(en, 'category', { title: 'Root', depth: 9, namespaces: [0] });
  assert.deepEqual(r.titles, ['Apple', 'Banana', 'Redirect page', 'Cherry', 'Date', 'Elder']);
  stub!.restore();
  stubLists();
  const limited = await fetchList(en, 'category', { title: 'Root', depth: 3 }, 3);
  assert.deepEqual(limited, { titles: ['Apple', 'Category:Sub', 'Banana'], truncated: true });
});

test('include, exclude and redirect filters', async () => {
  stubLists();
  assert.deepEqual((await fetchList(en, 'category', { title: 'Root', filter: { include: '^[AB]' } })).titles, ['Apple', 'Banana']);
  assert.deepEqual((await fetchList(en, 'category', { title: 'Root', filter: { exclude: ':' } })).titles, ['Apple', 'Banana', 'Redirect page']);
  assert.deepEqual((await fetchList(en, 'category', { title: 'Root', filter: { redirects: 'only' } })).titles, ['Redirect page']);
  assert.deepEqual((await fetchList(en, 'category', { title: 'Root', filter: { redirects: 'none', exclude: 'Sub' } })).titles, ['Apple', 'Banana']);
  await assert.rejects(fetchList(en, 'category', { title: 'Root', filter: { include: '(' } }), WikiError);
});

test('intersection of categories', async () => {
  stubLists();
  assert.deepEqual((await fetchList(en, 'intersection', { titles: ['Root', 'Other'] })).titles, ['Banana']);
  assert.deepEqual((await fetchList(en, 'intersection', { titles: ['Root', 'Other'], depth: 1 })).titles, ['Banana', 'Cherry']);
  await assert.rejects(fetchList(en, 'intersection', { titles: ['Root'] }), WikiError);
});

test('missing parameters are rejected', async () => {
  stubLists();
  await assert.rejects(fetchList(en, 'category', { title: ' ' }), (e: unknown) => e instanceof WikiError && e.code === 'badparams');
  await assert.rejects(fetchList(en, 'petscan', { psid: 'abc' }), WikiError);
  await assert.rejects(fetchList(en, 'watchlist', {}), (e: unknown) => e instanceof WikiError && e.code === 'login');
});

test('toSourceTitles maps target namespaces to source names', () => {
  assert.deepEqual(toSourceTitles(bn, en, ['বিষয়শ্রেণী:X', 'টেমপ্লেট:Y', 'চিত্র:Z.jpg', 'Plain', 'Odd: title']), ['Category:X', 'Template:Y', 'File:Z.jpg', 'Plain', 'Odd: title']);
});
