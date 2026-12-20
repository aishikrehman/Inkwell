import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkTerms, itemsOfPages, loadTerms, parseIds, planTermEdit, saveTerms, sitelinkSuggestions, stripDisambiguation, termLanguages, wikipediaOf, type ItemTerms,
} from './labels';
import { WikiError } from './http';
import { bn, stubFetch } from './test/fake';

const WD = 'https://www.wikidata.org/w/api.php';
let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

const item = (o: Partial<ItemTerms> = {}): ItemTerms => ({ id: 'Q1', revid: 10, labels: {}, descriptions: {}, aliases: {}, sitelinks: {}, ...o });

test('parseIds finds unique Q-ids in any text', () => {
  assert.deepEqual(parseIds('Q42, q64\nhttps://www.wikidata.org/wiki/Q42 Q0 P31 Q5x Q7'), ['Q42', 'Q64', 'Q7']);
});

test('stripDisambiguation and wikipediaOf', () => {
  assert.equal(stripDisambiguation('Mercury (planet)'), 'Mercury');
  assert.equal(stripDisambiguation('বুধ (গ্রহ)'), 'বুধ');
  assert.equal(stripDisambiguation('水星（惑星）'), '水星');
  assert.equal(stripDisambiguation('(Album)'), '(Album)');
  assert.equal(stripDisambiguation('A (b) c'), 'A (b) c');
  assert.equal(wikipediaOf('zh-yue'), 'zh_yuewiki');
});

test('itemsOfPages follows normalisation and redirects', async () => {
  stub = stubFetch({
    [bn.api]: (p) => {
      assert.equal(p.get('ppprop'), 'wikibase_item');
      return { query: {
        normalized: [{ from: 'ঢাকা_শহর', to: 'ঢাকা শহর' }],
        redirects: [{ from: 'ঢাকা শহর', to: 'ঢাকা' }],
        pages: [{ title: 'ঢাকা', pageprops: { wikibase_item: 'Q1354' } }, { title: 'নেই', missing: true }],
      } };
    },
  });
  assert.deepEqual(await itemsOfPages(bn, ['ঢাকা_শহর', 'নেই']), [{ title: 'ঢাকা_শহর', qid: 'Q1354' }, { title: 'নেই', qid: null }]);
});

test('loadTerms reads terms and per-language sitelinks', async () => {
  stub = stubFetch({
    [WD]: (p) => {
      assert.equal(p.get('languages'), 'en|bn');
      assert.equal(p.get('sitefilter'), 'enwiki|bnwiki');
      return { entities: {
        Q1: { id: 'Q1', lastrevid: 99, labels: { en: { value: 'Universe' } }, descriptions: {}, aliases: { en: [{ value: 'Cosmos' }] }, sitelinks: { bnwiki: { title: 'মহাবিশ্ব' } } },
        Q2: { id: 'Q2', missing: '' },
      } };
    },
  });
  const [a, b] = await loadTerms(['Q1', 'Q2'], ['en', 'bn', 'bad code!']);
  assert.deepEqual(a, { id: 'Q1', revid: 99, labels: { en: 'Universe' }, descriptions: {}, aliases: { en: ['Cosmos'] }, sitelinks: { bn: 'মহাবিশ্ব' } });
  assert.equal(b.missing, true);
});

test('sitelinkSuggestions fills only empty labels, skips namespaced titles', () => {
  const it = item({ labels: { en: 'Mercury' }, sitelinks: { en: 'Mercury (planet)', bn: 'বুধ (গ্রহ)', de: 'Kategorie:X' } });
  assert.deepEqual(sitelinkSuggestions(it, ['en', 'bn', 'de', 'fr']), { bn: 'বুধ' });
});

test('checkTerms catches equal label and description and long values', () => {
  const it = item({ labels: { en: 'Same' } });
  assert.deepEqual(checkTerms(it, { descriptions: { en: ' Same ' } }), [{ lang: 'en', field: 'both', problem: 'same' }]);
  const long = 'x'.repeat(251);
  assert.deepEqual(checkTerms(it, { labels: { bn: long }, aliases: { fr: [long] } }).map((p) => `${p.lang}:${p.field}:${p.problem}`), ['bn:labels:long', 'fr:aliases:long']);
  assert.deepEqual(checkTerms(it, { labels: { en: 'Other' }, descriptions: { en: 'Same' } }), []);
});

test('planTermEdit sends only changed values and alias differences', () => {
  const it = item({ labels: { en: 'A', bn: 'ক' }, descriptions: { en: 'd' }, aliases: { en: ['x', 'y'] } });
  const plan = planTermEdit(it, {
    labels: { en: 'A', bn: '', fr: '  B  ' },
    descriptions: { en: 'd' },
    aliases: { en: ['y', 'z', 'z'], de: [] },
  });
  assert.equal(plan.count, 3);
  assert.deepEqual(plan.languages, ['bn', 'en', 'fr']);
  assert.deepEqual(plan.data, {
    labels: { bn: { language: 'bn', value: '', remove: '' }, fr: { language: 'fr', value: 'B' } },
    aliases: [{ language: 'en', value: 'x', remove: '' }, { language: 'en', value: 'z', add: '' }],
  });
  assert.equal(planTermEdit(it, { labels: { en: 'A' } }).count, 0);
});

test('saveTerms posts wbeditentity with baserevid and surfaces API errors', async () => {
  const token = { v: 2 as const, accessToken: 't', refreshToken: null, expiresAt: 0 };
  let fail = false;
  stub = stubFetch({
    [WD]: (p) => {
      if (p.get('meta') === 'tokens') return { query: { tokens: { csrftoken: 'c+\\' } } };
      assert.equal(p.get('action'), 'wbeditentity');
      assert.equal(p.get('baserevid'), '10');
      assert.deepEqual(JSON.parse(p.get('data')!), { labels: { bn: { language: 'bn', value: 'ক' } } });
      if (fail) return { error: { code: 'modification-failed', info: 'Item Q2 already has label "ক" and description "x".' } };
      return { success: 1, entity: { id: 'Q1', lastrevid: 11 } };
    },
  });
  const plan = planTermEdit(item(), { labels: { bn: 'ক' } });
  assert.deepEqual(await saveTerms(token, 'Q1', 10, plan, 's'), { revid: 11, nochange: false });
  fail = true;
  await assert.rejects(saveTerms(token, 'Q1', 10, plan, 's'), (e: unknown) => e instanceof WikiError && e.code === 'modification-failed');
  const before = stub.calls.length;
  assert.deepEqual(await saveTerms(token, 'Q1', 10, planTermEdit(item(), {}), 's'), { revid: null, nochange: true });
  assert.equal(stub.calls.length, before);
});

test('termLanguages lists and sorts content languages', async () => {
  stub = stubFetch({ [WD]: () => ({ query: { wbcontentlanguages: { en: { code: 'en', name: 'English', autonym: 'English' }, bn: { code: 'bn', name: 'Bangla', autonym: 'বাংলা' } } } }) });
  assert.deepEqual((await termLanguages('en')).map((l) => l.code), ['bn', 'en']);
});
