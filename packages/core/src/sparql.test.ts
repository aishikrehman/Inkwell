import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { cellArticle, cellEntity, cellPoint, itemsToTitles, parseSparql, resultIds, resultsCsv, runSparql, sparqlTitles, SPARQL_ENDPOINT } from './sparql';
import { config } from './config';
import { bn, stubFetch, wikidataHandler } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

const json = {
  head: { vars: ['item', 'label', 'article', 'coord'] },
  results: { bindings: [
    { item: { type: 'uri', value: 'http://www.wikidata.org/entity/Q1' }, label: { type: 'literal', value: 'A, "b"' }, article: { type: 'uri', value: 'https://bn.wikipedia.org/wiki/%E0%A6%A2%E0%A6%BE%E0%A6%95%E0%A6%BE' }, coord: { type: 'literal', datatype: 'http://www.opengis.net/ont/geosparql#wktLiteral', value: 'Point(90.4 23.7)' } },
    { item: { type: 'uri', value: 'http://www.wikidata.org/entity/Q2' }, label: { type: 'literal', value: 'B' } },
    { item: { type: 'uri', value: 'http://www.wikidata.org/entity/Q1' } },
  ] },
};

test('parses results, ids, articles, points and CSV', () => {
  const r = parseSparql(json);
  assert.deepEqual(r.vars, ['item', 'label', 'article', 'coord']);
  assert.equal(cellEntity(r.rows[0].item), 'Q1');
  assert.deepEqual(cellArticle(r.rows[0].article), { host: 'bn.wikipedia.org', title: 'ঢাকা' });
  assert.deepEqual(cellPoint(r.rows[0].coord), { lat: 23.7, lon: 90.4 });
  assert.deepEqual(resultIds(r, 'item'), ['Q1', 'Q2']);
  assert.deepEqual(sparqlTitles(r, 'article', 'bn.wikipedia.org'), ['ঢাকা']);
  assert.equal(resultsCsv(r).split('\r\n')[1], 'http://www.wikidata.org/entity/Q1,"A, ""b""",https://bn.wikipedia.org/wiki/%E0%A6%A2%E0%A6%BE%E0%A6%95%E0%A6%BE,Point(90.4 23.7)');
  assert.throws(() => parseSparql({}));
});

test('maps items to local titles through sitelinks', async () => {
  stub = stubFetch({ [config.wikidataApi]: wikidataHandler({ Q1: { bnwiki: 'ঢাকা', enwiki: 'Dhaka' }, Q2: { enwiki: 'X' } }) });
  assert.deepEqual(await itemsToTitles(bn, ['Q1', 'Q2', 'bad']), { titles: ['ঢাকা'], missing: ['Q2'] });
});

test('runSparql posts the query and reports errors', async () => {
  stub = stubFetch({ [SPARQL_ENDPOINT]: (p) => (p.get('query')?.includes('BAD') ? new Response('java.lang.Exception: Parse error', { status: 400 }) : json) });
  assert.equal((await runSparql('SELECT * WHERE {}')).rows.length, 3);
  await assert.rejects(runSparql('BAD'), /Parse error/);
  await assert.rejects(runSparql('  '), /Give a query/);
});
