import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { browseCategory, categoryChanges, changeMatcher, readChange, tidyCategories } from './catsync';
import { watchPages } from './catwrite';
import { bn, en, makeSite, stubFetch } from './test/fake';

const enTalk = makeSite({ dbname: 'enwiki', lang: 'en', host: 'en.wikipedia.org', ns: [[1, 'Talk', 'Talk'], [14, 'Category', 'Category'], [15, 'Category talk', 'Category talk']] });

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

test('change messages become matchers for added and removed pages', () => {
  const added = changeMatcher('[[:$1]] added to category')!;
  const bundled = changeMatcher('[[:$1]] and {{PLURAL:$2|one page|$2 pages}} added to category')!;
  const removed = changeMatcher('[[:$1]] removed from category')!;
  const ms = [{ re: bundled, added: true, bundled: true }, { re: added, added: true, bundled: false }, { re: removed, added: false, bundled: false }];
  assert.deepEqual(readChange(ms, '[[:Paris]] added to category'), { page: 'Paris', added: true, bundled: false });
  assert.deepEqual(readChange(ms, '[[:Lyon]] removed from category'), { page: 'Lyon', added: false, bundled: false });
  assert.deepEqual(readChange(ms, '[[:Nice]] and 3 pages added to category'), { page: 'Nice', added: true, bundled: true });
  assert.deepEqual(readChange(ms, 'something about [[:X|y]]'), { page: 'X', added: null, bundled: false });
});

test('browseCategory lists members with details and talk pages', async () => {
  stub = stubFetch({ [en.api]: (p) => {
    if (p.get('list') === 'categorymembers') {
      assert.equal(p.get('cmtitle'), 'Category:Cities');
      if (!p.get('cmcontinue')) {
        return { continue: { cmcontinue: 'next', continue: '-||' }, query: {
          pages: [{ title: 'Category:Cities', ns: 14, pageid: 9, categoryinfo: { pages: 2, subcats: 1, files: 0 } }],
          categorymembers: [{ pageid: 1, ns: 0, title: 'Paris', sortkeyprefix: '', type: 'page' }, { pageid: 2, ns: 1, title: 'Talk:Lyon', sortkeyprefix: 'L', type: 'page' }],
        } };
      }
      return { query: { categorymembers: [{ pageid: 3, ns: 14, title: 'Category:Towns', sortkeyprefix: ' ', type: 'subcat' }] } };
    }
    assert.equal(p.get('pageids'), '1|2|3');
    return { query: { pages: [
      { pageid: 1, ns: 0, title: 'Paris', talkid: 11, description: 'Capital', revisions: [{ timestamp: '2026-12-01T00:00:00Z', user: 'A' }] },
      { pageid: 2, ns: 1, title: 'Talk:Lyon', touched: '2025-01-01T00:00:00Z' },
      { pageid: 3, ns: 14, title: 'Category:Towns', revisions: [{ timestamp: '2020-01-01T00:00:00Z', user: 'B' }] },
    ] } };
  } });
  const r = await browseCategory(enTalk, 'cities');
  assert.equal(r.exists, true);
  assert.deepEqual(r.counts, { pages: 2, subcats: 1, files: 0 });
  assert.deepEqual(r.members.map((m) => [m.title, m.type, m.sortkey, m.description, m.lastEdit, m.talk, m.talkExists]), [
    ['Paris', 'page', '', 'Capital', '2026-12-01T00:00:00Z', 'Talk:Paris', true],
    ['Talk:Lyon', 'page', 'L', null, '2025-01-01T00:00:00Z', 'Lyon', false],
    ['Category:Towns', 'subcat', ' ', null, '2020-01-01T00:00:00Z', 'Category talk:Towns', false],
  ]);
  assert.equal(r.truncated, false);
});

