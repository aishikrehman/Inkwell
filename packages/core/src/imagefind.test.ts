import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fillImageParam, findImages, p18Proposals } from './imagefind';
import { bn, stubFetch } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

const BN = 'https://bn.wikipedia.org/w/api.php';
const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const WD = 'https://www.wikidata.org/w/api.php';

test('fillImageParam fills the first empty image parameter inside a template', () => {
  const text = '{{Infobox person\n| name = X\n| image =\n| caption = \n}}\nimage = here';
  assert.deepEqual(fillImageParam(text, 'A.jpg'), { text: '{{Infobox person\n| name = X\n| image = A.jpg\n| caption = \n}}\nimage = here', param: 'image' });
  assert.equal(fillImageParam('{{Infobox|image = B.jpg}}', 'A.jpg'), null);
  assert.deepEqual(fillImageParam('{{তথ্যছক|চিত্র=|x=1}}', 'A.jpg')?.text, '{{তথ্যছক|চিত্র= A.jpg|x=1}}');
  assert.equal(fillImageParam('|image=}}', 'A.jpg'), null);
});

function pages(p: URLSearchParams) {
  if (p.get('prop') === 'pageimages|pageprops') {
    return {
      query: {
        pages: [
          { title: 'Has', pageimage: 'X.jpg', pageprops: { wikibase_item: 'Q1' } },
          { title: 'None', pageprops: { wikibase_item: 'Q2' } },
          { title: 'Cat', pageprops: { wikibase_item: 'Q3' } },
          { title: 'Noitem' },
          { title: 'Gone', missing: true },
        ],
      },
    };
  }
  return { query: { pages: [{ title: 'File:Lead.jpg', imagerepository: 'shared' }] } };
}

const commons = (p: URLSearchParams) => {
  if (p.get('list') === 'categorymembers') return { query: { categorymembers: [{ title: 'File:C1.jpg' }, { title: 'File:Doc.pdf' }] } };
  const titles = p.get('titles')!.split('|');
  return { query: { pages: titles.map((t) => ({ title: t, imageinfo: [{ thumburl: `https://t/${t}`, descriptionurl: `https://d/${t}`, width: 10, height: 10 }] })) } };
};

test('findImages proposes Wikidata image properties and Commons category files', async () => {
  stub = stubFetch({
    [BN]: pages,
    [WD]: () => ({
      entities: {
        Q2: { claims: { P18: [{ rank: 'normal', mainsnak: { snaktype: 'value', datavalue: { value: 'Pic one.jpg' } } }], P41: [{ rank: 'deprecated', mainsnak: { snaktype: 'value', datavalue: { value: 'Old.svg' } } }] } },
        Q3: { claims: { P373: [{ rank: 'normal', mainsnak: { snaktype: 'value', datavalue: { value: 'Things' } } }] }, sitelinks: {} },
      },
    }),
    [COMMONS]: commons,
  });
  const r = await findImages(bn, ['Has', 'None', 'Cat', 'Noitem', 'Gone']);
  assert.deepEqual(r.withImage, ['Has']);
  assert.deepEqual(r.noItem, ['Noitem']);
  assert.deepEqual(r.missing, ['Gone']);
  assert.deepEqual(r.pages.map((p) => [p.title, p.candidates.map((c) => `${c.source}:${c.file}`)]), [
    ['None', ['P18:Pic one.jpg']],
    ['Cat', ['category:C1.jpg']],
  ]);
  assert.equal(r.pages[1].category, 'Things');
});

test('p18Proposals skips items with P18 and offers the lead image and category files', async () => {
  stub = stubFetch({
    [BN]: (p) => (p.get('prop') === 'pageimages|pageprops'
      ? { query: { pages: [{ title: 'A', pageimage: 'Lead.jpg', pageprops: { wikibase_item: 'Q1' } }, { title: 'B', pageprops: { wikibase_item: 'Q2' } }] } }
      : pages(p)),
    [WD]: () => ({
      entities: {
        Q1: { lastrevid: 9, claims: {}, sitelinks: { commonswiki: { title: 'Category:Things' } } },
        Q2: { lastrevid: 5, claims: { P18: [{ rank: 'normal', mainsnak: { snaktype: 'value', datavalue: { value: 'Y.jpg' } } }] } },
      },
    }),
    [COMMONS]: commons,
  });
  const r = await p18Proposals(bn, ['A', 'B']);
  assert.deepEqual(r.hasImage, ['B']);
  assert.equal(r.proposals.length, 1);
  assert.equal(r.proposals[0].lastrevid, 9);
  assert.deepEqual(r.proposals[0].candidates.map((c) => `${c.source}:${c.file}`), ['lead:Lead.jpg', 'category:C1.jpg']);
});
