import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { badWordMatcher, findCandidates, judge, newUsers, postWelcome, recentEditors, welcomeText, type UserInfo } from './welcome';
import type { Token } from './auth';
import { makeSite, stubFetch } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });
const token: Token = { v: 2, accessToken: 'x', refreshToken: null, expiresAt: 0 };
const site = makeSite({ dbname: 'bnwiki', lang: 'bn', host: 'bn.wikipedia.org', ns: [[2, 'ব্যবহারকারী', 'User'], [3, 'ব্যবহারকারী আলাপ', 'User talk']] });

const info = (o: Partial<UserInfo> & { name: string }): UserInfo & { timestamp: string; action: string } => ({
  registration: new Date().toISOString(), editcount: 5, blocked: false, missing: false, talkExists: false, talkTitle: `ব্যবহারকারী আলাপ:${o.name}`, timestamp: '', action: 'create', ...o,
});

test('newUsers reads the log, skips autocreate unless asked and pages through', async () => {
  let calls = 0;
  stub = stubFetch({
    [site.api]: (p) => {
      assert.equal(p.get('letype'), 'newusers');
      calls++;
      if (!p.get('lecontinue')) return { continue: { lecontinue: 'x', continue: '-||' }, query: { logevents: [{ title: 'ব্যবহারকারী:Ana', user: 'Ana', action: 'create', timestamp: 't1' }, { title: 'User:Bob', user: 'Bob', action: 'autocreate', timestamp: 't2' }] } };
      return { query: { logevents: [{ title: 'ব্যবহারকারী:Cid', user: 'Admin', action: 'create2', timestamp: 't3' }, { title: 'ব্যবহারকারী:Ana', user: 'Ana', action: 'create', timestamp: 't0' }] } };
    },
  });
  const list = await newUsers(site, { limit: 10 });
  assert.deepEqual(list.map((u) => u.name), ['Ana', 'Cid']);
  assert.equal(calls, 2);
});

test('newUsers with autocreate stops at the limit', async () => {
  stub = stubFetch({ [site.api]: () => ({ query: { logevents: [{ title: 'User:A', action: 'autocreate' }, { title: 'User:B', action: 'create' }] } }) });
  assert.deepEqual((await newUsers(site, { limit: 1, includeAuto: true })).map((u) => u.name), ['A']);
});

test('recentEditors lists unique users', async () => {
  stub = stubFetch({ [site.api]: (p) => { assert.equal(p.get('rcshow'), '!bot|!anon'); return { query: { recentchanges: [{ user: 'A' }, { user: 'B' }, { user: 'A' }, { user: '~2025-1', temp: true }] } }; } });
  assert.deepEqual((await recentEditors(site)).map((u) => u.name), ['A', 'B']);
});

test('badWordMatcher supports plain words and /regex/', () => {
  const m = badWordMatcher(['spam', '# note', '/^bot\\d+$/', '/[/']);
  assert.equal(m('SuperSPAMmer'), 'spam');
  assert.equal(m('Bot12'), '/^bot\\d+$/');
  assert.equal(m('Nice'), null);
});

test('judge gives the first skip reason', () => {
  const old = new Date(Date.now() - 40 * 86400_000).toISOString();
  const out = judge([
    info({ name: 'Good' }), info({ name: 'Spammy' }), info({ name: 'Blk', blocked: true }), info({ name: 'Talk', talkExists: true }),
    info({ name: 'Few', editcount: 0 }), info({ name: 'Old', registration: old }), info({ name: 'Gone', missing: true }),
  ], { minEdits: 1, badWords: ['spam'], days: 30 });
  assert.deepEqual(out.map((u) => u.skip), [null, 'badword', 'blocked', 'talk', 'edits', 'old', 'missing']);
  assert.equal(out[1].word, 'spam');
  assert.equal(judge([info({ name: 'Talk', talkExists: true })], { skipTalk: false })[0].skip, null);
});

test('findCandidates joins users with edit counts, blocks and talk pages', async () => {
  stub = stubFetch({
    [site.api]: (p) => {
      if (p.get('list') === 'logevents') return { query: { logevents: [{ title: 'User:Ana', action: 'create', timestamp: 't' }, { title: 'User:Bob', action: 'create', timestamp: 't' }] } };
      if (p.get('list') === 'users') return { query: { users: [{ name: 'Ana', editcount: 3, registration: 'r' }, { name: 'Bob', editcount: 2, blockid: 5 }] } };
      assert.equal(p.get('titles'), 'ব্যবহারকারী আলাপ:Ana|ব্যবহারকারী আলাপ:Bob');
      return { query: { pages: [{ title: 'ব্যবহারকারী আলাপ:Ana', missing: true }, { title: 'ব্যবহারকারী আলাপ:Bob', pageid: 2 }] } };
    },
  });
  const c = await findCandidates(site, 'log', { minEdits: 1 });
  assert.deepEqual(c.map((u) => [u.name, u.editcount, u.blocked, u.talkExists, u.skip]), [['Ana', 3, false, false, null], ['Bob', 2, true, true, 'blocked']]);
});

test('welcomeText fills the username and adds a signature once', () => {
  assert.equal(welcomeText('{{subst:Welcome|$username}} Hi $USERNAME!', 'A$1', { signature: true }), '{{subst:Welcome|A$1}} Hi A$1! ~~~~');
  assert.equal(welcomeText('Hi ~~~~', 'A', { signature: true }), 'Hi ~~~~');
});

test('postWelcome creates only, or appends a new section', async () => {
  const sent: URLSearchParams[] = [];
  stub = stubFetch({
    [site.api]: (p) => {
      if (p.get('meta') === 'tokens') return { query: { tokens: { csrftoken: 'c' } } };
      sent.push(p);
      if (p.get('createonly') && p.get('title')!.endsWith('Old')) return { error: { code: 'articleexists', info: 'x' } };
      return { edit: { result: 'Success', title: p.get('title'), newrevid: 4 } };
    },
  });
  const a = await postWelcome(site, token, { user: 'New_one', text: 'Hi', summary: 's', mode: 'create', heading: 'Welcome' });
  assert.equal(a.title, 'ব্যবহারকারী আলাপ:New one');
  assert.equal(sent[0].get('text'), '== Welcome ==\nHi');
  const b = await postWelcome(site, token, { user: 'Old', text: 'Hi', summary: 's', mode: 'create' });
  assert.equal(b.skipped, true);
  await postWelcome(site, token, { user: 'Old', text: 'Hi', summary: 's', mode: 'append', heading: 'Welcome' });
  assert.equal(sent[2].get('section'), 'new');
  await postWelcome(site, token, { user: 'Old', text: 'Hi', summary: 's', mode: 'append' });
  assert.equal(sent[3].get('appendtext'), '\n\nHi');
});
