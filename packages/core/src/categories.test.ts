import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyCatOps, catSyntax, normCat, parseCategories, parseDefaultSort, setDefaultSort, sortCategories, topCategories, type MagicWord } from './categories';
import type { Namespace } from './sites';

const namespaces = new Map<number, Namespace>([[14, { id: 14, name: 'বিষয়শ্রেণী', canonical: 'Category', firstLetter: true }]]);
const lookup = new Map<string, number>([['বিষয়শ্রেণী', 14], ['category', 14], ['বিষয়শ্রেণি', 14]]);
const syn = catSyntax({ namespaces, lookup });

test('parses localized, canonical and alias names with sort keys', () => {
  const text = 'Text\n[[বিষয়শ্রেণী:ক]]\n[[category:b_c|Key]]\n[[ বিষয়শ্রেণি : d ]]\n[[:Category:Link]]\n<!-- [[Category:Hidden]] -->';
  const links = parseCategories(syn, text);
  assert.deepEqual(links.map((l) => [l.name, l.sortkey]), [['ক', null], ['B c', 'Key'], ['D', null]]);
});

test('normalizes input with or without prefix', () => {
  assert.equal(normCat(syn, 'Category:foo_bar'), 'Foo bar');
  assert.equal(normCat(syn, '[[বিষয়শ্রেণী:x|y]]'), 'X');
  assert.equal(normCat(syn, 'plain'), 'Plain');
});

test('adds after the last category line', () => {
  const text = 'Body\n\n[[Category:A]]\n[[Category:B|k]]\n{{Stub}}';
  const r = applyCatOps(syn, text, [{ op: 'add', name: 'C' }, { op: 'add', name: 'a' }]);
  assert.equal(r.text, 'Body\n\n[[Category:A]]\n[[Category:B|k]]\n[[বিষয়শ্রেণী:C]]\n{{Stub}}');
  assert.equal(r.applied.length, 1);
  assert.equal(r.skipped.length, 1);
});

test('adds at the end when there are no categories', () => {
  assert.equal(applyCatOps(syn, 'Body\n', [{ op: 'add', name: 'X', sortkey: 'k' }]).text, 'Body\n\n[[বিষয়শ্রেণী:X|k]]');
});

test('removes whole lines and inline links', () => {
  const text = 'Body [[Category:Inline]] end\n[[Category:A]]\n[[Category:B]]';
  const r = applyCatOps(syn, text, [{ op: 'remove', name: 'A' }, { op: 'remove', name: 'Inline' }, { op: 'remove', name: 'Nope' }]);
  assert.equal(r.text, 'Body  end\n[[Category:B]]');
  assert.equal(r.skipped.length, 1);
});

test('renames keeping prefix and sort key, merging duplicates', () => {
  const text = '[[Category:A|key]]\n[[Category:B]]';
  assert.equal(applyCatOps(syn, text, [{ op: 'rename', from: 'A', to: 'C' }]).text, '[[Category:C|key]]\n[[Category:B]]');
  assert.equal(applyCatOps(syn, text, [{ op: 'rename', from: 'A', to: 'B' }]).text, '[[Category:B]]');
});

test('changes and clears sort keys', () => {
  const text = '[[Category:A|old]]';
  assert.equal(applyCatOps(syn, text, [{ op: 'sortkey', name: 'A', sortkey: 'new' }]).text, '[[Category:A|new]]');
  assert.equal(applyCatOps(syn, text, [{ op: 'sortkey', name: 'A', sortkey: null }]).text, '[[Category:A]]');
});

test('sorts categories with the eponym first, gathered or in place', () => {
  const text = 'Body\n[[Category:Zeta]]\n{{Stub}}\n[[Category:Alpha|k]]\n[[Category:Paris]]\n{{Nav|[[Category:Inside]]}}';
  const gathered = sortCategories(syn, text, { eponym: 'Paris', lang: 'en' });
  assert.equal(gathered.text, 'Body\n{{Stub}}\n[[Category:Paris]]\n[[Category:Alpha|k]]\n[[Category:Zeta]]\n{{Nav|[[Category:Inside]]}}');
  const kept = sortCategories(syn, text, { eponym: 'Paris', lang: 'en', keepInPlace: true });
  assert.equal(kept.text, 'Body\n[[Category:Paris]]\n{{Stub}}\n[[Category:Alpha|k]]\n[[Category:Zeta]]\n{{Nav|[[Category:Inside]]}}');
  assert.equal(sortCategories(syn, '[[Category:A]]\n[[Category:B]]').changed, false);
  assert.deepEqual(topCategories(syn, '<includeonly>[[Category:T]]</includeonly>[[Category:P]]').map((l) => l.name), ['P']);
});

const ds: MagicWord = { aliases: ['পাতাসাজাও:', 'DEFAULTSORT:', 'DEFAULTSORTKEY:'], caseSensitive: true };

test('reads, changes, adds and removes DEFAULTSORT with local aliases', () => {
  assert.deepEqual(parseDefaultSort(ds, 'x {{DEFAULTSORT: Smith, John }} y').map((d) => [d.word, d.key]), [['DEFAULTSORT:', 'Smith, John']]);
  assert.equal(parseDefaultSort(ds, '{{defaultsort:x}}').length, 0);
  assert.equal(setDefaultSort(syn, ds, 'Body\n{{পাতাসাজাও:ক}}\n[[Category:A]]', 'খ').text, 'Body\n{{পাতাসাজাও:খ}}\n[[Category:A]]');
  assert.equal(setDefaultSort(syn, ds, 'Body\n\n[[Category:A]]', 'Key').text, 'Body\n\n{{পাতাসাজাও:Key}}\n[[Category:A]]');
  assert.equal(setDefaultSort(syn, ds, 'Body', 'Key').text, 'Body\n\n{{পাতাসাজাও:Key}}');
  assert.equal(setDefaultSort(syn, ds, 'Body\n{{DEFAULTSORT:K}}\n[[Category:A]]', null).text, 'Body\n[[Category:A]]');
  assert.equal(setDefaultSort(syn, ds, 'Body\n{{DEFAULTSORT:K}}', 'K').changed, false);
});

test('gathers misplaced categories after DEFAULTSORT, above stubs, without duplicates', () => {
  const text = 'Intro [[Category:Mid]] text.\n\n{{DEFAULTSORT:Key}}\n[[Category:B]]\n\n\n[[Category:A]]\n{{Geo-stub}}\n[[Category:B|x]]\n{{Local box}}\n[[Category:C]]\n<!-- [[Category:Z]] -->';
  const r = sortCategories(syn, text, { lang: 'en', magic: ds, below: ['local_box'] });
  assert.equal(r.text, 'Intro  text.\n\n{{DEFAULTSORT:Key}}\n[[Category:A]]\n[[Category:B|x]]\n[[Category:C]]\n[[Category:Mid]]\n{{Geo-stub}}\n{{Local box}}\n<!-- [[Category:Z]] -->');
  const stubFirst = sortCategories(syn, 'Body\n\n{{Foo-stub}}\n[[Category:B]]\n[[Category:A]]', { lang: 'en', magic: ds });
  assert.equal(stubFirst.text, 'Body\n\n[[Category:A]]\n[[Category:B]]\n{{Foo-stub}}');
});
