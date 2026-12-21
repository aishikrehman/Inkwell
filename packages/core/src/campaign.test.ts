import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  campaignContribs, campaignDigest, campaignDigestHeading, campaignDigestText, campaignFill, campaignParseUsers, campaignPastedUsers,
  campaignPost, campaignRange, campaignSignupText, campaignStats, type CampaignContrib,
} from './campaign';
import type { Token } from './auth';
import { makeSite, stubFetch } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });
const token: Token = { v: 2, accessToken: 'x', refreshToken: null, expiresAt: 0 };
const site = makeSite({ dbname: 'bnwiki', lang: 'bn', host: 'bn.wikipedia.org', ns: [[2, 'ব্যবহারকারী', 'User'], [3, 'ব্যবহারকারী আলাপ', 'User talk']] });

test('campaignFill replaces the placeholders', () => {
  assert.equal(campaignFill('$name: $start – $end, [[$signup]] #$worklist $other', { name: 'X', start: '2026-01-01', end: '2026-01-31', signup: 'P/S', worklist: '7' }), 'X: 2026-01-01 – 2026-01-31, [[P/S]] #7 $other');
});

test('campaignSignupText builds a list', () => {
  assert.equal(campaignSignupText('en', { users: ['A'] }), '== Participants ==\nAdd your name below with # ~~~~\n# [[User:A|A]]\n');
  assert.match(campaignSignupText('bn', { userNs: 'ব্যবহারকারী' }), /^== অংশগ্রহণকারী ==/);
});

test('campaignParseUsers reads user links and signatures once per line', () => {
  const text = [
    '== Participants ==',
    '# [[ব্যবহারকারী:Ana|Ana]] ([[ব্যবহারকারী আলাপ:Ana|talk]]) 10:00, 1 January 2026 (UTC)',
    '# [[User:bob_smith]]',
    '# [[Special:Contributions/Cid|Cid]]',
    '<!-- # [[User:Hidden]] -->',
    '# [[User:Ana/sandbox]] [[User:Ana]]',
    '# [[Paris]]',
  ].join('\n');
  assert.deepEqual(campaignParseUsers(site, text), ['Ana', 'Bob smith', 'Cid']);
});

test('campaignPastedUsers accepts plain names and prefixed titles', () => {
  assert.deepEqual(campaignPastedUsers(site, '# Ana\nUser:Bob\n\n* [[ব্যবহারকারী:Cid]]\nana'), ['Ana', 'Bob', 'Cid']);
});

test('campaignRange checks dates', () => {
  assert.deepEqual(campaignRange('2026-01-01', '2026-01-02'), { start: '2026-01-01T00:00:00Z', end: '2026-01-02T23:59:59Z' });
  assert.throws(() => campaignRange('2026-02-01', '2026-01-01'));
  assert.throws(() => campaignRange('1/1/2026', '2026-01-01'));
});

test('campaignContribs pages through usercontribs newest first', async () => {
  const seen: string[] = [];
  stub = stubFetch({
    [site.api]: (p) => {
      assert.equal(p.get('list'), 'usercontribs');
      assert.equal(p.get('ucstart'), '2026-01-31T23:59:59Z');
      assert.equal(p.get('ucend'), '2026-01-01T00:00:00Z');
      assert.equal(p.get('ucnamespace'), '0');
      seen.push(p.get('ucuser') || '');
      if (!p.get('uccontinue')) return { continue: { uccontinue: 'x', continue: '-||' }, query: { usercontribs: [{ user: 'A', title: 'P', ns: 0, revid: 1, timestamp: '2026-01-02T00:00:00Z', size: 100, sizediff: 100, new: true }] } };
      return { query: { usercontribs: [{ user: 'B', title: 'Q', ns: 0, revid: 2, timestamp: '2026-01-03T00:00:00Z', size: 50, sizediff: -5 }] } };
    },
  });
  const r = await campaignContribs(site, ['A', 'B'], campaignRange('2026-01-01', '2026-01-31'), { namespaces: [0] });
  assert.deepEqual(r.contribs.map((c) => c.revid), [2, 1]);
  assert.equal(r.contribs[1].isNew, true);
  assert.equal(r.contribs[0].isNew, false);
  assert.equal(r.truncated, false);
  assert.deepEqual(seen, ['A|B', 'A|B']);
});

