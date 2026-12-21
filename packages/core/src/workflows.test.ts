import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillTitle, planWorkflow, replaceStep, validateWorkflow } from './workflows';
import { SUMMARY_TAIL } from '@wi/shared';
import { bn, en } from './test/fake';

test('validates workflows', () => {
  const wf = validateWorkflow({ name: ' Tidy ', source: { kind: 'category', value: 'X', depth: 9, limit: 99999 }, steps: [{ type: 'replace', find: 'a', replace: 'b' }, { type: 'move', to: '{name} (book)' }] });
  assert.equal(wf.name, 'Tidy');
  assert.deepEqual([wf.source.depth, wf.source.limit], [5, 5000]);
  assert.throws(() => validateWorkflow({ name: 'x', steps: [] }), /at least one step/);
  assert.throws(() => validateWorkflow({ name: 'x', steps: [{ type: 'tool', tool: 'nope' }] }), /Unknown tool/);
  assert.throws(() => validateWorkflow({ name: 'x', steps: [{ type: 'replace', find: '(', regex: true }] }), /not valid/);
  assert.throws(() => validateWorkflow({ name: 'x', steps: [{ type: 'move', to: 'Fixed' }] }), /pattern/);
  assert.throws(() => validateWorkflow({ name: 'x', steps: [{ type: 'wikidata', op: 'label', lang: '', value: 'v' }] }), /language/);
});

test('fills title patterns and replaces text', () => {
  assert.equal(fillTitle(bn, '{name} [{ns}] {base}', 'বিষয়শ্রেণী:ঢাকা (শহর)'), 'ঢাকা (শহর) [বিষয়শ্রেণী] ঢাকা');
  assert.equal(replaceStep('a $ A', { type: 'replace', find: 'a', replace: '$1', regex: false, caseSensitive: false }), '$1 $ $1');
  assert.equal(replaceStep('ab12', { type: 'replace', find: '(\\d)', replace: '<$1>', regex: true, caseSensitive: true }), 'ab<1><2>');
});

test('plans text steps, a move and Wikidata ops', async () => {
  const wf = validateWorkflow({
    name: 'W', summary: 'note',
    steps: [
      { type: 'replace', find: 'colour', replace: 'color' },
      { type: 'append', text: '{{Stub}}' },
      { type: 'move', to: '{name} (film)', reason: 'disambiguate' },
      { type: 'wikidata', op: 'description', lang: 'en', value: 'film called {name}' },
    ],
  });
  const p = await planWorkflow({ target: en }, 'Red', 'A colour.\n\n', wf);
  assert.equal(p.text, 'A color.\n{{Stub}}');
  assert.equal(p.changed, true);
  assert.deepEqual(p.move, { from: 'Red', to: 'Red (film)', reason: 'disambiguate', noredirect: false, movetalk: true });
  assert.deepEqual(p.wikidata, [{ op: 'description', lang: 'en', value: 'film called Red' }]);
  assert.equal(p.summary, `note${SUMMARY_TAIL}`);
  assert.deepEqual(p.steps.map((s) => s.changed), [true, true, true, true]);
});
