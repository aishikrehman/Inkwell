import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { checkItem, findLanglinks, moveSitelink, pageStatus, planStrip, stripLanglinks } from './sitelinks';
import { config } from './config';
import { bn as baseBn, stubFetch } from './test/fake';
import type { Token } from './auth';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

const bn = { ...baseBn, interwiki: baseBn.interwiki.map((i) => (i.prefix === 'de' ? { ...i, language: true } : i)) };
const token: Token = { v: 2, accessToken: 'x', refreshToken: null, expiresAt: 0 };

const matrix = {
  sitematrix: {
    count: 3,
    0: { code: 'en', localname: 'English', site: [{ url: 'https://en.wikipedia.org', dbname: 'enwiki', code: 'wiki', sitename: 'Wikipedia' }] },
    1: { code: 'bn', localname: 'বাংলা', site: [{ url: 'https://bn.wikipedia.org', dbname: 'bnwiki', code: 'wiki', sitename: 'উইকিপিডিয়া' }] },
    2: { code: 'de', localname: 'Deutsch', site: [{ url: 'https://de.wikipedia.org', dbname: 'dewiki', code: 'wiki', sitename: 'Wikipedia' }] },
    specials: [],
  },
};

const lv = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([language, value]) => [language, { language, value }]));

const langMap = new Map([['en', 'enwiki'], ['de', 'dewiki']]);

test('findLanglinks skips inline, comment and unknown prefixes', () => {
  const text = 'See [[:en:Paris]].\n<!-- [[de:X]] -->\n[[commons:Y]]\n[[en:Paris]]\n[[de: Berlin ]]';
  const r = findLanglinks(text, new Set(langMap.keys()));
  assert.deepEqual(r.map((x) => `${x.prefix}:${x.title}`), ['en:Paris', 'de:Berlin']);
});

test('stripLanglinks removes covered links only and their empty lines', () => {
  const text = 'Body.\n\n[[Category:X]]\n\n[[en:Paris]]\n[[de:Paris (Stadt)]]\n';
  const tight = stripLanglinks(text, langMap, { enwiki: 'Paris', dewiki: 'Paris' });
  assert.equal(tight.text, 'Body.\n\n[[Category:X]]\n\n[[de:Paris (Stadt)]]\n');
  assert.deepEqual(tight.removed.map((r) => r.prefix), ['en']);
  assert.deepEqual(tight.kept.map((r) => [r.prefix, r.differs]), [['de', true]]);
  const loose = stripLanglinks(text, langMap, { enwiki: 'Paris', dewiki: 'Paris' }, true);
  assert.equal(loose.text, 'Body.\n\n[[Category:X]]\n');
  const none = stripLanglinks(text, langMap, {});
  assert.equal(none.text, text);
  assert.equal(none.kept.length, 2);
});

function stubAll(extra: Record<string, (p: URLSearchParams) => unknown> = {}) {
  stub = stubFetch({
    [config.matrixApi]: () => matrix,
    [bn.api]: (p) => {
      if (extra.bn) return extra.bn(p);
      throw new Error(`Unexpected ${p}`);
    },
    [config.wikidataApi]: (p) => {
      if (p.get('action') === 'query') return { query: { tokens: { csrftoken: 't' } } };
      return extra.wd(p);
    },
    'https://en.wikipedia.org/w/api.php': (p) => extra.en(p),
    'https://de.wikipedia.org/w/api.php': (p) => extra.de(p),
  });
  return stub;
}

