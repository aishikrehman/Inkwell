import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyTags, findTagTemplates, normalizeTagSet, readTags, tagName, templateAliases, type TagSet } from './tagger';
import { bn, en, stubFetch, wikidataHandler, wikiHandler } from './test/fake';

const set: TagSet = {
  tags: [
    { key: 'unref', label: 'No refs', name: 'তথ্যসূত্রহীন', dated: true, params: '' },
    { key: 'orphan', label: 'Orphan', name: 'এতিম', dated: true, params: '' },
    { key: 'cleanup', label: 'Cleanup', name: 'পরিষ্করণ', dated: false, params: 'reason=' },
  ],
  multiple: 'একাধিক সমস্যা',
  dateParam: 'তারিখ',
  above: ['সংক্ষিপ্ত বিবরণ'],
};
const aliases = new Map([['তথ্যসূত্রহীন', 'তথ্যসূত্রহীন'], ['Unreferenced', 'তথ্যসূত্রহীন'], ['এতিম', 'এতিম'], ['Orphan', 'এতিম'], ['একাধিক সমস্যা', 'একাধিক সমস্যা'], ['Multiple issues', 'একাধিক সমস্যা']]);
const opts = { add: [] as string[], remove: [] as string[], date: '', group: true };

test('normalizes template names with or without prefix', () => {
  assert.equal(tagName(bn, 'টেমপ্লেট:এতিম'), 'এতিম');
  assert.equal(tagName(bn, '{{template:orphan}}'), 'Orphan');
  assert.equal(tagName(null, 'Template:copy_edit'), 'Copy edit');
});

test('cleans a tag set read from JSON', () => {
  const s = normalizeTagSet({ tags: [{ name: 'Template:Orphan' }, { name: 'Orphan', key: 'orphan' }, { name: '' }, 'x'], multiple: 'Multiple issues', above: ['Short description'] });
  assert.deepEqual(s.tags.map((t) => [t.key, t.name, t.dated]), [['orphan', 'Orphan', true], ['orphan_', 'Orphan', true]]);
  assert.equal(s.dateParam, 'date');
  assert.deepEqual(s.above, ['Short description']);
});

test('adds one tag after templates kept above, with date', () => {
  const text = '{{সংক্ষিপ্ত বিবরণ|x}}\nলেখা।';
  const r = applyTags(bn, text, set, aliases, { ...opts, add: ['unref'], date: 'ডিসেম্বর ২০২৬' });
  assert.equal(r.text, '{{সংক্ষিপ্ত বিবরণ|x}}\n{{তথ্যসূত্রহীন|তারিখ=ডিসেম্বর ২০২৬}}\nলেখা।');
  assert.deepEqual(r.added, ['তথ্যসূত্রহীন']);
});

test('groups two new tags into the multiple issues template', () => {
  const r = applyTags(bn, 'লেখা।', set, aliases, { ...opts, add: ['unref', 'cleanup'] });
  assert.equal(r.text, '{{একাধিক সমস্যা|\n{{তথ্যসূত্রহীন}}\n{{পরিষ্করণ|reason=}}\n}}\nলেখা।');
  assert.equal(r.grouped, true);
});

test('pulls an existing loose tag into a new group and skips present tags', () => {
  const text = '{{Orphan|date=May 2020}}\nলেখা।';
  const r = applyTags(bn, text, set, aliases, { ...opts, add: ['unref', 'orphan'] });
  assert.equal(r.text, '{{একাধিক সমস্যা|\n{{Orphan|date=May 2020}}\n{{তথ্যসূত্রহীন}}\n}}\nলেখা।');
  assert.deepEqual(r.skipped, ['orphan']);
});

test('does not group when asked not to', () => {
  const r = applyTags(bn, 'লেখা।', set, aliases, { ...opts, add: ['unref', 'orphan'], group: false });
  assert.equal(r.text, '{{তথ্যসূত্রহীন}}\n{{এতিম}}\nলেখা।');
});

