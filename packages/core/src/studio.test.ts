import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { checkRules, codeParams, errorLine, migrateParams, parseCall, setTemplateDataBlock, studioConsole, studioPreview, substituteParams, templateDataBlock } from './studio';
import { bn, en, stubFetch } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

test('call parsing, substitution and params', () => {
  assert.deepEqual(parseCall('{{Box|a|b=[[x|y]]|c={{d|e=f}}}}'), { name: 'Box', args: { '1': 'a', b: '[[x|y]]', c: '{{d|e=f}}' } });
  assert.equal(parseCall('Box'), null);
  assert.equal(substituteParams('<noinclude>doc</noinclude><b>{{{1}}}</b>{{{x|def}}}{{{y}}}', { '1': 'A' }), '<b>A</b>def&#123;&#123;&#123;y&#125;&#125;&#125;');
  assert.deepEqual(codeParams('{{{a|}}} {{{b}}} <noinclude>{{{c}}}</noinclude> args.name args["other"]'), ['a', 'b', 'name', 'other']);
  assert.equal(errorLine('Module:X:১২: attempt to call nil'), 12);
  assert.equal(templateDataBlock('x<templatedata>{"a":1}</templatedata>'), '{"a":1}');
  assert.equal(setTemplateDataBlock('Doc', '{}'), 'Doc\n\n<templatedata>\n{}\n</templatedata>\n');
  assert.equal(setTemplateDataBlock('A<templatedata>old</templatedata>B', '{"x":1}'), 'A<templatedata>\n{"x":1}\n</templatedata>B');
});

test('migrates parameters in matching calls only', () => {
  const text = '{{Infobox person\n| birth_date = 1900\n| name = A\n| image = \n}}\n{{Other|birth_date=1}}\n{{infobox person|name=B|{{Infobox person|birth_date=2}}}}<!-- {{Infobox person|birth_date=3}} -->';
  const r = migrateParams(en, text, ['Template:Infobox person'], [
    { type: 'rename', from: 'birth_date', to: 'born' },
    { type: 'remove', name: 'image', onlyEmpty: true },
    { type: 'default', name: 'nationality', value: '?' },
  ]);
  assert.equal(r.calls, 3);
  assert.match(r.text, /^\{\{Infobox person\n\| born = 1900\n\| name = A\n\| nationality = \?\n\}\}/);
  assert.match(r.text, /\{\{Other\|birth_date=1\}\}/);
  assert.match(r.text, /\{\{Infobox person\|born=2\|nationality = \?\}\}/);
  assert.match(r.text, /<!-- \{\{Infobox person\|birth_date=3\}\} -->/);
});

test('merge and rename conflicts', () => {
  const r = migrateParams(bn, '{{টেমপ্লেট:Box|first=A|last=B|x=1|y=2}}', ['Box'], [
    { type: 'merge', from: ['first', 'last'], to: 'name', sep: ' ' },
    { type: 'rename', from: 'x', to: 'y' },
  ]);
  assert.equal(r.text, '{{টেমপ্লেট:Box|name=A B|x=1|y=2}}');
  assert.deepEqual(r.conflicts, ['x → y']);
  assert.equal(checkRules([]), 'Add at least one rule.');
  assert.match(checkRules([{ type: 'rename', from: 'a', to: 'a' }])!, /two different/);
});

test('preview uses TemplateSandbox or substitution, console reports lines', async () => {
  stub = stubFetch({ [en.api]: (p) => {
    if (p.get('action') === 'scribunto-console') return { type: 'error', message: 'Module:X:3: boom', session: 7 };
    return { parse: { text: `<a href="/wiki/A">${p.get('text')}</a>`, templates: [{ title: 'Template:Box' }] } };
  } });
  const sand = await studioPreview(en, { title: 'Template:Box', code: '{{{1}}}', call: '{{Box|hi}}', sandbox: true });
  assert.equal(sand.mode, 'sandbox');
  assert.match(sand.html, /href="https:\/\/en.wikipedia.org\/wiki\/A"/);
  const sub = await studioPreview(en, { title: 'Template:Box', code: '<i>{{{1}}}</i>', call: '{{Box|hi}}', sandbox: false });
  assert.match(sub.html, /<i>hi<\/i>/);
  await assert.rejects(studioPreview(en, { title: 'Module:X', code: 'return {}', call: '{{#invoke:X|f}}', sandbox: false }), /console/);
  const c = await studioConsole(en, { title: 'Module:X', code: 'x', question: '=p' });
  assert.deepEqual([c.type, c.line, c.session], ['error', 3, 7]);
});
