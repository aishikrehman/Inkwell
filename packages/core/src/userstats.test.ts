import { test } from 'node:test';
import assert from 'node:assert/strict';
import { badgesFrom, cleanUser, contribDays, contribStats, crossWikiDays, dayOf, globalUser, shiftDay, streakOf, userSummary, yearsSince, type BadgeFacts } from './userstats';
import { stubFetch } from './test/fake';

test('day keys follow the time zone offset', () => {
  assert.equal(dayOf('2026-12-20T20:30:00Z', 0), '2026-12-20');
  assert.equal(dayOf('2026-12-20T20:30:00Z', 360), '2026-12-21');
  assert.equal(shiftDay('2026-03-01', -1), '2026-02-28');
});

test('cleans user names', () => {
  assert.equal(cleanUser('User:Foo_Bar'), 'Foo Bar');
  assert.equal(cleanUser('ব্যবহারকারী:ক', ['ব্যবহারকারী']), 'ক');
  assert.equal(cleanUser('Ab:Cd'), 'Ab:Cd');
});

test('streaks: current, best and active days', () => {
  const days = { '2026-12-14': 6, '2026-12-15': 5, '2026-12-16': 7, '2026-12-17': 1, '2026-12-19': 5, '2026-12-20': 9 };
  const s = streakOf(days, 5, '2026-12-21');
  assert.equal(s.today, 0);
  assert.equal(s.current, 2);
  assert.equal(s.best, 3);
  assert.equal(s.active, 6);
  assert.equal(s.total, 33);
  assert.equal(streakOf(days, 1, '2026-12-20').current, 2);
  assert.equal(streakOf(days, 1, '2026-12-17').current, 4);
});

test('badges unlock from facts', () => {
  const f: BadgeFacts = { globalEdits: 1500, wikisEdited: 6, wikidataEdits: 0, articles: 12, articlesCapped: false, uploads: 2500, uploadsCapped: true, bestStreak: 8, activeDays: 120, goalBest: 0, years: 5, siteEdits: 3, siteTools: 1, siteWikis: 1 };
  const b = new Map(badgesFrom(f).map((x) => [x.id, x]));
  assert.equal(b.get('edits-1000')!.unlocked, true);
  assert.equal(b.get('edits-10000')!.unlocked, false);
  assert.equal(b.get('edits-10000')!.have, 1500);
  assert.equal(b.get('articles-10')!.unlocked, true);
  assert.equal(b.get('wikidata-1')!.unlocked, false);
  assert.equal(b.get('uploads-1000')!.unlocked, true);
  assert.equal(b.get('wikis-5')!.unlocked, true);
  assert.equal(b.get('streak-7')!.unlocked, true);
  assert.equal(b.get('years-5')!.unlocked, true);
  assert.equal(b.get('site-1')!.unlocked, true);
  assert.equal(b.get('edits-1')!.label, 'First edit');
});

test('years since registration', () => {
  const now = Date.parse('2026-12-21T00:00:00Z');
  assert.equal(yearsSince('2020-12-22T00:00:00Z', now), 5);
  assert.equal(yearsSince('2020-12-21T00:00:00Z', now), 6);
  assert.equal(yearsSince(null, now), 0);
});

test('contribution days page through usercontribs', async () => {
  let n = 0;
  const f = stubFetch({
    'https://bn.wikipedia.org/w/api.php': (p) => {
      assert.equal(p.get('list'), 'usercontribs');
      n++;
      if (!p.get('uccontinue')) return { continue: { uccontinue: 'x', continue: '-||' }, query: { usercontribs: [{ timestamp: '2026-12-20T10:00:00Z' }, { timestamp: '2026-12-20T09:00:00Z' }] } };
      return { query: { usercontribs: [{ timestamp: '2026-12-18T10:00:00Z' }] } };
    },
  });
  try {
    const r = await contribDays('https://bn.wikipedia.org/w/api.php', 'X', new Date('2026-01-01T00:00:00Z'));
    assert.deepEqual(r.days, { '2026-12-20': 2, '2026-12-18': 1 });
    assert.equal(r.fetched, 3);
    assert.equal(n, 2);
  } finally {
    f.restore();
  }
});

