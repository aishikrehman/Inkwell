import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  mentorFeatures, mentorFindSection, mentorKindOf, mentorMentees, mentorPageQuestions, mentorPost, mentorProfiles, mentorSectionOf, mentorSortQuestions, mentorText, mentorThank,
} from './mentor';
import type { Token } from './auth';
import { makeSite, stubFetch } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });
const token: Token = { v: 2, accessToken: 'x', refreshToken: null, expiresAt: 0 };
const site = makeSite({ dbname: 'bnwiki', lang: 'bn', host: 'bn.wikipedia.org', ns: [[2, 'ব্যবহারকারী', 'User'], [3, 'ব্যবহারকারী আলাপ', 'User talk']] });

test('mentorFeatures reads the extension list', async () => {
  stub = stubFetch({ [site.api]: () => ({ query: { extensions: [{ name: 'GrowthExperiments' }, { name: 'Thanks' }] } }) });
  assert.deepEqual(await mentorFeatures(site), { growth: true, thanks: true, echo: false, discussionTools: false });
});

test('mentorMentees lists names and gives null without GrowthExperiments', async () => {
  stub = stubFetch({ [site.api]: (p) => { assert.equal(p.get('gemmmentor'), 'Mentor A'); return { growthmentormentee: { mentor: 'Mentor A', mentees: [{ name: 'Ana', id: 1 }, { name: 'Bob', id: 2 }, { name: 'Ana' }] } }; } });
  assert.deepEqual(await mentorMentees(site, 'Mentor_A'), ['Ana', 'Bob']);
  stub.restore();
  stub = stubFetch({ [site.api]: () => ({ error: { code: 'badvalue', info: 'Unrecognized value for parameter "list"' } }) });
  assert.equal(await mentorMentees(site, 'X'), null);
});

test('mentorProfiles joins user info with recent edits and counts reverts', async () => {
  stub = stubFetch({
    [site.api]: (p) => {
      if (p.get('list') === 'users') return { query: { users: [{ name: 'Ana', editcount: 2, registration: '2026-12-01T00:00:00Z' }, { name: 'Bob', editcount: 0, registration: '2026-12-02T00:00:00Z', blockid: 4 }] } };
      if (p.get('prop') === 'info') return { query: { pages: [{ title: 'ব্যবহারকারী আলাপ:Ana' }, { title: 'ব্যবহারকারী আলাপ:Bob', missing: true }] } };
      if (p.get('list') === 'usercontribs') {
        assert.equal(p.get('ucuser'), 'Ana');
        return { query: { usercontribs: [
          { revid: 9, parentid: 8, title: 'X', ns: 0, timestamp: '2026-12-20T00:00:00Z', comment: 'c', sizediff: 5, tags: ['mw-reverted'], new: true },
          { revid: 7, parentid: 0, title: 'Y', ns: 0, timestamp: '2026-12-19T00:00:00Z', sizediff: -2, tags: [] },
        ] } };
      }
      throw new Error('unexpected');
    },
  });
  const [ana, bob] = await mentorProfiles(site, ['Ana', 'Bob', 'Ana']);
  assert.equal(ana.reverted, 1);
  assert.equal(ana.lastActive, '2026-12-20T00:00:00Z');
  assert.equal(ana.edits[0].isNew, true);
  assert.equal(ana.talkExists, true);
  assert.equal(bob.blocked, true);
  assert.equal(bob.edits.length, 0);
});

test('section and kind come from the edit comment and tags', () => {
  assert.deepEqual(mentorSectionOf('/* Help please */ new section'), { section: 'Help please', rest: 'new section' });
  assert.equal(mentorKindOf('/* Help */ new section'), 'topic');
  assert.equal(mentorKindOf('/* প্রশ্ন */ নতুন অনুচ্ছেদ'), 'topic');
  assert.equal(mentorKindOf('/* Help */ reply'), 'reply');
  assert.equal(mentorKindOf('anything', ['discussiontools-newtopic']), 'topic');
});

test('mentorPageQuestions skips the mentor and marks newcomers', async () => {
  stub = stubFetch({ [site.api]: () => ({ query: { pages: [{ title: 'ব্যবহারকারী আলাপ:M', revisions: [
    { revid: 3, parentid: 2, user: 'Ana', timestamp: '2026-12-20T01:00:00Z', comment: '/* How? */ new section' },
    { revid: 2, parentid: 1, user: 'M', timestamp: '2026-12-19T00:00:00Z', comment: 'reply' },
    { revid: 1, parentid: 0, user: 'Old', timestamp: '2026-12-18T00:00:00Z', comment: '/* Hi */ ok', tags: [] },
  ] }] } }) });
  const q = await mentorPageQuestions(site, 'ব্যবহারকারী আলাপ:M', { days: 7, skip: ['M'], newcomers: new Set(['Ana']) });
  assert.deepEqual(q.map((x) => [x.user, x.kind, x.section, x.newcomer]), [['Ana', 'topic', 'How?', true], ['Old', 'reply', 'Hi', false]]);
  const sorted = mentorSortQuestions([...q, ...q]);
  assert.equal(sorted.length, 2);
});

test('mentorText fills the name, signs and indents', () => {
  assert.equal(mentorText('Hi $username!\nMore', 'Ana', { signature: true, indent: ':' }), ':Hi Ana!\n:More ~~~~');
  assert.equal(mentorText('Done ~~~~', 'Ana', { signature: true }), 'Done ~~~~');
});

test('mentorFindSection matches the last section with that heading', () => {
  const s = [{ index: '1', line: 'Help' }, { index: '2', line: 'Other' }, { index: '3', line: 'Help' }];
  assert.equal(mentorFindSection(s, '[[Help]]'), '3');
  assert.equal(mentorFindSection(s, 'none'), null);
});

test('mentorPost replies inside a section and starts new ones', async () => {
  const seen: URLSearchParams[] = [];
  stub = stubFetch({
    [site.api]: (p) => {
      if (p.get('meta') === 'tokens') return { query: { tokens: { csrftoken: 't+\\' } } };
      seen.push(p);
      return { edit: { result: 'Success', title: p.get('title'), newrevid: 11 } };
    },
  });
  const r = await mentorPost(site, token, { title: 'T', text: ':ok ~~~~', summary: 's', mode: 'reply', section: '3' });
  assert.equal(r.revid, 11);
  assert.equal(seen[0].get('section'), '3');
  assert.equal(seen[0].get('appendtext'), '\n:ok ~~~~');
  await mentorPost(site, token, { title: 'T', text: 'hi', summary: 's', mode: 'new', heading: 'Welcome' });
  assert.equal(seen[1].get('section'), 'new');
  assert.equal(seen[1].get('sectiontitle'), 'Welcome');
  await assert.rejects(mentorPost(site, token, { title: 'T', text: 'x', summary: 's', mode: 'reply' }));
});

test('mentorThank sends the revision id', async () => {
  stub = stubFetch({
    [site.api]: (p) => {
      if (p.get('meta') === 'tokens') return { query: { tokens: { csrftoken: 'c' } } };
      assert.equal(p.get('action'), 'thank');
      assert.equal(p.get('rev'), '42');
      return { result: { success: 1, recipient: 'Ana' } };
    },
  });
  assert.deepEqual(await mentorThank(site, token, 42, 'inkwell'), { recipient: 'Ana' });
});
