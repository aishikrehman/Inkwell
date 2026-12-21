import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mmBody, mmCapability, mmCounts, mmDeliver, mmOptOutNames, mmParseList, mmParsePasted, mmReadList, mmResolve, mmSendOne, mmSubject } from './massmessage';
import type { Token } from './auth';
import { makeSite, stubFetch } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });
const token: Token = { v: 2, accessToken: 'x', refreshToken: null, expiresAt: 0 };
const site = makeSite({
  dbname: 'bnwiki', lang: 'bn', host: 'bn.wikipedia.org',
  ns: [[2, 'ব্যবহারকারী', 'User'], [3, 'ব্যবহারকারী আলাপ', 'User talk'], [4, 'উইকিপিডিয়া', 'Project', ['Wikipedia']], [14, 'বিষয়শ্রেণী', 'Category'], [5, 'উইকিপিডিয়া আলোচনা', 'Project talk']],
});

test('mmParseList reads JSON lists and wikitext #target lines', () => {
  const json = JSON.stringify({ description: 'd', targets: [{ title: 'User talk:A' }, { title: 'User talk:B', site: 'en.wikipedia.org' }, { title: ' ' }] });
  assert.deepEqual(mmParseList(json, 'MassMessageListContent').map((e) => [e.value, e.site]), [['User talk:A', null], ['User talk:B', 'en.wikipedia.org']]);
  assert.deepEqual(mmParseList('{{#target:User talk:C}}\n{{#target:User talk:D|bn.wikipedia.org}}', 'wikitext').map((e) => e.value), ['User talk:C', 'User talk:D']);
  assert.throws(() => mmParseList('nothing', 'wikitext'));
  assert.throws(() => mmParseList('{', 'MassMessageListContent'));
});

test('mmParsePasted treats bare names as users and titles as pages', () => {
  const e = mmParsePasted(site, ['* Ana', '[[ব্যবহারকারী:Bob]]', 'Ana', 'উইকিপিডিয়া:আলোচনাসভা', '']);
  assert.deepEqual(e.map((x) => [x.kind, x.value]), [['user', 'Ana'], ['title', 'ব্যবহারকারী:Bob'], ['title', 'উইকিপিডিয়া:আলোচনাসভা']]);
});

test('mmReadList fetches the list page', async () => {
  stub = stubFetch({ [site.api]: () => ({ query: { pages: [{ title: 'L', revisions: [{ revid: 7, slots: { main: { contentmodel: 'MassMessageListContent', content: JSON.stringify({ description: 'News', targets: [{ title: 'User talk:A' }] }) } } }] }] } }) });
  const l = await mmReadList(site, 'L');
  assert.equal(l.description, 'News');
  assert.equal(l.entries.length, 1);
});

test('mmOptOutNames finds user links and bullet names', () => {
  assert.deepEqual(mmOptOutNames(site, '* [[User:ana|Ana]]\n* bob\n[[ব্যবহারকারী আলাপ:Cid/x]]\n[[Main]]').sort(), ['Ana', 'Bob', 'Cid']);
});

