import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { addTagText, deletionRequestPlan, drTitleAllowed, duplicateFiles, hasDescription, hasSource, nowCommonsReport, parseReasonDropdown, queryBatch, templateArg, verifyCommonsCopy } from './mediaadmin';
import { bn, stubFetch } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

const BN = 'https://bn.wikipedia.org/w/api.php';
const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const WD = 'https://www.wikidata.org/w/api.php';

test('parseReasonDropdown groups reasons under headers', () => {
  assert.deepEqual(parseReasonDropdown('* Common\n** Copyright\n** Duplicate\n* Other\n** Spam\nnoise'), [
    { group: 'Common', reasons: ['Copyright', 'Duplicate'] },
    { group: 'Other', reasons: ['Spam'] },
  ]);
});

test('templateArg reads the first positional or named file argument', () => {
  assert.equal(templateArg('x {{Now Commons|File:A b.jpg}}', ['Now Commons']), 'File:A b.jpg');
  assert.equal(templateArg('{{nowCommons|date=x|filename=B.png}}', ['NowCommons']), 'B.png');
  assert.equal(templateArg('{{NowCommons}}', ['NowCommons']), null);
  assert.equal(templateArg('{{Other|x}}', ['NowCommons']), undefined);
});

test('hasSource and hasDescription', () => {
  assert.equal(hasSource('{{Information|description=x|source=}}'), false);
  assert.equal(hasSource('{{Information|description=x|source={{own}}}}'), true);
  assert.equal(hasSource('Taken from https://example.org'), true);
  assert.equal(hasSource('{{PD-self}}'), false);
  assert.equal(hasDescription('{{Information|description=|source=x}}\n[[Category:X]]'), false);
  assert.equal(hasDescription('{{Information|description={{en|1=A red house}}|source=x}}'), true);
  assert.equal(hasDescription('== Summary ==\nA photo of the old bridge at night.\n{{PD-self}}'), true);
  assert.equal(hasDescription('{{PD-self}}\n[[বিষয়শ্রেণী:ছবি]]'), false);
});

test('addTagText prepends a tag once', () => {
  assert.deepEqual(addTagText('Text', 'No license', 'date=May 2026'), { text: '{{No license|date=May 2026}}\nText', changed: true, tag: '{{No license|date=May 2026}}' });
  assert.equal(addTagText('{{no_license}}\nText', 'No license').changed, false);
});

test('queryBatch merges continued prop data', async () => {
  let n = 0;
  stub = stubFetch({
    [BN]: (p) => {
      n++;
      if (!p.get('tlcontinue')) return { continue: { tlcontinue: '1|10|X', continue: '||' }, query: { pages: [{ pageid: 1, title: 'A', templates: [{ title: 'T1' }] }] } };
      return { batchcomplete: true, query: { pages: [{ pageid: 1, title: 'A', templates: [{ title: 'T2' }] }] } };
    },
  });
  const r = await queryBatch(BN, { action: 'query', titles: 'A', prop: 'templates' });
  assert.equal(n, 2);
  assert.deepEqual(r.pages[0].templates.map((t: any) => t.title), ['T1', 'T2']);
  assert.equal(r.cont, null);
});

test('nowCommonsReport finds the template via Wikidata and compares SHA-1', async () => {
  stub = stubFetch({
    [WD]: (p) => {
      assert.equal(p.get('sitefilter'), 'bnwiki');
      return { entities: { Q1: { sitelinks: { bnwiki: { title: 'টেমপ্লেট:এখন কমন্সে' } } } } };
    },
    [BN]: (p) => {
      if (p.get('prop') === 'redirects') return { query: { pages: [{ title: 'টেমপ্লেট:এখন কমন্সে', redirects: [{ title: 'টেমপ্লেট:NowCommons' }] }] } };
      if (p.get('list') === 'embeddedin') return { query: { embeddedin: [{ title: 'ফাইল:A.jpg' }, { title: 'ফাইল:B.jpg' }] } };
      return {
        batchcomplete: true,
        query: {
          pages: [
            { pageid: 1, title: 'ফাইল:A.jpg', imagerepository: 'local', imageinfo: [{ sha1: 'aaa', user: 'U' }], revisions: [{ slots: { main: { content: '{{NowCommons|File:A2.jpg}}' } } }], fileusage: [{ title: 'X' }] },
            { pageid: 2, title: 'ফাইল:B.jpg', imagerepository: 'local', imageinfo: [{ sha1: 'bbb' }], revisions: [{ slots: { main: { content: '{{এখন কমন্সে}}' } } }] },
          ],
        },
      };
    },
    [COMMONS]: () => ({ query: { pages: [{ title: 'File:A2.jpg', imageinfo: [{ sha1: 'aaa' }] }, { title: 'File:B.jpg', imageinfo: [{ sha1: 'zzz' }] }] } }),
  });
  const r = await nowCommonsReport(bn);
  assert.equal(r.template, 'টেমপ্লেট:এখন কমন্সে');
  assert.equal(r.items.length, 2);
  assert.deepEqual([r.items[0].commonsName, r.items[0].same, r.items[0].sameName, r.items[0].usage], ['A2.jpg', true, false, 1]);
  assert.deepEqual([r.items[1].commonsName, r.items[1].same, r.items[1].sameName], ['B.jpg', false, true]);
});