const C = (o: Partial<CampaignContrib> & { user: string; title: string; timestamp: string }): CampaignContrib => ({ ns: 0, revid: 1, sizediff: 0, size: 0, isNew: false, ...o });

test('campaignStats sums per participant and keeps idle ones', () => {
  const s = campaignStats([
    C({ user: 'A', title: 'P', timestamp: '2026-01-02T10:00:00Z', sizediff: 300, size: 300, isNew: true }),
    C({ user: 'A', title: 'P', timestamp: '2026-01-02T11:00:00Z', sizediff: -20 }),
    C({ user: 'B', title: 'Q', timestamp: '2026-01-03T10:00:00Z', sizediff: 40 }),
  ], ['A', 'B', 'Z']);
  assert.deepEqual(s.rows.map((r) => [r.user, r.edits, r.pages, r.created, r.added, r.net]), [['A', 2, 1, 1, 300, 280], ['B', 1, 1, 0, 40, 40], ['Z', 0, 0, 0, 0, 0]]);
  assert.deepEqual(s.totals, { edits: 3, pages: 2, created: 1, added: 340, net: 320, active: 2, participants: 3 });
  assert.equal(s.created[0].title, 'P');
});

test('campaignDigest limits to the range and renders wikitext', () => {
  const list = [
    C({ user: 'A', title: 'P', timestamp: '2026-01-02T10:00:00Z', sizediff: 300, isNew: true }),
    C({ user: 'B', title: 'Q', timestamp: '2026-01-03T10:00:00Z', sizediff: 40 }),
  ];
  const d = campaignDigest(list, '2026-01-02T00:00:00Z', '2026-01-02T23:59:59Z');
  assert.equal(d.edits, 1);
  assert.deepEqual(d.active, ['A']);
  const en = campaignDigestText('en', d);
  assert.match(en, /\* Edits: 1/);
  assert.match(en, /# \[\[P\]\] — \[\[User:A\|A\]\]/);
  assert.equal(campaignDigestHeading('en', d), 'Digest 2026-01-02');
  assert.match(campaignDigestText('bn', d, { userNs: 'ব্যবহারকারী' }), /যোগ হওয়া বাইট: ৩০০/);
  assert.equal(campaignDigestHeading('bn', campaignDigest(list, '2026-01-02T00:00:00Z', '2026-01-03T23:59:59Z')), 'সারসংক্ষেপ ২০২৬-০১-০২–২০২৬-০১-০৩');
});

test('campaignPost creates only once and appends sections', async () => {
  const sent: URLSearchParams[] = [];
  stub = stubFetch({
    [site.api]: (p) => {
      if (p.get('meta') === 'tokens') return { query: { tokens: { csrftoken: 't+\\' } } };
      sent.push(p);
      if (p.get('createonly') && p.get('title') === 'Old') return { error: { code: 'articleexists', info: 'exists' } };
      return { edit: { result: 'Success', title: p.get('title'), newrevid: 9 } };
    },
  });
  assert.deepEqual(await campaignPost(site, token, { title: 'Old', text: 'x', summary: 's', mode: 'create' }), { title: 'Old', revid: null, nochange: true, exists: true });
  const r = await campaignPost(site, token, { title: 'Digest', text: 'y', summary: 's', mode: 'section', heading: 'Day 1' });
  assert.equal(r.revid, 9);
  assert.equal(sent[1].get('section'), 'new');
  assert.equal(sent[1].get('sectiontitle'), 'Day 1');
});
