import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { findStubs, stubDefaults, stubItemFacts, stubOutline, stubSources } from './stubs';
import { addWikis } from './sites';
import { bn, stubFetch } from './test/fake';

const WD = 'https://www.wikidata.org/w/api.php';
const EN = 'https://en.wikipedia.org/w/api.php';
const DE = 'https://de.wikipedia.org/w/api.php';
const FR = 'https://fr.wikipedia.org/w/api.php';

addWikis([
  { dbname: 'bnwiki', url: 'https://bn.wikipedia.org', lang: 'bn', name: 'Bangla Wikipedia' },
  { dbname: 'enwiki', url: 'https://en.wikipedia.org', lang: 'en', name: 'English Wikipedia' },
  { dbname: 'dewiki', url: 'https://de.wikipedia.org', lang: 'de', name: 'German Wikipedia' },
  { dbname: 'frwiki', url: 'https://fr.wikipedia.org', lang: 'fr', name: 'French Wikipedia' },
  { dbname: 'commonswiki', url: 'https://commons.wikimedia.org', lang: 'en', name: 'Commons' },
  { dbname: 'bnwikisource', url: 'https://bn.wikisource.org', lang: 'bn', name: 'Bangla Wikisource' },
]);

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

const info = (sizes: Record<string, number | 'redirect'>) => (p: URLSearchParams) => ({
  query: { pages: p.get('titles')!.split('|').map((t) => (sizes[t] === undefined
    ? { title: t, missing: true }
    : sizes[t] === 'redirect'
      ? { title: t, redirect: true, length: 20 }
      : { title: t, length: sizes[t], pageprops: { wikibase_item: `Q${t.length}` }, revisions: [{ timestamp: '2026-01-02T03:04:05Z', user: 'U' }] })) },
});

test('stubDefaults finds local names from enwiki anchors through Wikidata', async () => {
  stub = stubFetch({ [WD]: (p) => {
    assert.equal(p.get('sites'), 'enwiki');
    assert.equal(p.get('sitefilter'), 'enwiki|bnwiki');
    return { entities: {
      Q1: { sitelinks: { enwiki: { title: 'Template:Stub' }, bnwiki: { title: 'টেমপ্লেট:অসম্পূর্ণ' } } },
      Q2: { sitelinks: { enwiki: { title: 'Category:Stubs' }, bnwiki: { title: 'বিষয়শ্রেণী:অসম্পূর্ণ' } } },
      Q3: { sitelinks: { enwiki: { title: 'Template:Asbox' } } },
    } };
  } });
  assert.deepEqual(await stubDefaults(bn), { template: 'টেমপ্লেট:অসম্পূর্ণ', category: 'বিষয়শ্রেণী:অসম্পূর্ণ', asbox: null });
});

test('findStubs walks subcategories, filters by size and sorts smallest first', async () => {
  stub = stubFetch({ [bn.api]: (p) => {
    if (p.get('list') === 'categorymembers') {
      const cat = p.get('cmtitle');
      if (cat === 'বিষয়শ্রেণী:অসম্পূর্ণ') {
        assert.equal(p.get('cmtype'), 'page|subcat');
        return { query: { categorymembers: [{ ns: 0, title: 'ক', type: 'page' }, { ns: 14, title: 'বিষয়শ্রেণী:খেলা অসম্পূর্ণ', type: 'subcat' }, { ns: 10, title: 'টেমপ্লেট:X', type: 'page' }] } };
      }
      assert.equal(p.get('cmtype'), 'page');
      return { query: { categorymembers: [{ ns: 0, title: 'খ', type: 'page' }, { ns: 0, title: 'গ', type: 'page' }, { ns: 0, title: 'ঘ', type: 'page' }] } };
    }
    return info({ ক: 900, খ: 300, গ: 5000, ঘ: 'redirect' })(p);
  } });
  const r = await findStubs(bn, { from: 'category', name: 'অসম্পূর্ণ', depth: 1, maxBytes: 2000 });
  assert.deepEqual(r.rows.map((x) => [x.title, x.size]), [['খ', 300], ['ক', 900]]);
  assert.equal(r.rows[0].qid, 'Q1');
  assert.equal(r.rows[0].touched, '2026-01-02T03:04:05Z');
  assert.equal(r.scanned, 4);
  assert.equal(r.categories, 2);
});

test('findStubs reads Special:ShortPages and template users', async () => {
  stub = stubFetch({ [bn.api]: (p) => {
    if (p.get('list') === 'querypage') return { query: { querypage: { results: [{ ns: 0, title: 'ক', value: 100 }, { ns: 2, title: 'ব্যবহারকারী:খ', value: 5 }] } } };
    if (p.get('list') === 'embeddedin') { assert.equal(p.get('eititle'), 'টেমপ্লেট:অসম্পূর্ণ'); return { query: { embeddedin: [{ ns: 0, title: 'গ' }] } }; }
    return info({ ক: 100, গ: 200 })(p);
  } });
  assert.deepEqual((await findStubs(bn, { from: 'short' })).rows.map((x) => x.title), ['ক']);
  assert.deepEqual((await findStubs(bn, { from: 'template', name: 'অসম্পূর্ণ' })).rows.map((x) => x.title), ['গ']);
});