test('pageStatus finds candidates from langlinks and search', async () => {
  stubAll({
    bn: (p) => {
      assert.equal(p.get('prop'), 'info|pageprops|langlinks');
      return {
        query: {
          normalized: [{ from: 'ঢাকা_শহর', to: 'ঢাকা শহর' }],
          pages: [
            { title: 'ঢাকা শহর', ns: 0, langlinks: [{ lang: 'en', title: 'Dhaka' }, { lang: 'de', title: 'Dhaka' }, { lang: 'xx', title: 'Q' }] },
            { title: 'ঢাকা', ns: 0, pageprops: { wikibase_item: 'Q1354' } },
            { title: 'নেই', ns: 0, missing: true },
          ],
        },
      };
    },
    wd: (p) => {
      const a = p.get('action');
      if (a === 'wbgetentities' && p.get('sites')) {
        const site = p.get('sites')!;
        return { entities: { Q1354: { id: 'Q1354', sitelinks: { [site]: { site, title: 'Dhaka' } } } } };
      }
      if (a === 'wbsearchentities') return { search: [{ id: 'Q1354' }, { id: 'Q777' }] };
      if (a === 'wbgetentities') {
        return { entities: {
          Q1354: { id: 'Q1354', labels: lv({ bn: 'ঢাকা', en: 'Dhaka' }), descriptions: lv({ en: 'capital' }), sitelinks: { bnwiki: { site: 'bnwiki', title: 'ঢাকা' } } },
          Q777: { id: 'Q777', labels: lv({ en: 'Other' }), descriptions: {}, sitelinks: {} },
        } };
      }
      throw new Error(`Unexpected ${p}`);
    },
  });
  const r = await pageStatus(bn, ['ঢাকা_শহর', 'ঢাকা', 'নেই']);
  assert.deepEqual(r.map((x) => [x.input, x.title, x.exists, x.qid]), [['ঢাকা_শহর', 'ঢাকা শহর', true, null], ['ঢাকা', 'ঢাকা', true, 'Q1354'], ['নেই', 'নেই', false, null]]);
  assert.equal(r[1].label, 'ঢাকা');
  const c = r[0].candidates;
  assert.deepEqual(c.map((x) => [x.qid, x.langlinks, x.via.join('+'), x.linkedTitle]), [['Q1354', 2, 'langlinks+search', 'ঢাকা'], ['Q777', 0, 'search', null]]);
  assert.deepEqual(r[0].langlinks.map((l) => l.site), ['enwiki', 'dewiki', null]);
});

test('moveSitelink removes then adds, and restores on failure', async () => {
  const posts: string[] = [];
  let fail = false;
  stubAll({
    wd: (p) => {
      if (p.get('action') === 'wbgetentities') return { entities: { Q1: { id: 'Q1', labels: {}, descriptions: {}, sitelinks: { bnwiki: { site: 'bnwiki', title: 'ক' } } } } };
      posts.push(`${p.get('id')}=${p.get('linktitle')}`);
      if (fail && p.get('id') === 'Q2') return { error: { code: 'failed', info: 'nope' } };
      return { success: 1, entity: { id: p.get('id'), lastrevid: 5 } };
    },
  });
  const r = await moveSitelink(token, bn, 'ক', 'Q1', 'Q2');
  assert.deepEqual(r, { removedRevid: 5, revid: 5 });
  assert.deepEqual(posts, ['Q1=', 'Q2=ক']);
  posts.length = 0;
  fail = true;
  await assert.rejects(moveSitelink(token, bn, 'ক', 'Q1', 'Q2'));
  assert.deepEqual(posts, ['Q1=', 'Q2=ক', 'Q1=ক']);
  await assert.rejects(moveSitelink(token, bn, 'খ', 'Q1', 'Q2'), /not linked/);
});

test('planStrip uses the item sitelinks', async () => {
  stubAll({
    bn: () => ({ query: { pages: [{ title: 'ক', ns: 0, pageprops: { wikibase_item: 'Q1' }, revisions: [{ revid: 9, slots: { main: { content: 'Text\n[[en:K]]\n[[de:K]]\n' } } }] }] } }),
    wd: () => ({ entities: { Q1: { id: 'Q1', sitelinks: { enwiki: { site: 'enwiki', title: 'K' }, bnwiki: { site: 'bnwiki', title: 'ক' } } } } }),
  });
  const r = await planStrip(bn, 'ক');
  assert.equal(r.text, 'Text\n[[de:K]]\n');
  assert.equal(r.revid, 9);
  assert.deepEqual(r.kept.map((k) => k.covered), [false]);
});

test('checkItem reports redirects, missing pages and disambiguation mismatches', async () => {
  stubAll({
    wd: () => ({ entities: { Q5: { id: 'Q5', labels: lv({ en: 'X' }), descriptions: {}, claims: {}, sitelinks: { enwiki: { site: 'enwiki', title: 'A' }, dewiki: { site: 'dewiki', title: 'B' }, bnwiki: { site: 'bnwiki', title: 'গ' }, zzwiki: { site: 'zzwiki', title: 'Z' } } } } }),
    en: () => ({ query: { redirects: [{ from: 'A', to: 'A2' }], pages: [{ title: 'A2', ns: 0 }] } }),
    de: () => ({ query: { pages: [{ title: 'B', ns: 0, pageprops: { disambiguation: '', wikibase_item: 'Q5' } }] } }),
    bn: () => ({ query: { pages: [{ title: 'গ', ns: 0, missing: true }] } }),
  });
  const r = await checkItem('Q5', 'en');
  const by = Object.fromEntries(r.links.map((l) => [l.site, l.state]));
  assert.deepEqual(by, { enwiki: 'redirect', dewiki: 'disambig', bnwiki: 'missing', zzwiki: 'unknownwiki' });
  assert.equal(r.links.find((l) => l.site === 'enwiki')!.target, 'A2');
});
