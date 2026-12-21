import { SITE_NAME } from '@wi/shared';
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { blocking, checkMerge, defaultKeep, ignoreList, mergeItems, normQid, parsePairs } from './wdmerge';
import { config } from './config';
import { stubFetch } from './test/fake';
import type { Token } from './auth';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

const token: Token = { v: 2, accessToken: 'x', refreshToken: null, expiresAt: 0 };

const lv = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([language, value]) => [language, { language, value }]));
const sl = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([site, title]) => [site, { site, title }]));
const claim = (prop: string, id: string) => ({ mainsnak: { property: prop, datavalue: { type: 'wikibase-entityid', value: { id } } } });

const entities: Record<string, any> = {
  Q10: {
    id: 'Q10', lastrevid: 100, labels: lv({ en: 'Dhaka', bn: 'ঢাকা', fr: 'Dacca' }), descriptions: lv({ en: 'capital of Bangladesh', de: 'Hauptstadt' }),
    aliases: { en: [{ language: 'en', value: 'Dacca' }] }, sitelinks: sl({ enwiki: 'Dhaka', bnwiki: 'ঢাকা', dewiki: 'Dhaka' }),
    claims: { P31: [claim('P31', 'Q5119')], P460: [claim('P460', 'Q20')] },
  },
  Q20: {
    id: 'Q20', lastrevid: 200, labels: lv({ en: 'Dhaka city' }), descriptions: lv({ en: 'city in Bangladesh', de: 'Hauptstadt' }),
    sitelinks: sl({ enwiki: 'Dhaka City', dewiki: 'Dhaka', frwiki: 'Dacca' }), claims: {},
  },
};

function stubWd(onPost?: (p: URLSearchParams) => unknown) {
  stub = stubFetch({
    [config.wikidataApi]: (p) => {
      const a = p.get('action');
      if (a === 'wbgetentities') {
        const out: Record<string, unknown> = {};
        for (const id of p.get('ids')!.split('|')) out[id] = entities[id] || { id, missing: '' };
        return { entities: out };
      }
      if (a === 'query') return { query: { tokens: { csrftoken: 'tok+\\' } } };
      if (onPost) return onPost(p);
      throw new Error(`Unexpected ${p}`);
    },
  });
  return stub;
}

test('parsePairs reads two ids per line and drops repeats', () => {
  const r = parsePairs('Q1 Q2\nq3, https://www.wikidata.org/wiki/Q4\nQ2 Q1\nQ5\nQ6 Q6\n');
  assert.deepEqual(r.pairs, [['Q1', 'Q2'], ['Q3', 'Q4']]);
  assert.deepEqual(r.bad, ['Q5', 'Q6 Q6']);
});

test('normQid and defaultKeep', () => {
  assert.equal(normQid(' q42 '), 'Q42');
  assert.equal(normQid('https://www.wikidata.org/wiki/Q7'), 'Q7');
  assert.equal(normQid('P31'), null);
  assert.equal(defaultKeep('Q200', 'Q30'), 'Q30');
});

test('checkMerge finds conflicts and links between the items', async () => {
  stubWd();
  const c = await checkMerge('Q20', 'Q10', 'bn');
  assert.equal(c.keep, 'Q10');
  assert.deepEqual(c.sitelinkConflicts, [{ site: 'enwiki', a: 'Dhaka City', b: 'Dhaka' }]);
  assert.deepEqual(c.sharedSitelinks, ['dewiki']);
  assert.deepEqual(c.descriptionConflicts, [{ lang: 'en', a: 'city in Bangladesh', b: 'capital of Bangladesh' }]);
  assert.deepEqual(c.bLinksA, ['P460']);
  assert.deepEqual(c.aLinksB, []);
  assert.deepEqual(c.b.labels, { bn: 'ঢাকা', en: 'Dhaka' });
  assert.equal(c.b.labelCount, 3);
  assert.equal(c.b.statements, 2);
  assert.deepEqual(c.problems, ['linked', 'sitelinks', 'descriptions']);
  assert.deepEqual(blocking(c, { ignoreDescriptions: true }), ['linked', 'sitelinks']);
});

test('checkMerge flags missing items', async () => {
  stubWd();
  const c = await checkMerge('Q10', 'Q999', 'en');
  assert.ok(c.b.missing);
  assert.ok(c.problems.includes('missing'));
});

test('mergeItems posts wbmergeitems with ignoreconflicts and adds a redirect when needed', async () => {
  const posts: URLSearchParams[] = [];
  stubWd((p) => {
    posts.push(p);
    if (p.get('action') === 'wbmergeitems') return { success: 1, redirected: 0, from: { id: 'Q20', lastrevid: 201 }, to: { id: 'Q10', lastrevid: 101 } };
    if (p.get('action') === 'wbcreateredirect') return { success: 1 };
    throw new Error('unexpected');
  });
  assert.equal(ignoreList({ ignoreDescriptions: true }), 'description');
  const r = await mergeItems(token, 'Q20', 'Q10', { ignoreDescriptions: true, redirect: true, summary: `dup · ${SITE_NAME}` });
  assert.deepEqual(r, { from: 'Q20', to: 'Q10', redirected: true, revid: 101 });
  assert.equal(posts[0].get('fromid'), 'Q20');
  assert.equal(posts[0].get('toid'), 'Q10');
  assert.equal(posts[0].get('ignoreconflicts'), 'description');
  assert.equal(posts[0].get('token'), 'tok+\\');
  assert.equal(posts[1].get('action'), 'wbcreateredirect');
  await assert.rejects(mergeItems(token, 'Q1', 'Q1'));
});
