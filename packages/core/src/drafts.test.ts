import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { addTalkSection, checkDrafts, draftSpace, draftTitle, fillDraftMessage, userTalkTitle, draftWithTemplate } from './drafts';
import type { Token } from './auth';
import { en, makeSite, stubFetch } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

const token: Token = { v: 2, accessToken: 'x', refreshToken: null, expiresAt: 0 };
const wd = makeSite({ dbname: 'xxwiki', lang: 'xx', host: 'xx.wikipedia.org', ns: [[2, 'User', 'User'], [3, 'User talk', 'User talk'], [118, 'খসড়া', 'Draft'], [119, 'খসড়া আলোচনা', 'Draft talk']] });

test('draftSpace finds the Draft namespace or says none', () => {
  assert.deepEqual(draftSpace(wd), { id: 118, name: 'খসড়া', talk: 119 });
  assert.equal(draftSpace(en), null);
  assert.equal(draftTitle(wd, draftSpace(wd)!, 'Some page'), 'খসড়া:Some page');
  assert.equal(userTalkTitle(wd, '1.2.3.4'), 'User talk:1.2.3.4');
});

test('fillDraftMessage and draftWithTemplate', () => {
  assert.equal(fillDraftMessage('{{subst:Moved|$1}} see [[$2]] $1', 'A', 'Draft:A'), '{{subst:Moved|A}} see [[Draft:A]] A');
  assert.equal(draftWithTemplate('Text', 'Drafts'), '{{Drafts}}\nText');
  assert.equal(draftWithTemplate('{{Drafts}}\nText', '{{Drafts}}'), '{{Drafts}}\nText');
});

test('checkDrafts checks pages and finds creators', async () => {
  stub = stubFetch({ [wd.api]: (p) => {
    if (p.get('prop') === 'revisions') {
      assert.equal(p.get('rvdir'), 'newer');
      return { query: { pages: [{ title: p.get('titles'), revisions: [{ user: p.get('titles') === 'A' ? 'Maker' : 'X', timestamp: '2026-01-01T00:00:00Z' }] }] } };
    }
    return { query: { pages: [
      { title: 'A', ns: 0, pageid: 1 },
      { title: 'খসড়া:A', ns: 118, missing: true },
      { title: 'B', ns: 0, pageid: 2 },
      { title: 'খসড়া:B', ns: 118, pageid: 3 },
      { title: 'R', ns: 0, pageid: 4, redirect: true },
      { title: 'খসড়া:R', ns: 118, missing: true },
      { title: 'User:U', ns: 2, pageid: 5 },
      { title: 'খসড়া:U', ns: 118, missing: true },
      { title: 'Gone', ns: 0, missing: true },
      { title: 'খসড়া:Gone', ns: 118, missing: true },
    ] } };
  } });
  const rows = await checkDrafts(wd, ['A', 'B', 'R', 'User:U', 'Gone']);
  assert.deepEqual(rows.map((r) => r.status), ['ok', 'draftexists', 'redirect', 'notarticle', 'missing']);
  assert.equal(rows[0].creator, 'Maker');
  assert.equal(rows[0].draft, 'খসড়া:A');
  assert.equal(rows[1].creator, null);
});

test('checkDrafts refuses wikis without drafts', async () => {
  await assert.rejects(checkDrafts(en, ['A']), /no Draft namespace/);
});

test('addTalkSection posts a new section', async () => {
  stub = stubFetch({ [wd.api]: (p) => {
    if (p.get('meta') === 'tokens') return { query: { tokens: { csrftoken: 'T' } } };
    assert.equal(p.get('section'), 'new');
    assert.equal(p.get('sectiontitle'), 'Hello');
    return { edit: { result: 'Success', newrevid: 7, title: 'User talk:Maker' } };
  } });
  assert.deepEqual(await addTalkSection(wd.api, token, 'User talk:Maker', 'Hello', 'Hi ~~~~', 's'), { revid: 7, title: 'User talk:Maker' });
});