test('browseCategory stops at the limit', async () => {
  stub = stubFetch({ [en.api]: (p) => {
    if (p.get('list') === 'categorymembers') return { continue: { cmcontinue: 'x' }, query: { pages: [{ title: 'Category:C', ns: 14 }], categorymembers: [1, 2, 3].map((i) => ({ pageid: i, ns: 0, title: `P${i}`, type: 'page' })) } };
    return { query: { pages: [] } };
  } });
  const r = await browseCategory(en, 'C', 2);
  assert.equal(r.members.length, 2);
  assert.equal(r.truncated, true);
});

test('categoryChanges reads the local messages and the categorize feed', async () => {
  stub = stubFetch({ [bn.api]: (p) => {
    if (p.get('meta') === 'allmessages') {
      assert.equal(p.get('amlang'), 'bn');
      return { query: { allmessages: [
        { name: 'recentchanges-page-added-to-category', content: '[[:$1]] বিষয়শ্রেণীতে যোগ করা হয়েছে' },
        { name: 'recentchanges-page-removed-from-category', content: '[[:$1]] বিষয়শ্রেণী থেকে সরানো হয়েছে' },
      ] } };
    }
    assert.equal(p.get('rctype'), 'categorize');
    assert.equal(p.get('rctitle'), 'বিষয়শ্রেণী:শহর');
    return { query: { recentchanges: [
      { title: 'বিষয়শ্রেণী:শহর', user: 'U', timestamp: '2026-12-20T00:00:00Z', revid: 5, comment: '[[:ঢাকা]] বিষয়শ্রেণীতে যোগ করা হয়েছে' },
      { title: 'বিষয়শ্রেণী:শহর', user: 'V', timestamp: '2026-12-19T00:00:00Z', revid: 4, comment: '[[:খুলনা]] বিষয়শ্রেণী থেকে সরানো হয়েছে' },
    ] } };
  } });
  const r = await categoryChanges(bn, 'শহর');
  assert.deepEqual(r.changes.map((c) => [c.page, c.added, c.user]), [['ঢাকা', true, 'U'], ['খুলনা', false, 'V']]);
});

test('tidyCategories removes red categories, sets DEFAULTSORT and sorts', async () => {
  stub = stubFetch({ [en.api]: (p) => {
    if (p.get('meta') === 'siteinfo') return { query: { magicwords: [{ name: 'defaultsort', aliases: ['DEFAULTSORT:', 'DEFAULTSORTKEY:'], 'case-sensitive': true }] } };
    const titles = p.get('titles')!.split('|');
    return { query: { pages: titles.map((t) => (t === 'Category:Red' ? { title: t, ns: 14, missing: true } : { title: t, ns: 14, pageid: 1 })) } };
  } });
  const text = 'Body\n[[Category:Zoo]]\n[[Category:Red]]\n[[Category:Ant]]';
  const r = await tidyCategories(en, 'Ant', text, { removeRed: true, defaultsort: 'Ant, The', sort: true });
  assert.deepEqual(r.red, ['Red']);
  assert.equal(r.sorted, true);
  assert.deepEqual(r.defaultsort, { from: null, to: 'Ant, The' });
  assert.equal(r.text, 'Body\n{{DEFAULTSORT:Ant, The}}\n[[Category:Ant]]\n[[Category:Zoo]]');
});

test('watchPages sends batches of 50 with a watch token', async () => {
  const titles = Array.from({ length: 60 }, (_, i) => `P${i}`);
  const sent: number[] = [];
  stub = stubFetch({ [en.api]: (p) => {
    if (p.get('meta') === 'tokens') return { query: { tokens: { watchtoken: 'w+\\' } } };
    assert.equal(p.get('action'), 'watch');
    assert.equal(p.get('token'), 'w+\\');
    assert.equal(p.get('unwatch'), '1');
    const part = p.get('titles')!.split('|');
    sent.push(part.length);
    return { watch: part.map((title) => ({ title, unwatched: true })) };
  } });
  const n = await watchPages(en, { v: 2, accessToken: 'a', refreshToken: null, expiresAt: 0 }, titles, true);
  assert.equal(n, 60);
  assert.deepEqual(sent, [50, 10]);
});