test('cross-wiki days merge and keep per-wiki errors', async () => {
  const f = stubFetch({
    'https://bn.wikipedia.org/w/api.php': () => ({ query: { usercontribs: [{ timestamp: '2026-12-20T10:00:00Z' }] } }),
    'https://www.wikidata.org/w/api.php': () => ({ query: { usercontribs: [{ timestamp: '2026-12-20T11:00:00Z' }, { timestamp: '2026-12-19T11:00:00Z' }] } }),
    'https://xx.wikipedia.org/w/api.php': () => ({ error: { code: 'internal', info: 'boom' } }),
  });
  try {
    const r = await crossWikiDays('X', [
      { wiki: 'bnwiki', url: 'https://bn.wikipedia.org' },
      { wiki: 'wikidatawiki', url: 'https://www.wikidata.org' },
      { wiki: 'xxwiki', url: 'https://xx.wikipedia.org' },
    ], new Date('2026-01-01T00:00:00Z'));
    assert.deepEqual(r.days, { '2026-12-20': 2, '2026-12-19': 1 });
    assert.equal(r.wikis.find((w) => w.wiki === 'xxwiki')!.error, 'boom');
    assert.equal(r.byWiki.wikidatawiki['2026-12-19'], 1);
  } finally {
    f.restore();
  }
});

test('global user info', async () => {
  const f = stubFetch({
    'https://meta.wikimedia.org/w/api.php': (p) => {
      assert.equal(p.get('meta'), 'globaluserinfo');
      return { query: { globaluserinfo: { name: 'Tester', id: 7, home: 'bnwiki', registration: '2019-01-01T00:00:00Z', editcount: 30, groups: [], merged: [
        { wiki: 'enwiki', url: 'https://en.wikipedia.org', editcount: 10, registration: '2019-01-01T00:00:00Z', groups: ['rollbacker'] },
        { wiki: 'bnwiki', url: 'https://bn.wikipedia.org', editcount: 20, registration: '2019-01-01T00:00:00Z', blocked: { expiry: 'infinity' } },
      ] } } };
    },
  });
  try {
    const g = await globalUser('Tester');
    assert.equal(g!.accounts[0].wiki, 'bnwiki');
    assert.equal(g!.accounts[0].blocked, true);
    assert.deepEqual(g!.accounts[1].groups, ['rollbacker']);
  } finally {
    f.restore();
  }
});

test('contribution stats: namespaces, timecard, top pages', () => {
  const s = contribStats([
    { ns: 0, title: 'A', timestamp: '2026-12-20T10:00:00Z', comment: 'fix', new: true, sizediff: 100, tags: [] },
    { ns: 0, title: 'A', timestamp: '2026-12-19T10:00:00Z', comment: '/* x */', minor: true, sizediff: -20, tags: ['mw-reverted'] },
    { ns: 4, title: 'P:B', timestamp: '2026-11-01T03:00:00Z', comment: '', sizediff: 0 },
  ]);
  assert.deepEqual(s.namespaces, { 0: 2, 4: 1 });
  assert.equal(s.topPages[0].title, 'A');
  assert.equal(s.topPages[0].count, 2);
  assert.equal(s.timecard[0][10], 1);
  assert.equal(s.withSummary, 1);
  assert.equal(s.created, 1);
  assert.equal(s.reverted, 1);
  assert.equal(s.bytesAdded, 100);
  assert.equal(s.bytesRemoved, 20);
  assert.deepEqual(s.months, { '2026-12': 2, '2026-11': 1 });
});

test('user summary uses XTools namespace totals when they answer', async () => {
  const f = stubFetch({
    'https://bn.wikipedia.org/w/api.php': (p) => {
      if (p.get('list') === 'users') return { query: { users: [{ userid: 5, name: 'Tester', editcount: 3, registration: '2020-01-01T00:00:00Z', groups: ['*', 'user', 'sysop'], gender: 'unknown' }] } };
      if (p.get('list') === 'usercontribs') return { query: { usercontribs: [{ ns: 0, title: 'A', timestamp: '2026-12-20T10:00:00Z', revid: 1 }] } };
      if (p.get('list') === 'logevents') return { query: { logevents: p.get('letype') === 'block' ? [{ timestamp: '2025-01-01T00:00:00Z', user: 'Admin', action: 'block', comment: 'x' }] : [] } };
      throw new Error('unexpected');
    },
    'https://xtools.wmcloud.org/api/user/namespace_totals/bn.wikipedia.org/Tester': () => ({ namespace_totals: { 0: 900, 1: 0, 4: 12 } }),
    'https://xtools.wmcloud.org/api/user/simple_editcount/bn.wikipedia.org/Tester': () => ({ live_edit_count: 912, deleted_edit_count: 4 }),
  });
  try {
    const s = await userSummary({ wiki: 'bnwiki', url: 'https://bn.wikipedia.org' }, 'Tester');
    assert.deepEqual(s.groups, ['sysop']);
    assert.equal(s.nsSource, 'xtools');
    assert.deepEqual(s.namespaces, { 0: 900, 4: 12 });
    assert.equal(s.deleted, 4);
    assert.equal(s.blocks.length, 1);
    assert.equal(s.sample.complete, true);
  } finally {
    f.restore();
  }
});