test('adds into an existing multiple issues template', () => {
  const text = '{{Multiple issues|\n{{Orphan}}\n{{Unreferenced}}\n}}\nলেখা।';
  const r = applyTags(bn, text, set, aliases, { ...opts, add: ['cleanup'], group: false });
  assert.equal(r.text, '{{Multiple issues|\n{{Orphan}}\n{{Unreferenced}}\n{{পরিষ্করণ|reason=}}\n}}\nলেখা।');
});

test('removing down to one tag unwraps the group', () => {
  const text = '{{Multiple issues|\n{{Orphan}}\n{{Unreferenced}}\n}}\nলেখা।';
  const r = applyTags(bn, text, set, aliases, { ...opts, remove: ['orphan'] });
  assert.equal(r.text, '{{Unreferenced}}\nলেখা।');
  assert.deepEqual(r.removed, ['Orphan']);
});

test('removes a loose tag with its line and leaves other templates', () => {
  const text = '{{Infobox}}\nলেখা {{এতিম}}\n{{তথ্যসূত্রহীন|তারিখ=x}}\nশেষ';
  const r = applyTags(bn, text, set, aliases, { ...opts, remove: ['unref'] });
  assert.equal(r.text, '{{Infobox}}\nলেখা {{এতিম}}\nশেষ');
});

test('reads present tags, also inside the group, ignoring comments', () => {
  const text = '<!-- {{এতিম}} -->{{একাধিক সমস্যা|{{Unreferenced}}{{Other}}}}{{Orphan}}';
  assert.deepEqual(readTags(bn, text, set, aliases), [
    { key: 'unref', name: 'Unreferenced', inMultiple: true },
    { key: null, name: 'Other', inMultiple: true },
    { key: 'orphan', name: 'Orphan', inMultiple: false },
  ]);
});

test('no change when nothing to do', () => {
  const r = applyTags(bn, '{{এতিম}}\nx', set, aliases, { ...opts, add: ['orphan'] });
  assert.equal(r.text, '{{এতিম}}\nx');
  assert.deepEqual(r.skipped, ['orphan']);
});

test('finds local tag templates through Wikidata', async () => {
  const f = stubFetch({
    [en.api]: wikiHandler(en, { 'Template:Orphan': { qid: 'Q1' }, 'Template:Multiple issues': { qid: 'Q2' }, 'Template:Unreferenced': { qid: 'Q3' } }),
    'https://www.wikidata.org/w/api.php': wikidataHandler({ Q1: { bnwiki: 'টেমপ্লেট:এতিম' }, Q2: { bnwiki: 'টেমপ্লেট:একাধিক সমস্যা' }, Q3: {} }),
  });
  try {
    const r = await findTagTemplates(en, bn);
    assert.equal(r.multiple, 'একাধিক সমস্যা');
    assert.deepEqual(r.set.tags.map((t) => [t.key, t.name]), [['orphan', 'এতিম']]);
    assert.equal(r.tags.find((t) => t.key === 'unreferenced')?.name, null);
  } finally {
    f.restore();
  }
});

test('collects redirects of tag templates', async () => {
  const f = stubFetch({
    [bn.api]: (p) => {
      assert.equal(p.get('prop'), 'redirects');
      return { query: { redirects: [{ from: 'টেমপ্লেট:Orphan', to: 'টেমপ্লেট:এতিম' }], pages: [{ title: 'টেমপ্লেট:এতিম', redirects: [{ title: 'টেমপ্লেট:Orphan' }, { title: 'টেমপ্লেট:Lonely' }] }] } };
    },
  });
  try {
    const m = await templateAliases(bn, ['Orphan']);
    assert.equal(m.get('এতিম'), 'Orphan');
    assert.equal(m.get('Lonely'), 'Orphan');
  } finally {
    f.restore();
  }
});
