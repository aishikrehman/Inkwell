import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readerDiff, readerHistory, readerLink, readerPage, readerRewrite, readerSearch, readerStylesUrl, wikiEditHref } from './reader';
import { en, stubFetch } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

const HOSTS: Record<string, string> = { 'en.wikipedia.org': 'enwiki', 'bn.wikipedia.org': 'bnwiki', 'commons.wikimedia.org': 'commonswiki' };
const dbOf = (h: string) => HOSTS[h];
const API = 'https://en.wikipedia.org/w/api.php';

test('wiki links stay in the reader', () => {
  assert.equal(readerLink('/wiki/Paris', 'en.wikipedia.org', dbOf), '/read/en.wikipedia.org/Paris');
  assert.equal(readerLink('/wiki/AC/DC#Members', 'en.wikipedia.org', dbOf), '/read/en.wikipedia.org/AC/DC#Members');
  assert.equal(readerLink('https://bn.wikipedia.org/wiki/%E0%A6%A2%E0%A6%BE%E0%A6%95%E0%A6%BE', 'en.wikipedia.org', dbOf), '/read/bn.wikipedia.org/%E0%A6%A2%E0%A6%BE%E0%A6%95%E0%A6%BE');
  assert.equal(readerLink('//commons.wikimedia.org/wiki/File:X.jpg', 'en.wikipedia.org', dbOf), '/read/commons.wikimedia.org/File:X.jpg');
  assert.equal(readerLink('/w/index.php?title=Paris&action=history', 'en.wikipedia.org', dbOf), '/read/en.wikipedia.org/Paris?action=history');
  assert.equal(readerLink('/w/index.php?title=Paris&oldid=5&diff=prev', 'en.wikipedia.org', dbOf), '/read/en.wikipedia.org/Paris?oldid=5&diff=prev');
});

test('edit links open WikiEdit, other links are left absolute', () => {
  assert.equal(readerLink('/w/index.php?title=New_page&action=edit&redlink=1', 'en.wikipedia.org', dbOf), '/tool/wikiedit?wiki=enwiki&title=New+page');
  assert.equal(readerLink('/w/index.php?title=Paris&action=edit&section=3', 'en.wikipedia.org', dbOf), '/tool/wikiedit?wiki=enwiki&title=Paris&section=3');
  assert.equal(readerLink('https://example.org/a?b=1', 'en.wikipedia.org', dbOf), 'https://example.org/a?b=1');
  assert.equal(readerLink('/w/index.php?title=Paris&action=info', 'en.wikipedia.org', dbOf), 'https://en.wikipedia.org/w/index.php?title=Paris&action=info');
  assert.equal(readerLink('#cite_note-1', 'en.wikipedia.org', dbOf), '#cite_note-1');
  assert.equal(readerLink('javascript:alert(1)', 'en.wikipedia.org', dbOf), '#');
  assert.equal(wikiEditHref('bnwiki', 'A_b', 'bad'), '/tool/wikiedit?wiki=bnwiki&title=A+b');
});

test('rewrite drops scripts and handlers and fixes media URLs', () => {
  const out = readerRewrite('<a href="/wiki/X" onclick="x()">x</a><script>bad()</script><img src="//upload.wikimedia.org/a.jpg" srcset="//upload.wikimedia.org/b.jpg 1.5x, //upload.wikimedia.org/c.jpg 2x">', 'en.wikipedia.org', dbOf);
  assert.ok(!out.includes('script'));
  assert.ok(!out.includes('onclick'));
  assert.ok(out.includes('href="/read/en.wikipedia.org/X"'));
  assert.ok(out.includes('src="https://upload.wikimedia.org/a.jpg"'));
  assert.ok(out.includes('srcset="https://upload.wikimedia.org/b.jpg 1.5x, https://upload.wikimedia.org/c.jpg 2x"'));
});

test('styles URL lists modules once, sorted', () => {
  const u = new URL(readerStylesUrl('en.wikipedia.org', 'en', ['site.styles', 'ext.cite.styles', 'site.styles', 'bad module']));
  assert.equal(u.searchParams.get('modules'), 'ext.cite.styles|site.styles');
  assert.equal(u.searchParams.get('only'), 'styles');
});

