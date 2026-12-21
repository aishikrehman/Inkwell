import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { addPageviews, buildMissingQuery, findMissing, itemLinkOn, qidsFromBindings, sortMissing, suggestItems, unconnectedTitles, WDQS_URL, type MissingRow } from './missing';
import { config } from './config';
import { bn, en, stubFetch } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

const lv = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([language, value]) => [language, { language, value }]));
const sl = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([site, title]) => [site, { site, title }]));

const items: Record<string, any> = {
  Q1: { id: 'Q1', labels: lv({ bn: 'প্যারিস', en: 'Paris' }), descriptions: lv({ en: 'capital of France' }), sitelinks: sl({ enwiki: 'Paris', bnwiki: 'প্যারিস', dewiki: 'Paris' }) },
  Q2: { id: 'Q2', labels: lv({ en: 'Lyon' }), descriptions: lv({ bn: 'ফ্রান্সের শহর', en: 'city in France' }), sitelinks: sl({ enwiki: 'Lyon', dewiki: 'Lyon', frwiki: 'Lyon' }) },
  Q3: { id: 'Q3', labels: lv({ en: 'Nice' }), descriptions: {}, sitelinks: sl({ enwiki: 'Nice' }) },
  Q4: { id: 'Q4', labels: lv({ en: 'Only German' }), descriptions: {}, sitelinks: sl({ dewiki: 'Nur' }) },
};

function wd(p: URLSearchParams) {
  assert.equal(p.get('action'), 'wbgetentities');
  const ids = p.get('ids')!.split('|');
  assert.ok(ids.length <= 50);
  return { entities: Object.fromEntries(ids.map((id) => [id, items[id] || { id, missing: '' }])) };
}

test('buildMissingQuery checks ids and filters on both wikis', () => {
  const q = buildMissingQuery({ cls: 'q5', prop: 'P27', value: 'Q902', subclasses: true }, en, bn, 300);
  assert.match(q, /wdt:P31\/wdt:P279\* wd:Q5/);
  assert.match(q, /wdt:P27 wd:Q902/);
  assert.match(q, /schema:isPartOf <https:\/\/en\.wikipedia\.org\/>/);
  assert.match(q, /FILTER NOT EXISTS \{ \?tgt schema:about \?item ; schema:isPartOf <https:\/\/bn\.wikipedia\.org\/> \. \}/);
  assert.match(q, /LIMIT 300$/);
  assert.throws(() => buildMissingQuery({ prop: 'P27' }, en, bn));
  assert.throws(() => buildMissingQuery({ cls: 'X5' }, en, bn));
  assert.throws(() => buildMissingQuery({}, en, bn));
});

test('qidsFromBindings prefers ?item and skips non-items', () => {
  const b = [
    { other: { type: 'uri', value: 'http://www.wikidata.org/entity/Q9' }, item: { type: 'uri', value: 'http://www.wikidata.org/entity/Q2' } },
    { x: { type: 'literal', value: 'Q7' }, y: { type: 'uri', value: 'http://www.wikidata.org/entity/Q3' } },
    { item: { type: 'uri', value: 'http://www.wikidata.org/entity/Q2' } },
    { item: { type: 'uri', value: 'http://www.wikidata.org/entity/P31' } },
  ];
  assert.deepEqual(qidsFromBindings(b), ['Q2', 'Q3']);
});

test('findMissing from a list keeps pages without a target sitelink', async () => {
  stub = stubFetch({
    [en.api]: (p) => {
      assert.equal(p.get('prop'), 'pageprops');
      return { query: {
        normalized: [{ from: 'lyon', to: 'Lyon' }],
        redirects: [{ from: 'Paname', to: 'Paris' }],
        pages: [
          { title: 'Paris', pageprops: { wikibase_item: 'Q1' } },
          { title: 'Lyon', pageprops: { wikibase_item: 'Q2' } },
          { title: 'Nice', pageprops: { wikibase_item: 'Q3' } },
          { title: 'Unlinked' },
          { title: 'Mercury', pageprops: { wikibase_item: 'Q8', disambiguation: '' } },
          { title: 'Nowhere', missing: true },
        ],
      } };
    },
    [config.wikidataApi]: wd,
  });
  const r = await findMissing(en, bn, { from: 'list', titles: ['Paname', 'lyon', 'Nice', 'Unlinked', 'Mercury', 'Nowhere'] });
  assert.deepEqual(r.rows.map((x) => x.title), ['Lyon', 'Nice', 'Unlinked']);
  const lyon = r.rows[0];
  assert.equal(lyon.sitelinks, 3);
  assert.equal(lyon.label, 'Lyon');
  assert.equal(lyon.labelLang, 'en');
  assert.equal(lyon.description, 'ফ্রান্সের শহর');
  assert.equal(lyon.descriptionLang, 'bn');
  assert.equal(r.rows[2].qid, null);
  assert.equal(r.checked, 6);
});

test('findMissing from a query reads items and adds page views', async () => {
  stub = stubFetch({
    [WDQS_URL]: (p) => {
      assert.match(p.get('query')!, /wd:Q515/);
      return { results: { bindings: ['Q1', 'Q2', 'Q3', 'Q4'].map((q) => ({ item: { type: 'uri', value: `http://www.wikidata.org/entity/${q}` } })) } };
    },
    [config.wikidataApi]: wd,
    [en.api]: (p) => {
      assert.equal(p.get('prop'), 'pageviews');
      assert.equal(p.get('pvipdays'), '30');
      if (!p.get('pvipcontinue')) return { continue: { pvipcontinue: 'x', continue: '||' }, query: { pages: [{ title: 'Lyon', pageviews: { '2026-12-01': 10, '2026-12-02': null } }, { title: 'Nice' }] } };
      return { query: { pages: [{ title: 'Nice', pageviews: { '2026-12-01': 50 } }] } };
    },
  });
  const r = await findMissing(en, bn, { from: 'class', cls: 'Q515' }, { views: 30 });
  assert.deepEqual(r.rows.map((x) => [x.title, x.views]), [['Nice', 50], ['Lyon', 10]]);
});

