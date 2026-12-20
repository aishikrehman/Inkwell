import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { baseName, fileUsage, planReplace, replaceFile } from './fileusage';
import { bn, en, makeSite, stubFetch } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

const commons = makeSite({ dbname: 'commonswiki', lang: 'en', host: 'commons.wikimedia.org', ns: [[6, 'File', 'File', ['Image']], [14, 'Category', 'Category']] });

test('baseName strips any file namespace alias and fixes the first letter', () => {
  assert.equal(baseName(bn, 'চিত্র:foo_bar.jpg'), 'Foo bar.jpg');
  assert.equal(baseName(en, 'Image:X y.png'), 'X y.png');
  assert.equal(baseName(en, 'plain.svg'), 'Plain.svg');
});

test('replaceFile handles links, aliases, underscores, first-letter case, galleries and template values', () => {
  const text = [
    '[[File:Old map.png|thumb|Old map]]',
    '[[image:old_map.png]]',
    '[[চিত্র : Old map.png|left]]',
    '{{Infobox|image = Old map.png|caption=x}}',
    '{{Gallery row|Old_map.png|Other.png}}',
    '<gallery>',
    'Old map.png|A caption',
    '  old map.png',
    'Old map.png.bak',
    '</gallery>',
    '[[File:Old map.pngx]] [[File:Old Map.png]] SomeFile:Old map.png',
  ].join('\n');
  const r = replaceFile(bn, text, 'File:Old map.png', 'New map.svg');
  assert.equal(r.text, [
    '[[File:New map.svg|thumb|Old map]]',
    '[[image:New_map.svg]]',
    '[[চিত্র : New map.svg|left]]',
    '{{Infobox|image = New map.svg|caption=x}}',
    '{{Gallery row|New_map.svg|Other.png}}',
    '<gallery>',
    'New map.svg|A caption',
    '  New map.svg',
    'Old map.png.bak',
    '</gallery>',
    '[[File:Old map.pngx]] [[File:Old Map.png]] SomeFile:Old map.png',
  ].join('\n'));
  assert.equal(r.count, 7);
});

test('replaceFile leaves text alone when the names are the same', () => {
  assert.deepEqual(replaceFile(en, '[[File:A.png]]', 'A.png', 'File:A.png'), { text: '[[File:A.png]]', count: 0 });
});

test('fileUsage groups global and local usage by wiki', async () => {
  stub = stubFetch({
    [commons.api]: (p) => {
      if (p.get('prop') === 'imageinfo') return { query: { pages: [{ title: 'File:Old.png', imagerepository: 'local', imageinfo: [{ mime: 'image/png', thumburl: 'https://u/t.png', descriptionurl: 'https://c/F' }] }] } };
      if (p.get('list') === 'imageusage') return { query: { imageusage: [{ title: 'Category:Maps', ns: 14 }] } };
      assert.equal(p.get('prop'), 'globalusage');
      if (!p.get('gucontinue')) return { continue: { gucontinue: 'x', continue: '||' }, query: { pages: [{ title: 'File:Old.png', globalusage: [{ title: 'ঢাকা', wiki: 'bn.wikipedia.org', ns: '0' }, { title: 'Q1', wiki: 'www.wikidata.org', ns: '0' }] }] } };
      return { query: { pages: [{ title: 'File:Old.png', globalusage: [{ title: 'Dhaka_city', wiki: 'en.wikipedia.org', ns: '0' }, { title: 'X', wiki: 'unknown.example.org', ns: '0' }] }] } };
    },
    'https://meta.wikimedia.org/w/api.php': () => ({ sitematrix: {
      count: 4,
      0: { code: 'bn', localname: 'Bangla', site: [{ url: 'https://bn.wikipedia.org', dbname: 'bnwiki', code: 'wiki', sitename: 'Wikipedia' }] },
      1: { code: 'en', localname: 'English', site: [{ url: 'https://en.wikipedia.org', dbname: 'enwiki', code: 'wiki', sitename: 'Wikipedia' }] },
      specials: [{ url: 'https://commons.wikimedia.org', dbname: 'commonswiki', code: 'commons', sitename: 'Commons' }, { url: 'https://www.wikidata.org', dbname: 'wikidatawiki', code: 'wikidata', sitename: 'Wikidata' }],
    } }),
  });
  const r = await fileUsage(commons, 'Old.png', commons);
  assert.equal(r.file.title, 'File:Old.png');
  assert.equal(r.total, 4);
  assert.deepEqual(r.wikis.map((w) => [w.wiki, w.editable, w.pages.map((p) => p.title)]), [
    ['commonswiki', true, ['Category:Maps']],
    ['bnwiki', true, ['ঢাকা']],
    ['enwiki', true, ['Dhaka city']],
    ['wikidatawiki', false, ['Q1']],
  ]);
});

test('fileUsage on a local wiki file only lists local usage', async () => {
  stub = stubFetch({
    [bn.api]: (p) => {
      if (p.get('prop') === 'imageinfo') return { query: { pages: [{ title: 'ফাইল:Logo.png', imagerepository: 'local', imageinfo: [{ mime: 'image/png' }] }] } };
      if (p.get('list') === 'imageusage') return { query: { imageusage: [{ title: 'প্রধান পাতা', ns: 0 }] } };
      throw new Error(`Unexpected ${p}`);
    },
    [commons.api]: () => { throw new Error('Commons should not be asked'); },
  });
  const r = await fileUsage(bn, 'Logo.png', commons);
  assert.deepEqual(r.wikis.map((w) => [w.wiki, w.pages.length]), [['bnwiki', 1]]);
});

test('planReplace reads each page and reports missing ones', async () => {
  stub = stubFetch({
    [en.api]: (p) => {
      const t = p.get('titles');
      if (t === 'Gone') return { query: { pages: [{ title: 'Gone', missing: true }] } };
      return { query: { pages: [{ title: t, ns: 0, revisions: [{ revid: 5, timestamp: 'x', slots: { main: { content: '[[File:A b.png|x]]' } } }] }] } };
    },
  });
  const r = await planReplace(en, ['Page', 'Gone'], 'A_b.png', 'C.png');
  assert.deepEqual(r, [
    { title: 'Page', revid: 5, text: '[[File:C.png|x]]', count: 1 },
    { title: 'Gone', revid: null, text: '', count: 0, error: 'missing' },
  ]);
});