test('readerPage parses, rewrites and lists language links and categories', async () => {
  stub = stubFetch({
    [API]: (p) => {
      if (p.get('meta') === 'siteinfo') return { query: { general: { mainpage: 'Main Page' } } };
      assert.equal(p.get('action'), 'parse');
      assert.equal(p.get('redirects'), '1');
      return {
        parse: {
          title: 'Paris', displaytitle: '<span>Paris</span>', revid: 77, redirects: [{ from: 'Paree', to: 'Paris' }],
          text: '<div class="mw-content-ltr mw-parser-output" lang="en" dir="ltr"><p><a href="/wiki/France">France</a></p></div>',
          langlinks: [{ lang: 'bn', url: 'https://bn.wikipedia.org/wiki/%E0%A6%AA%E0%A7%8D%E0%A6%AF%E0%A6%BE%E0%A6%B0%E0%A6%BF%E0%A6%B8', langname: 'Bangla', autonym: 'বাংলা', title: 'প্যারিস' }],
          categories: [{ sortkey: '', category: 'Capitals_in_Europe' }, { sortkey: '', category: 'Hidden', hidden: true }],
          modulestyles: ['ext.cite.styles'], properties: { wikibase_item: 'Q90' },
        },
      };
    },
  });
  const r = await readerPage(en, 'en.wikipedia.org', 'Paree', { dbOf });
  assert.equal(r.title, 'Paris');
  assert.equal(r.redirectedFrom, 'Paree');
  assert.equal(r.revid, 77);
  assert.equal(r.item, 'Q90');
  assert.ok(r.html.includes('/read/en.wikipedia.org/France'));
  assert.equal(r.langlinks[0].host, 'bn.wikipedia.org');
  assert.equal(r.langlinks[0].href, '/read/bn.wikipedia.org/%E0%A6%AA%E0%A7%8D%E0%A6%AF%E0%A6%BE%E0%A6%B0%E0%A6%BF%E0%A6%B8');
  assert.deepEqual(r.categories.map((c) => [c.title, c.hidden]), [['Category:Capitals in Europe', false], ['Category:Hidden', true]]);
  assert.ok(r.styles.includes('ext.cite.styles'));
  assert.equal(r.dir, 'ltr');
});

test('readerPage with no title opens the main page', async () => {
  stub = stubFetch({
    [API]: (p) => (p.get('meta') === 'siteinfo'
      ? { query: { general: { mainpage: 'Main Page' } } }
      : { parse: { title: p.get('page'), revid: 1, text: '<div class="mw-content-ltr mw-parser-output"></div>' } }),
  });
  const r = await readerPage(en, 'en.wikipedia.org', '', { dbOf });
  assert.equal(r.title, 'Main Page');
  assert.equal(r.mainpage, true);
});

test('readerHistory gives size changes and a continue key', async () => {
  stub = stubFetch({
    [API]: () => ({
      query: { pages: [{ title: 'Paris', revisions: [
        { revid: 3, parentid: 2, user: 'A', timestamp: '2026-01-03T00:00:00Z', comment: 'c', size: 130 },
        { revid: 2, parentid: 1, user: 'B', timestamp: '2026-01-02T00:00:00Z', comment: '', size: 100, minor: true },
        { revid: 1, parentid: 0, user: 'C', timestamp: '2026-01-01T00:00:00Z', comment: '', size: 90 },
      ] }] },
    }),
  });
  const r = await readerHistory(en, 'Paris', undefined, 2);
  assert.deepEqual(r.revs.map((x) => x.delta), [30, 10]);
  assert.equal(r.revs[1].minor, true);
  assert.equal(r.cont, '20260101000000|1');
});

test('readerDiff finds the parent when only one revision is given', async () => {
  stub = stubFetch({
    [API]: (p) => {
      if (p.get('action') === 'query') return { query: { pages: [{ revisions: [{ revid: 9, parentid: 8 }] }] } };
      assert.equal(p.get('fromrev'), '8');
      assert.equal(p.get('torev'), '9');
      return { compare: { fromrevid: 8, torevid: 9, totitle: 'Paris', touser: 'A', fromuser: 'B', body: '<tr><td>x</td></tr>', tosize: 5, fromsize: 4 } };
    },
  });
  const d = await readerDiff(en, 'en.wikipedia.org', 9);
  assert.equal(d.title, 'Paris');
  assert.equal(d.from?.revid, 8);
  assert.equal(d.to.user, 'A');
  assert.ok(d.html.includes('<tr>'));
});

test('readerSearch links results into the reader', async () => {
  stub = stubFetch({ [API]: () => ({ query: { search: [{ title: 'Paris Hilton', snippet: '<span class="searchmatch">Paris</span>' }] } }) });
  const r = await readerSearch(en, 'en.wikipedia.org', 'paris');
  assert.equal(r[0].href, '/read/en.wikipedia.org/Paris_Hilton');
});
