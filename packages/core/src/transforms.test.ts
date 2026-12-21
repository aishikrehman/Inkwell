import { SUMMARY_TAIL } from '@wi/shared';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { runTransform, transformText, TRANSFORM_IDS, TransformInputError, type TransformResult } from './transforms';
import { bn, en, stubFetch, wikiHandler } from './test/fake';

const SUFFIX = SUMMARY_TAIL;

test('the browser entry never reaches auth, node built-ins or process', () => {
  const dir = __dirname;
  const seen = new Set<string>();
  const bad: string[] = [];
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const src = fs.readFileSync(path.join(dir, `${file}.ts`), 'utf8');
    for (const m of src.matchAll(/^(?:import|export)\s[^;]*?from\s+'([^']+)'/gm)) {
      const spec = m[1];
      if (spec.startsWith('./')) walk(spec.slice(2));
      else if (!spec.startsWith('@wi/shared')) bad.push(`${file}: ${spec}`);
    }
    if (/\bprocess\.env\b/.test(src) && !/typeof process !== 'undefined'/.test(src)) bad.push(`${file}: process.env`);
  };
  walk('browser');
  assert.deepEqual(bad, []);
  for (const f of ['auth', 'rulesandbox', 'catwrite', 'wikiedit']) assert.ok(!seen.has(f), `${f} is reachable`);
  assert.ok(seen.has('transforms'));
});

test('fileusage replaces a file and writes the summary in the wiki language', async () => {
  const r = await runTransform('fileusage', { target: bn }, 'a [[চিত্র:Old.jpg|thumb]] b [[File:Old.jpg]]', { from: 'File:Old.jpg', to: 'New.jpg' });
  assert.equal(r.text, 'a [[চিত্র:New.jpg|thumb]] b [[File:New.jpg]]');
  assert.deepEqual(r.changes, [{ kind: 'file', from: 'Old.jpg', to: 'New.jpg', label: '2' }]);
  assert.ok(r.summary.endsWith(SUFFIX));
  assert.match(r.summary, /২|2টি/);
});

test('fileusage with nothing to do leaves the text alone', async () => {
  const r = await runTransform('fileusage', { target: en }, 'no files', { from: 'A.jpg', to: 'B.jpg' });
  assert.equal(r.text, 'no files');
  assert.deepEqual(r.changes, []);
});

test('batchedit runs a rule pack and uses the given rule runner', async () => {
  let used = 0;
  const r = await runTransform('batchedit', { target: en, runRules: (text, rules, opts) => { used++; return { text: text.replace('x', 'y'), changed: true, hits: [{ index: 0, name: rules[0].name || 'r', count: 1 }] }; } }, 'x', { rules: [{ kind: 'plain', find: 'x', replace: 'y', name: 'xy' }] });
  assert.equal(used, 1);
  assert.equal(r.text, 'y');
  assert.equal(r.summary, `Rules: xy${SUFFIX}`);
  const d = await runTransform('batchedit', { target: en }, '[[Category:A]]\n[[Category:A]]', { pack: 'categories' });
  assert.equal(d.text.match(/Category:A/g)?.length, 1);
  await assert.rejects(runTransform('batchedit', { target: en }, 'x', { pack: 'nope' }), (e: TransformInputError) => e.code === 'badrules');
});

test('kitcat adds and removes categories without any lookup', async () => {
  const r = await runTransform('kitcat', { target: en, title: 'X' }, 'Text\n[[Category:Old]]', { ops: [{ op: 'remove', name: 'Old' }, { op: 'add', name: 'New' }] });
  assert.match(r.text, /\[\[Category:New\]\]/);
  assert.doesNotMatch(r.text, /Old/);
  assert.deepEqual(r.changes.map((c) => [c.from, c.to]), [['Old', ''], ['', 'New']]);
  assert.equal(r.summary, `+1 categories; −1 categories${SUFFIX}`);
  await assert.rejects(runTransform('kitcat', { target: en }, 'x', {}), (e: TransformInputError) => e.code === 'noops');
});

test('disambig with choices retargets and unlinks', async () => {
  const text = 'See [[Mercury]] and [[Mars|red]].';
  const r = await runTransform('disambig', { target: en }, text, {
    choices: [
      { start: 4, end: 15, raw: '[[Mercury]]', action: 'retarget', to: 'Mercury (planet)' },
      { start: 20, end: 32, raw: '[[Mars|red]]', action: 'unlink' },
    ],
  });
  assert.equal(r.text, 'See [[Mercury (planet)|Mercury]] and red.');
  assert.equal(r.changes.length, 2);
});

test('redirects bypasses redirects found through the API', async () => {
  const s = stubFetch({ 'https://en.wikipedia.org/w/api.php': wikiHandler(en, { 'Old name': { redirect: 'New name' }, 'New name': {}, Fine: {} }) });
  try {
    const r = await runTransform('redirects', { target: en, title: 'Page' }, 'A [[old name]] and [[Fine]] and [[Old name|shown]].', {});
    assert.equal(r.text, 'A [[New name|old name]] and [[Fine]] and [[New name|shown]].');
    assert.equal(r.changes.length, 2);
    assert.equal(r.summary, `Bypassed 2 redirects${SUFFIX}`);
  } finally {
    s.restore();
  }
});

test('input errors carry codes', async () => {
  await assert.rejects(runTransform('linkfixer', { target: bn }, 'x', {}), (e: TransformInputError) => e.code === 'nosource');
  await assert.rejects(runTransform('fileusage', { target: bn }, 'x', { from: 'A', to: 'B|C' }), TransformInputError);
  await assert.rejects(runTransform('translate', { target: bn }, 'x', {}), (e: TransformInputError) => e.code === 'nosource');
  await assert.rejects(runTransform('fileusage', { target: bn }, 'x'.repeat(2 * 1024 * 1024 + 1), { from: 'A', to: 'B' }), (e: TransformInputError) => e.code === 'toolong');
});

test('transformText is runTransform with one input object', async () => {
  const r: TransformResult = await transformText('fileusage', { target: en, title: '', text: '[[File:A.jpg]]', options: { from: 'A.jpg', to: 'B.jpg' } });
  assert.equal(r.text, '[[File:B.jpg]]');
  assert.ok(TRANSFORM_IDS.includes('linkfixer') && !(TRANSFORM_IDS as string[]).includes('recipes'));
});