test('mmResolve maps users to talk pages, follows redirects and skips opt-outs, blocks and missing', async () => {
  stub = stubFetch({
    [site.api]: (p) => {
      if (p.get('list') === 'users') {
        return { query: { users: [{ name: 'Ana' }, { name: 'Bob', blockid: 3 }, { name: 'Ghost', missing: true }, { name: 'Dan' }, { name: 'Eve' }] } };
      }
      const titles = (p.get('titles') || '').split('|');
      if (!p.get('redirects')) {
        if (p.get('clcategories')) return { query: { pages: titles.map((t) => ({ title: t, ns: 2, ...(t.endsWith('Eve') ? { categories: [{ title: 'x' }] } : {}) })) } };
        return { query: { pages: titles.map((t) => (t === 'Main page' ? { title: t, ns: 0 } : t === 'বিষয়শ্রেণী:X' ? { title: t, ns: 14 } : { title: t, ns: t.startsWith('উইকিপিডিয়া:') ? 4 : 2 })) } };
      }
      assert.equal(p.get('clcategories'), 'বিষয়শ্রেণী:Opted-out');
      return {
        query: {
          redirects: [{ from: 'ব্যবহারকারী আলাপ:Dan', to: 'ব্যবহারকারী আলাপ:Dan2' }],
          pages: [
            { title: 'ব্যবহারকারী আলাপ:Ana', ns: 3 },
            { title: 'ব্যবহারকারী আলাপ:Bob', ns: 3 },
            { title: 'ব্যবহারকারী আলাপ:Ghost', ns: 3, missing: true },
            { title: 'ব্যবহারকারী আলাপ:Dan2', ns: 3 },
            { title: 'ব্যবহারকারী আলাপ:Eve', ns: 3 },
            { title: 'ব্যবহারকারী আলাপ:Fay', ns: 3, categories: [{ title: 'বিষয়শ্রেণী:Opted-out' }] },
            { title: 'উইকিপিডিয়া:নেই', ns: 4, missing: true },
          ],
        },
      };
    },
  });
  const entries = [
    ...mmParsePasted(site, ['Ana', 'Bob', 'Ghost', 'Dan', 'Eve', 'Fay', 'Ana', 'Zed']),
    { input: 'ব্যবহারকারী:Ana', kind: 'title' as const, value: 'ব্যবহারকারী:Ana', site: null },
    { input: 'Main page', kind: 'title' as const, value: 'Main page', site: null },
    { input: 'উইকিপিডিয়া:নেই', kind: 'title' as const, value: 'উইকিপিডিয়া:নেই', site: null },
    { input: 'x@en', kind: 'title' as const, value: 'User talk:X', site: 'en.wikipedia.org' },
  ];
  const out = await mmResolve(site, entries, { skipBlocked: true, optOutCategories: ['Opted-out'], optOutUsers: ['zed'] });
  const by = (i: string) => out.find((t) => t.input === i)!;
  assert.equal(by('Ana').status, 'ok');
  assert.equal(by('Ana').title, 'ব্যবহারকারী আলাপ:Ana');
  assert.equal(by('Bob').status, 'blocked');
  assert.equal(by('Ghost').status, 'nouser');
  assert.equal(by('Dan').title, 'ব্যবহারকারী আলাপ:Dan2');
  assert.equal(by('Dan').redirectFrom, 'ব্যবহারকারী আলাপ:Dan');
  assert.equal(by('Dan').user, 'Dan2');
  assert.equal(by('Eve').status, 'optedout');
  assert.equal(by('Fay').status, 'optedout');
  assert.equal(by('Zed').status, 'optedout');
  assert.equal(by('ব্যবহারকারী:Ana').status, 'duplicate');
  assert.equal(by('Main page').status, 'notalk');
  assert.equal(by('উইকিপিডিয়া:নেই').status, 'missing');
  assert.equal(by('x@en').status, 'otherwiki');
  assert.equal(mmCounts(out).optedout, 3);
});

test('mmResolve keeps a missing user talk page as a new page', async () => {
  stub = stubFetch({
    [site.api]: (p) => (p.get('list') === 'users' ? { query: { users: [{ name: 'New' }] } } : { query: { pages: [{ title: 'ব্যবহারকারী আলাপ:New', ns: 3, missing: true }] } }),
  });
  const [t] = await mmResolve(site, mmParsePasted(site, ['New']));
  assert.equal(t.status, 'ok');
  assert.equal(t.isNew, true);
});

test('mmBody fills $user and signs once', () => {
  assert.equal(mmBody('Hi $user', { user: 'Ana', title: '' }), 'Hi Ana ~~~~');
  assert.equal(mmBody('Hi ~~~~', { user: null, title: 'উইকিপিডিয়া:X/Y' }), 'Hi ~~~~');
  assert.equal(mmBody('To $user', { user: null, title: 'উইকিপিডিয়া:X/Y' }, false), 'To X');
  assert.throws(() => mmSubject('== x =='));
  assert.equal(mmSubject('  News  '), 'News');
});

test('mmCapability checks the extension and the right', async () => {
  stub = stubFetch({
    [site.api]: (p) => (p.get('meta') === 'siteinfo' ? { query: { extensions: [{ name: 'MassMessage' }] } } : { query: { userinfo: { rights: ['edit', 'massmessage'] } } }),
  });
  assert.deepEqual(await mmCapability(site, token), { extension: true, right: true });
  assert.deepEqual(await mmCapability(site, null), { extension: true, right: null });
});

test('mmSendOne posts a new section and mmDeliver calls the extension', async () => {
  const seen: string[] = [];
  stub = stubFetch({
    [site.api]: (p) => {
      if (p.get('meta') === 'tokens') return { query: { tokens: { csrftoken: 't+\\' } } };
      seen.push(p.get('action')!);
      if (p.get('action') === 'edit') {
        assert.equal(p.get('section'), 'new');
        assert.equal(p.get('sectiontitle'), 'News');
        return { edit: { result: 'Success', title: 'ব্যবহারকারী আলাপ:Ana', newrevid: 9 } };
      }
      assert.equal(p.get('spamlist'), 'L');
      return { massmessage: { result: 'success', count: 4 } };
    },
  });
  assert.deepEqual(await mmSendOne(site, token, { title: 'ব্যবহারকারী আলাপ:Ana', subject: 'News', text: 'Hi', summary: 's' }), { title: 'ব্যবহারকারী আলাপ:Ana', revid: 9, nochange: false });
  assert.deepEqual(await mmDeliver(site, token, { spamlist: 'L', subject: 'News', message: 'Hi' }), { count: 4 });
  assert.deepEqual(seen, ['edit', 'massmessage']);
});
