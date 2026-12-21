import { SITE_NAME } from '@wi/shared';
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { parseSiteConfig, readSiteConfig, SITE_CONFIG_PAGE } from './siteconfig';
import { pageChanged } from './cache';
import { makeSite, stubFetch } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

const site = makeSite({ dbname: 'xxwiki', lang: 'xx', host: 'xx.example.org', ns: [[8, 'MediaWiki', 'MediaWiki']] });
const other = makeSite({ dbname: 'yywiki', lang: 'yy', host: 'yy.example.org', ns: [] });

const page = (content: string, revid = 7) => ({ query: { pages: [{ title: SITE_CONFIG_PAGE, ns: 8, revisions: [{ revid, slots: { main: { content } } }] }] } });

test('parseSiteConfig keeps string lists, trims, drops duplicates and reports problems', () => {
  const { config, warnings } = parseSiteConfig(JSON.stringify({
    stubTemplates: ['Stub', ' Stub ', 'Geo_stub', ''],
    redlinkTemplates: 'Ill',
    welcomeTemplates: ['Welcome', 3],
    disabledTools: ['Importer', 'importer', 'kitcat'],
    belowCategories: ['Navbox'],
    other: true,
  }));
  assert.deepEqual(config.stubTemplates, ['Stub', 'Geo stub']);
  assert.deepEqual(config.redlinkTemplates, []);
  assert.deepEqual(config.welcomeTemplates, ['Welcome']);
  assert.deepEqual(config.disabledTools, ['importer', 'kitcat']);
  assert.deepEqual(config.belowCategories, ['Navbox']);
  assert.equal(warnings.length, 3);
  assert.ok(warnings.some((w) => w.includes('"other"')));
  assert.ok(warnings.some((w) => w.includes('"redlinkTemplates"')));
});

test('parseSiteConfig rejects bad JSON and non-objects', () => {
  assert.match(parseSiteConfig('{nope').warnings[0], /not valid JSON/);
  assert.match(parseSiteConfig('[1]').warnings[0], /JSON object/);
  assert.deepEqual(parseSiteConfig('[1]').config.disabledTools, []);
});

test('readSiteConfig reads the page once, caches it and drops the cache when the page is saved', async () => {
  let calls = 0;
  stub = stubFetch({
    [site.api]: (p) => {
      calls++;
      assert.equal(p.get('titles'), SITE_CONFIG_PAGE);
      return page(JSON.stringify({ disabledTools: ['importer'], belowCategories: ['Navbox'] }), calls);
    },
  });
  const a = await readSiteConfig(site);
  assert.equal(a.exists, true);
  assert.equal(a.revid, 1);
  assert.deepEqual(a.config.disabledTools, ['importer']);
  await readSiteConfig(site);
  assert.equal(calls, 1);
  pageChanged(site.api, `MediaWiki:${SITE_NAME}.json`);
  const b = await readSiteConfig(site);
  assert.equal(calls, 2);
  assert.equal(b.revid, 2);
});

test('readSiteConfig gives empty settings when the page is missing', async () => {
  stub = stubFetch({ [other.api]: () => ({ query: { pages: [{ title: SITE_CONFIG_PAGE, ns: 8, missing: true }] } }) });
  const r = await readSiteConfig(other);
  assert.equal(r.exists, false);
  assert.deepEqual(r.config, { stubTemplates: [], redlinkTemplates: [], welcomeTemplates: [], disabledTools: [], belowCategories: [] });
  assert.deepEqual(r.warnings, []);
});