test('stubOutline measures sections from byte offsets and skips transcluded ones', () => {
  const o = stubOutline([
    { toclevel: 1, line: '<i>History</i>', number: '1', index: '1', byteoffset: 100, anchor: 'History' },
    { toclevel: 2, line: 'Early', number: '1.1', index: '2', byteoffset: 400, anchor: 'Early' },
    { toclevel: 1, line: 'Other', number: '2', index: 'T-1', byteoffset: null, anchor: 'Other', fromtitle: 'Template:X' },
    { toclevel: 1, line: 'Notes &amp; refs', number: '3', index: '3', byteoffset: 700, anchor: 'Notes' },
  ], 1000, 'A');
  assert.equal(o.lead, 100);
  assert.deepEqual(o.sections.map((s) => [s.heading, s.size]), [['History', 300], ['Early', 300], ['Other', null], ['Notes & refs', 300]]);
});

test('stubItemFacts formats values with labels and falls back to English', async () => {
  stub = stubFetch({ [WD]: (p) => {
    assert.equal(p.get('languages'), 'bn|en');
    const labels: Record<string, Record<string, { value: string }>> = { P31: { bn: { value: 'নিদর্শন' } }, Q5: { en: { value: 'human' } }, P569: { en: { value: 'date of birth' } }, P1082: {}, P214: { en: { value: 'VIAF ID' } } };
    return { entities: Object.fromEntries(p.get('ids')!.split('|').map((id) => [id, { id, labels: labels[id] || {} }])) };
  } });
  const facts = await stubItemFacts({ claims: {
    P214: [{ rank: 'normal', mainsnak: { snaktype: 'value', datatype: 'external-id', datavalue: { type: 'string', value: '123' } } }],
    P31: [{ rank: 'normal', mainsnak: { snaktype: 'value', datatype: 'wikibase-item', datavalue: { type: 'wikibase-entityid', value: { id: 'Q5' } } } }],
    P569: [
      { rank: 'deprecated', mainsnak: { snaktype: 'value', datatype: 'time', datavalue: { type: 'time', value: { time: '+1860-01-01T00:00:00Z', precision: 9 } } } },
      { rank: 'normal', mainsnak: { snaktype: 'value', datatype: 'time', datavalue: { type: 'time', value: { time: '+1861-05-07T00:00:00Z', precision: 11 } } } },
    ],
    P1082: [{ rank: 'normal', mainsnak: { snaktype: 'value', datatype: 'quantity', datavalue: { type: 'quantity', value: { amount: '+42', unit: '1' } } } }],
  } }, 'bn');
  assert.deepEqual(facts.map((f) => [f.label, f.values, f.external]), [
    ['নিদর্শন', ['human (Q5)'], false],
    ['date of birth', ['1861-05-07'], false],
    ['P1082', ['42'], false],
    ['VIAF ID', ['123'], true],
  ]);
});

test('stubSources ranks other-language articles by size with outlines and facts', async () => {
  const parses: string[] = [];
  stub = stubFetch({
    [bn.api]: (p) => {
      if (p.get('action') === 'parse') return { parse: { title: 'ঢাকা', sections: [] } };
      return { query: { pages: [{ title: 'ঢাকা', length: 800, pageprops: { wikibase_item: 'Q1353' } }] } };
    },
    [WD]: (p) => {
      if (p.get('props') === 'labels') return { entities: Object.fromEntries(p.get('ids')!.split('|').map((id) => [id, { labels: { en: { value: `L-${id}` } } }])) };
      assert.equal(p.get('ids'), 'Q1353');
      return { entities: { Q1353: {
        labels: { bn: { value: 'ঢাকা' } }, descriptions: { en: { value: 'capital' } },
        claims: { P17: [{ rank: 'normal', mainsnak: { snaktype: 'value', datatype: 'wikibase-item', datavalue: { type: 'wikibase-entityid', value: { id: 'Q902' } } } }] },
        sitelinks: { bnwiki: { site: 'bnwiki', title: 'ঢাকা' }, enwiki: { site: 'enwiki', title: 'Dhaka' }, dewiki: { site: 'dewiki', title: 'Dhaka' }, frwiki: { site: 'frwiki', title: 'Dacca' }, commonswiki: { site: 'commonswiki', title: 'Category:Dhaka' }, bnwikisource: { site: 'bnwikisource', title: 'ঢাকা' } },
      } } };
    },
    [EN]: (p) => {
      if (p.get('action') === 'parse') { parses.push('en'); return { parse: { title: 'Dhaka', sections: [{ toclevel: 1, line: 'History', number: '1', index: '1', byteoffset: 2000, anchor: 'History' }] } }; }
      return { query: { pages: [{ title: 'Dhaka', length: 90000 }] } };
    },
    [DE]: (p) => {
      if (p.get('action') === 'parse') { parses.push('de'); return { error: { code: 'missingtitle', info: 'gone' } }; }
      return { query: { pages: [{ title: 'Dhaka', length: 30000 }] } };
    },
    [FR]: (p) => {
      if (p.get('action') === 'parse') parses.push('fr');
      return { query: { pages: [{ title: 'Dacca', missing: true }] } };
    },
  });
  const r = await stubSources(bn, 'ঢাকা', { top: 2 });
  assert.equal(r.qid, 'Q1353');
  assert.equal(r.label, 'ঢাকা');
  assert.equal(r.description, 'capital');
  assert.equal(r.others, 2);
  assert.deepEqual(r.sources.map((s) => [s.wiki, s.size]), [['enwiki', 90000], ['dewiki', 30000]]);
  assert.equal(r.sources[0].lead, 2000);
  assert.deepEqual(r.sources[0].sections?.map((s) => [s.heading, s.size]), [['History', 88000]]);
  assert.equal(r.sources[1].sections, null);
  assert.ok(r.sources[1].error);
  assert.deepEqual(parses.sort(), ['de', 'en']);
  assert.deepEqual(r.facts.map((f) => [f.label, f.values]), [['L-P17', ['L-Q902 (Q902)']]]);
});