test('sortMissing and addPageviews with no data', async () => {
  const row = (title: string, sitelinks: number | null, views: number | null): MissingRow => ({ title, qid: null, sitelinks, views, label: '', labelLang: '', description: '', descriptionLang: '' });
  const rows = [row('B', 2, 5), row('A', 9, null), row('C', 2, 7)];
  assert.deepEqual(sortMissing(rows, 'sitelinks').map((r) => r.title), ['A', 'B', 'C']);
  assert.deepEqual(sortMissing(rows, 'views').map((r) => r.title), ['C', 'B', 'A']);
  assert.deepEqual(sortMissing(rows, 'title').map((r) => r.title), ['A', 'B', 'C']);
  stub = stubFetch({ [en.api]: () => ({ query: { pages: [{ title: 'A' }] } }) });
  await addPageviews(en, rows, 30);
  assert.equal(rows[1].views, null);
});

test('unconnectedTitles keeps articles only', async () => {
  stub = stubFetch({ [bn.api]: (p) => {
    assert.equal(p.get('qppage'), 'UnconnectedPages');
    return { query: { querypage: { cached: true, cachedtimestamp: '2026-12-20T00:00:00Z', results: [{ ns: 0, title: 'ক' }, { ns: 10, title: 'টেমপ্লেট:খ' }, { ns: 0, title: 'গ' }] } } };
  } });
  assert.deepEqual(await unconnectedTitles(bn, 10), { titles: ['ক', 'গ'], cached: true, cachedAt: '2026-12-20T00:00:00Z' });
});

test('suggestItems finds items by langlinks and by search in two languages', async () => {
  const site = { ...bn, interwiki: bn.interwiki.map((i) => (i.prefix === 'de' ? { ...i, language: true } : i)) };
  const searched: string[] = [];
  stub = stubFetch({
    [bn.api]: () => ({ query: { pages: [
      { title: 'লিয়োঁ (শহর)', langlinks: [{ lang: 'en', title: 'Lyon' }, { lang: 'de', title: 'Lyon' }] },
      { title: 'প্যারিস', pageprops: { wikibase_item: 'Q1' } },
      { title: 'নেই', missing: true },
    ] } }),
    [config.matrixApi]: () => ({ sitematrix: {
      count: 2,
      0: { code: 'en', site: [{ url: 'https://en.wikipedia.org', dbname: 'enwiki', code: 'wiki' }] },
      1: { code: 'de', site: [{ url: 'https://de.wikipedia.org', dbname: 'dewiki', code: 'wiki' }] },
      specials: [],
    } }),
    [config.wikidataApi]: (p) => {
      const a = p.get('action');
      if (a === 'wbsearchentities') {
        searched.push(`${p.get('language')}:${p.get('search')}`);
        return { search: p.get('language') === 'en' ? [{ id: 'Q2' }, { id: 'Q1' }] : [{ id: 'Q3' }] };
      }
      if (p.get('sites')) {
        const db = p.get('sites')!;
        return { entities: { Q2: { id: 'Q2', sitelinks: sl({ [db]: 'Lyon' }) } } };
      }
      assert.equal(p.get('sitefilter'), 'bnwiki');
      const ids = p.get('ids')!.split('|');
      return { entities: Object.fromEntries(ids.map((id) => {
        const e = items[id];
        return [id, { ...e, sitelinks: e.sitelinks.bnwiki ? sl({ bnwiki: e.sitelinks.bnwiki.title }) : {} }];
      })) };
    },
  });
  const rows = await suggestItems(site, ['লিয়োঁ (শহর)', 'প্যারিস', 'নেই']);
  assert.deepEqual(searched.sort(), ['bn:লিয়োঁ', 'en:লিয়োঁ']);
  const [lyon, paris, none] = rows;
  assert.equal(lyon.langlinks, 2);
  assert.deepEqual(lyon.suggestions.map((s) => [s.qid, s.matches, s.linked]), [['Q2', 2, null], ['Q3', 0, null], ['Q1', 0, 'প্যারিস']]);
  assert.deepEqual(lyon.suggestions[0].via.sort(), ['langlinks', 'search-en']);
  assert.equal(lyon.suggestions[0].description, 'ফ্রান্সের শহর');
  assert.equal(paris.qid, 'Q1');
  assert.deepEqual(paris.suggestions, []);
  assert.equal(none.exists, false);
});

test('itemLinkOn reports the current sitelink', async () => {
  stub = stubFetch({ [config.wikidataApi]: (p) => (p.get('ids') === 'Q1'
    ? { entities: { Q1: { id: 'Q1', sitelinks: sl({ bnwiki: 'প্যারিস' }) } } }
    : { entities: { Q9: { id: 'Q9', missing: '' } } }) });
  assert.deepEqual(await itemLinkOn('Q1', 'bnwiki'), { exists: true, linked: 'প্যারিস' });
  assert.deepEqual(await itemLinkOn('Q9', 'bnwiki'), { exists: false, linked: null });
});
