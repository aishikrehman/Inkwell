import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { applyFileActions, fileInfo, fileTitle, findTemplates, planFiles, subcategories, templateKey } from './filebatch';
import { bn, makeSite, stubFetch } from './test/fake';

const commons = makeSite({ dbname: 'commonswiki', lang: 'en', host: 'commons.wikimedia.org', ns: [[6, 'File', 'File', ['Image']], [10, 'Template', 'Template'], [14, 'Category', 'Category']] });

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

const DESC = '=={{int:filedesc}}==\n{{Information\n|description={{en|1=A {{w|cat}}}}\n|source={{own}}\n}}\n\n=={{int:license-header}}==\n{{self|cc-by-sa-4.0}}\n\n[[Category:Cats]]\n[[Category:Animals]]\n';

test('file titles get the File namespace', () => {
  assert.equal(fileTitle(commons, 'Foo.jpg'), 'File:Foo.jpg');
  assert.equal(fileTitle(commons, 'image:Foo_bar.jpg'), 'File:Foo bar.jpg');
  assert.equal(fileTitle(bn, 'চিত্র:ক.png'), 'ফাইল:ক.png');
});

test('templates are found with nesting and parameters', () => {
  const hits = findTemplates('{{A|{{B}}|{{{1|}}}}} text {{c|x}} <!-- {{D}} -->');
  assert.deepEqual(hits.map((h) => h.name), ['A', 'c']);
  assert.equal(templateKey(commons, 'template:self'), 'Self');
  assert.equal(templateKey(bn, 'টেমপ্লেট:তথ্য'), 'তথ্য');
});

test('category add and remove reuse the category rules', () => {
  const r = applyFileActions(commons, DESC, [{ type: 'addcat', names: ['Pets', 'Cats'] }, { type: 'removecat', names: ['Animals'] }]);
  assert.match(r.text, /\[\[Category:Cats\]\]\n\[\[Category:Pets\]\]/);
  assert.doesNotMatch(r.text, /Animals/);
  assert.deepEqual(r.notes, ['+Category:Pets', '−Category:Animals']);
});

test('plain and regex replace', () => {
  const plain = applyFileActions(commons, DESC, [{ type: 'replace', find: '{{own}}', replace: '{{own work}}', regex: false, flags: '' }]);
  assert.match(plain.text, /\|source=\{\{own work\}\}/);
  const rx = applyFileActions(commons, DESC, [{ type: 'replace', find: '\\{\\{self\\|([^}]+)\\}\\}', replace: '{{self|$1|GFDL}}', regex: true, flags: 'i' }]);
  assert.match(rx.text, /\{\{self\|cc-by-sa-4\.0\|GFDL\}\}/);
  const none = applyFileActions(commons, DESC, [{ type: 'replace', find: 'nothing here', replace: 'x', regex: false, flags: '' }]);
  assert.equal(none.text, DESC);
  assert.deepEqual(none.notes, []);
});

test('template replace swaps a listed template and add skips existing ones', () => {
  const rep = applyFileActions(commons, DESC, [{ type: 'template', text: '{{Cc-zero}}', mode: 'replace', replaces: ['Self'], position: 'bottom' }]);
  assert.match(rep.text, /=={{int:license-header}}==\n\{\{Cc-zero\}\}\n/);
  assert.doesNotMatch(rep.text, /self\|/);
  const add = applyFileActions(commons, DESC, [{ type: 'template', text: '{{Check categories}}', mode: 'add', replaces: [], position: 'top' }]);
  assert.ok(add.text.startsWith('{{Check categories}}\n=='));
  const again = applyFileActions(commons, add.text, [{ type: 'template', text: '{{check categories|year=2026}}', mode: 'add', replaces: [], position: 'top' }]);
  assert.equal(again.text, add.text);
  const bottom = applyFileActions(commons, DESC, [{ type: 'template', text: '{{Personality rights}}', mode: 'replace', replaces: [], position: 'bottom' }]);
  assert.match(bottom.text, /\{\{self\|cc-by-sa-4\.0\}\}\n\{\{Personality rights\}\}\n\n\[\[Category:Cats\]\]/);
});

test('append skips text that is already there', () => {
  const r = applyFileActions(commons, 'abc', [{ type: 'append', text: '{{Uncategorized}}', position: 'bottom' }]);
  assert.equal(r.text, 'abc\n{{Uncategorized}}');
  assert.equal(applyFileActions(commons, r.text, [{ type: 'append', text: '{{Uncategorized}}', position: 'bottom' }]).text, r.text);
});

test('de-grandparent removes the parent only when a subcategory is present', () => {
  const ctx = { subcats: new Map([['Animals', new Set(['Cats', 'Dogs'])]]) };
  const r = applyFileActions(commons, DESC, [{ type: 'degrandparent', category: 'Category:Animals' }], ctx);
  assert.doesNotMatch(r.text, /Animals/);
  assert.deepEqual(r.notes, ['−Category:Animals (Category:Cats)']);
  const keep = applyFileActions(commons, '[[Category:Animals]]\n[[Category:Birds]]', [{ type: 'degrandparent', category: 'Animals' }], ctx);
  assert.equal(keep.text, '[[Category:Animals]]\n[[Category:Birds]]');
});

test('fileInfo keeps the given order and reads thumbnails', async () => {
  stub = stubFetch({
    [commons.api]: (p) => {
      assert.equal(p.get('iiurlwidth'), '200');
      return { query: { normalized: [{ from: 'File:b.jpg', to: 'File:B.jpg' }], pages: [
        { title: 'File:B.jpg', imagerepository: 'local', imageinfo: [{ thumburl: 'https://t/b', url: 'https://u/b', width: 10, height: 20, size: 5, mime: 'image/jpeg', user: 'U', timestamp: 'T' }] },
        { title: 'File:A.jpg', missing: true },
      ] } };
    },
  });
  const r = await fileInfo(commons, ['File:b.jpg', 'File:A.jpg']);
  assert.deepEqual(r.map((f) => [f.title, f.thumb, f.missing]), [['File:B.jpg', 'https://t/b', false], ['File:A.jpg', null, true]]);
});

test('subcategories walk levels and planFiles builds changes', async () => {
  const tree: Record<string, string[]> = { 'Category:Animals': ['Category:Cats', 'Category:Dogs'], 'Category:Cats': ['Category:Kittens'] };
  stub = stubFetch({
    [commons.api]: (p) => {
      if (p.get('list') === 'categorymembers') return { query: { categorymembers: (tree[p.get('cmtitle')!] || []).map((title) => ({ ns: 14, title })) } };
      if (p.get('prop') === 'revisions') {
        return { query: { pages: p.get('titles')!.split('|').map((title) => title === 'File:Gone.jpg' ? { title, missing: true } : { title, revisions: [{ revid: 7, slots: { main: { content: '[[Category:Animals]]\n[[Category:Kittens]]' } } }] }) } };
      }
      throw new Error(`Unexpected ${p}`);
    },
  });
  assert.deepEqual([...(await subcategories(commons, 'Animals', 2))].sort(), ['Cats', 'Dogs', 'Kittens']);
  const plans = await planFiles(commons, ['File:X.jpg', 'File:Gone.jpg'], [{ type: 'degrandparent', category: 'Animals' }]);
  assert.equal(plans[0].changed, true);
  assert.equal(plans[0].text, '[[Category:Kittens]]');
  assert.equal(plans[1].error, 'missing');
});
