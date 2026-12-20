import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fullTitle, interwikiPrefix, isNs, sourceLink, sourcePrefixes, splitTitle } from './sites';
import { bn, en, makeSite } from './test/fake';

test('splitTitle reads localized, canonical and alias prefixes', () => {
  assert.deepEqual(splitTitle(bn, 'বিষয়শ্রেণী:ফ্রান্স'), { ns: 14, rest: 'ফ্রান্স' });
  assert.deepEqual(splitTitle(bn, 'category:France'), { ns: 14, rest: 'France' });
  assert.deepEqual(splitTitle(bn, 'চিত্র:A_b.jpg'), { ns: 6, rest: 'A b.jpg' });
  assert.deepEqual(splitTitle(en, ' Image : X.png '), { ns: 6, rest: 'X.png' });
  assert.deepEqual(splitTitle(en, 'Star_Wars: Episode IV'), { ns: 0, rest: 'Star Wars: Episode IV' });
  assert.deepEqual(splitTitle(en, ':Paris'), { ns: 0, rest: ':Paris' });
  assert.deepEqual(splitTitle(en, 'Paris'), { ns: 0, rest: 'Paris' });
  assert.ok(isNs(bn, 'Template:X', 10));
});

test('fullTitle uses the localized namespace name', () => {
  assert.equal(fullTitle(bn, 10, 'X'), 'টেমপ্লেট:X');
  assert.equal(fullTitle(en, 14, 'France'), 'Category:France');
  assert.equal(fullTitle(en, 0, 'Paris'), 'Paris');
  assert.equal(fullTitle(en, 999, 'Odd'), 'Odd');
});

test('sourcePrefixes finds every interwiki prefix pointing at the source', () => {
  assert.deepEqual([...sourcePrefixes(bn, en)].sort(), ['en', 'w', 'wikipedia']);
  assert.deepEqual([...sourcePrefixes(en, bn)], []);
});

test('interwikiPrefix prefers the language code, then the shortest', () => {
  assert.equal(interwikiPrefix(bn, en), 'en');
  const simple = makeSite({ dbname: 'simplewiki', lang: 'en', host: 'simple.wikipedia.org', ns: [] });
  const t = makeSite({ dbname: 'x', lang: 'x', host: 'x.org', ns: [], interwiki: [{ prefix: 'simplewiki', url: 'http://simple.wikipedia.org/wiki/$1' }, { prefix: 'Simple', url: 'https://simple.wikipedia.org/wiki/$1' }] });
  assert.equal(interwikiPrefix(t, simple), 'simple');
  assert.equal(interwikiPrefix(en, bn), null);
});

test('sourceLink uses the interwiki prefix or falls back to an external link', () => {
  assert.equal(sourceLink(bn, en, 'Paris'), '[[:en:Paris]]');
  assert.equal(sourceLink(en, bn, 'ঢাকা বিভাগ?'), `[https://bn.wikipedia.org/wiki/${encodeURIComponent('ঢাকা_বিভাগ?')} ঢাকা বিভাগ?]`);
  const https = { ...bn, server: 'https://bn.wikipedia.org' };
  assert.equal(sourceLink(en, https, 'A B'), '[https://bn.wikipedia.org/wiki/A_B A B]');
});
