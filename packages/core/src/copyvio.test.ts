import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { checkCopyvio, copyvioParams, highlightSegments } from './copyvio';
import { bn, en, stubFetch } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

test('highlightSegments keeps marked text and decodes entities', () => {
  const segs = highlightSegments('Plain &amp; <span class="cv-hl">copied <b>text</b></span><br />end&#x21;');
  assert.deepEqual(segs, [{ t: 'Plain & ', hl: false }, { t: 'copied text', hl: true }, { t: '\nend!', hl: false }]);
});

test('copyvioParams builds search, revision and compare requests', () => {
  assert.deepEqual(copyvioParams(bn, { title: 'ঢাকা' }), { version: '1', lang: 'bn', project: 'wikipedia', detail: 'true', title: 'ঢাকা', action: 'search', use_engine: '0', use_links: '1' });
  const r = copyvioParams(en, { oldid: 77, url: 'https://example.org/a', title: 'X' });
  assert.equal(r.oldid, '77');
  assert.equal(r.title, undefined);
  assert.equal(r.action, 'compare');
  assert.throws(() => copyvioParams(en, { title: 'X', url: 'ftp://x' }));
  assert.throws(() => copyvioParams({ ...en, server: '//www.wikidata.org' }, { title: 'Q1' }));
});

test('checkCopyvio reads the detector answer', async () => {
  stub = stubFetch({ 'https://copyvios.toolforge.org/api.json': (p) => {
    assert.equal(p.get('title'), 'Paris');
    return { status: 'ok', meta: { time: 3.2, cached: false }, page: { title: 'Paris', url: 'https://en.wikipedia.org/wiki/Paris' },
      best: { url: 'https://a.example', confidence: 0.82, violation: 'suspected' },
      sources: [{ url: 'https://a.example', confidence: 0.82, violation: 'suspected' }, { url: 'https://b.example', confidence: 0.1, violation: 'none', skipped: true }],
      detail: { article: 'ab <span class="cv-hl">cd</span>', source: '<span class="cv-hl">cd</span> ef' } };
  } });
  const r = await checkCopyvio(en, { title: 'Paris' });
  assert.equal(r.best?.verdict, 'suspected');
  assert.equal(r.sources[1].skipped, true);
  assert.equal(r.matched, 2);
  assert.equal(r.total, 5);
  assert.match(r.checkUrl, /^https:\/\/copyvios\.toolforge\.org\/\?lang=en&project=wikipedia&title=Paris/);
});

test('checkCopyvio turns detector errors into WikiErrors', async () => {
  stub = stubFetch({ 'https://copyvios.toolforge.org/api.json': () => ({ status: 'error', error: { code: 'bad_title', info: 'The page does not exist.' } }) });
  await assert.rejects(() => checkCopyvio(en, { title: 'Nope', noCache: true }), /does not exist/);
});
