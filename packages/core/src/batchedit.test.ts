import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyRules, mask, protectedRanges, readRulesPage, removeDuplicateCategories, RULE_PACKS, unmask, validateRules, type Rule } from './batchedit';
import { applyRulesLimited } from './rulesandbox';
import { bn, stubFetch } from './test/fake';

const pack = (id: string): Rule[] => RULE_PACKS.find((p) => p.id === id)!.rules;

test('plain rules replace literally, including $ and regex characters', () => {
  const r = applyRules('a.b a.b axb', [{ kind: 'plain', find: 'a.b', replace: '$1' }]);
  assert.equal(r.text, '$1 $1 axb');
  assert.deepEqual(r.hits.map((h) => h.count), [2]);
});

test('regex rules support groups, named groups, flags and \\n', () => {
  const r = applyRules('Foo bar\nfoo baz', [
    { kind: 'regex', find: '^foo (\\w+)', replace: '[$1]', flags: 'im' },
    { kind: 'regex', find: '\\[(?<w>ba\\w)\\]', replace: '<$<w>>\\n' },
  ]);
  assert.equal(r.text, '<bar>\n\n<baz>\n');
  assert.equal(r.hits.length, 2);
});

test('disabled rules and bad regexes are skipped', () => {
  const r = applyRules('abc', [{ kind: 'plain', find: 'a', replace: 'x', enabled: false }, { kind: 'regex', find: '(', replace: '' }]);
  assert.equal(r.text, 'abc');
  assert.equal(r.changed, false);
  assert.ok(r.hits[0].error);
});

test('main-text rules leave comments, nowiki, math, templates, tags, link targets and URLs alone', () => {
  const text = 'x “a” <!-- “b” --> <nowiki>“c”</nowiki> <math>“d”</math> {{T|“e”|{{U|“f”}}}} <ref name="“g”">“h”</ref> [[“i”|“j”]] [[“k”]] https://e.org/“l” “m”';
  const r = applyRules(text, [{ kind: 'regex', find: '[“”]', replace: '"', mainOnly: true }]);
  assert.equal(r.text, 'x "a" <!-- “b” --> <nowiki>“c”</nowiki> <math>“d”</math> {{T|“e”|{{U|“f”}}}} <ref name="“g”">"h"</ref> [[“i”|"j"]] [[“k”]] https://e.org/“l” "m"');
});

test('without main-text protection the rule changes everything', () => {
  const r = applyRules('{{T|“e”}}', [{ kind: 'regex', find: '[“”]', replace: '"' }]);
  assert.equal(r.text, '{{T|"e"}}');
});

test('a main-text rule that would eat a protected part is blocked', () => {
  const text = 'a {{T}} b';
  const r = applyRules(text, [{ kind: 'regex', find: 'a.*b', replace: 'z', flags: 's', mainOnly: true }]);
  assert.equal(r.text, text);
  assert.equal(r.hits[0].blocked, true);
});

test('mask and unmask round-trip and detect lost parts', () => {
  const text = 'p {{a}} q <!--c--> r';
  const m = mask(text, protectedRanges(text, ['templates', 'comments']));
  assert.equal(m.parts.length, 2);
  assert.equal(unmask(m.text, m.parts), text);
  assert.equal(unmask(m.text.replace(/\uE000[^\uE001]*\uE001/, ''), m.parts), null);
});

test('typography and dashes packs', () => {
  const r = applyRules('He said “hi”  there , ok. Pages 10-12 and 1990 - 1995; COVID-19, 2020-01-01. a -- b', [...pack('typography'), ...pack('dashes')]);
  assert.equal(r.text, 'He said "hi" there, ok. Pages 10–12 and 1990–1995; COVID-19, 2020-01-01. a—b');
});

test('dash rule does not touch file names, URLs or templates', () => {
  const text = '[[File:A 1-2.jpg]] {{Cite|pages=3-4}} http://x.org/1-2';
  assert.equal(applyRules(text, pack('dashes')).text, text);
});

test('whitespace pack', () => {
  const r = applyRules('a  \n\n\n\nb\t\n\n', pack('whitespace'));
  assert.equal(r.text, 'a\n\nb');
});

test('duplicate categories are removed, keeping the first, in any namespace alias', () => {
  const text = 'Body\n[[বিষয়শ্রেণী:ক]]\n[[Category:খ]]\n[[category:ক|key]]\n<!-- [[Category:খ]] -->\n[[বিষয়শ্রেণী:খ]]';
  const r = removeDuplicateCategories(text, bn);
  assert.equal(r.count, 2);
  assert.equal(r.text, 'Body\n[[বিষয়শ্রেণী:ক]]\n[[Category:খ]]\n<!-- [[Category:খ]] -->');
  assert.equal(applyRules(text, pack('categories'), { site: bn }).text, r.text);
  assert.ok(applyRules(text, pack('categories')).hits[0].error);
});

test('slow regexes are stopped', () => {
  assert.throws(() => applyRulesLimited('a'.repeat(40) + 'b', [{ kind: 'regex', find: '(a+)+$', replace: '' }], {}, 200), /too long/);
});

test('validateRules accepts packs and rejects bad input', () => {
  const rules = validateRules({ name: 'x', rules: [{ kind: 'regex', find: 'a', replace: 'b', flags: 'gix' }, { kind: 'dupcats' }] });
  assert.equal(rules[0].flags, 'gi');
  assert.equal(rules[1].kind, 'dupcats');
  assert.throws(() => validateRules([{ kind: 'regex', find: '(' }]), /not a valid/);
  assert.throws(() => validateRules([{ kind: 'plain', find: '' }]), /nothing to find/);
  assert.throws(() => validateRules('x'), /list of rules/);
});

test('reads rules from an on-wiki JSON page', async () => {
  const content = JSON.stringify({ name: 'My pack', rules: [{ kind: 'plain', find: 'a', replace: 'b' }] });
  const f = stubFetch({
    [bn.api]: () => ({ query: { pages: [{ pageid: 1, ns: 4, title: 'Rules', revisions: [{ revid: 5, timestamp: 't', slots: { main: { content } } }] }] } }),
  });
  try {
    const r = await readRulesPage(bn, 'Rules');
    assert.equal(r.name, 'My pack');
    assert.equal(r.rules.length, 1);
  } finally {
    f.restore();
  }
});
