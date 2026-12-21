import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { planSdc, sdcEditData, sdcFiles, sdcSuggestions } from './sdc';
import { config } from './config';
import { makeSite, stubFetch } from './test/fake';

const commons = makeSite({ dbname: 'commonswiki', lang: 'en', host: 'commons.wikimedia.org', ns: [[6, 'File', 'File'], [14, 'Category', 'Category']] });
let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

test('reads files with their depicts and captions', async () => {
  stub = stubFetch({ [commons.api]: (p) => {
    if (p.get('action') === 'wbgetentities') return { entities: { M10: { id: 'M10', lastrevid: 9, labels: { en: { value: 'A cat' } }, statements: { P180: [{ mainsnak: { datavalue: { value: { id: 'Q146' } } } }] } } } };
    return { query: { normalized: [{ from: 'File:cat.jpg', to: 'File:Cat.jpg' }], pages: [{ pageid: 10, ns: 6, title: 'File:Cat.jpg', imageinfo: [{ thumburl: 'https://x/t.jpg' }] }, { ns: 6, title: 'File:None.jpg', missing: true }] } };
  } });
  const files = await sdcFiles(commons, ['File:cat.jpg', 'File:None.jpg']);
  assert.deepEqual(files[0], { title: 'File:Cat.jpg', mid: 'M10', exists: true, thumb: 'https://x/t.jpg', depicts: ['Q146'], captions: { en: 'A cat' }, revid: 9 });
  assert.equal(files[1].mid, null);
});

test('plans only new depicts and empty captions', () => {
  const f = { title: 'File:Cat.jpg', mid: 'M10', exists: true, thumb: null, depicts: ['Q146'], captions: { en: 'A cat' }, revid: 9 };
  const plan = planSdc(f, ['Q146', 'Q5', 'bad'], { en: 'Other', bn: ' বিড়াল ' })!;
  assert.deepEqual(plan, { mid: 'M10', title: 'File:Cat.jpg', addDepicts: ['Q5'], captions: { bn: 'বিড়াল' }, keptCaptions: ['en'] });
  assert.equal(planSdc(f, ['Q146'], { en: 'A cat' }), null);
  assert.equal(planSdc(f, [], { en: 'Other' }, true)!.captions.en, 'Other');
  const data = sdcEditData(plan) as any;
  assert.equal(data.claims[0].mainsnak.property, 'P180');
  assert.equal(data.claims[0].mainsnak.datavalue.value['numeric-id'], 5);
  assert.deepEqual(data.labels, { bn: { language: 'bn', value: 'বিড়াল' } });
});

test('suggests main topics of the file categories', async () => {
  stub = stubFetch({
    [commons.api]: (p) => {
      if (p.get('prop') === 'categories') return { query: { pages: [{ title: 'File:Cat.jpg', categories: [{ title: 'Category:Cats' }, { title: 'Category:Kittens' }] }] } };
      return { query: { pages: [{ title: 'Category:Cats', pageprops: { wikibase_item: 'Q100' } }, { title: 'Category:Kittens', pageprops: { wikibase_item: 'Q200' } }] } };
    },
    [config.wikidataApi]: (p) => {
      if (p.get('props') === 'labels') return { entities: { Q146: { labels: { en: { value: 'cat' } } }, Q200: { labels: { en: { value: 'kitten' } } } } };
      return { entities: { Q100: { claims: { P31: [{ mainsnak: { datavalue: { value: { id: 'Q4167836' } } } }], P301: [{ mainsnak: { datavalue: { value: { id: 'Q146' } } } }] } }, Q200: { claims: {} } } };
    },
  });
  assert.deepEqual(await sdcSuggestions(commons, ['File:Cat.jpg'], 'en'), { 'File:Cat.jpg': [{ id: 'Q146', label: 'cat', from: 'Cats' }, { id: 'Q200', label: 'kitten', from: 'Kittens' }] });
});