test('verifyCommonsCopy refuses when hashes differ', async () => {
  stub = stubFetch({
    [BN]: () => ({ batchcomplete: true, query: { pages: [{ pageid: 1, title: 'ফাইল:A.jpg', imagerepository: 'local', imageinfo: [{ sha1: 'aaa' }] }] } }),
    [COMMONS]: () => ({ query: { pages: [{ title: 'File:A.jpg', imageinfo: [{ sha1: 'bbb' }] }] } }),
  });
  const v = await verifyCommonsCopy(bn, 'A.jpg', 'File:A.jpg');
  assert.deepEqual(v, { same: false, localSha1: 'aaa', commonsSha1: 'bbb', usage: 0, sameName: true });
});

test('duplicateFiles groups by SHA-1 across pages', async () => {
  stub = stubFetch({
    [BN]: (p) => p.get('aicontinue')
      ? { query: { allimages: [{ name: 'C.jpg', sha1: 'x', size: 5 }, { name: 'D.jpg', sha1: 'y', size: 1 }] } }
      : { continue: { aicontinue: 'C', continue: '-||' }, query: { allimages: [{ name: 'A.jpg', sha1: 'x', size: 5 }, { name: 'B_b.jpg', sha1: 'z', size: 1 }] } },
  });
  const r = await duplicateFiles(bn);
  assert.equal(r.scanned, 4);
  assert.deepEqual(r.groups, [{ sha1: 'x', size: 5, files: [{ name: 'A.jpg', timestamp: null }, { name: 'C.jpg', timestamp: null }] }]);
});

test('deletionRequestPlan builds four reviewed steps', async () => {
  stub = stubFetch({
    [COMMONS]: (p) => {
      if (p.get('prop') === 'imageinfo|revisions') return { query: { pages: [{ title: 'File:A.jpg', imageinfo: [{ user: 'New' }, { user: 'Orig' }], revisions: [{ revid: 7, slots: { main: { content: '== Summary ==' } } }] }] } };
      const titles = p.get('titles')!.split('|');
      return { query: { pages: titles.map((t) => (t === 'Commons:Deletion requests/File:A.jpg' || t === 'User talk:Orig' ? { title: t, revisions: [{ revid: 3, slots: { main: { content: 'old' } } }] } : { title: t, missing: true })) } };
    },
  });
  const r = await deletionRequestPlan('a.jpg', 'Out of | scope', new Date(Date.UTC(2026, 11, 21)));
  assert.equal(r.subpage, 'Commons:Deletion requests/File:A.jpg 2');
  assert.equal(r.uploader, 'Orig');
  assert.deepEqual(r.steps.map((s) => s.kind), ['subpage', 'tag', 'log', 'notify']);
  assert.equal(r.steps[1].after, '{{delete|reason=Out of {{!}} scope|subpage=File:A.jpg 2|day=21|month=12|year=2026}}\n== Summary ==');
  assert.equal(r.steps[2].title, 'Commons:Deletion requests/2026/12/21');
  assert.equal(r.steps[2].after, '{{Commons:Deletion requests/File:A.jpg 2}}\n');
  assert.equal(r.steps[3].after, 'old\n\n{{subst:idw|1=File:A.jpg|2=File:A.jpg 2}} ~~~~\n');
  assert.equal(drTitleAllowed('subpage', r.subpage, 'A.jpg'), true);
  assert.equal(drTitleAllowed('tag', 'File:B.jpg', 'A.jpg'), false);
  assert.equal(drTitleAllowed('log', 'Commons:Deletion requests/2026/12/21', 'A.jpg'), true);
  assert.equal(drTitleAllowed('notify', 'User talk:X/sub', 'A.jpg'), false);
});
