import { SITE_NAME } from '@wi/shared';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareTexts, loadForEdit, pageItem, saveEdit, suggestTitles } from './wikiedit';
import { editTextCategories, textCategories, textDisambigLinks, toolSummary, withSuffix } from './edittext';
import { WikiError } from './http';
import { bn, en, stubFetch } from './test/fake';

const token = { v: 2 as const, accessToken: 'x', refreshToken: null, expiresAt: 0 };

test('loads an existing page with timestamps, item and direction', async () => {
  const f = stubFetch({
    [en.api]: () => ({
      curtimestamp: '2026-12-21T10:00:00Z',
      query: {
        general: { lang: 'en', rtl: false },
        pages: [{ pageid: 1, ns: 0, title: 'Paris', contentmodel: 'wikitext', protection: [{ type: 'edit', level: 'autoconfirmed' }, { type: 'move', level: 'sysop' }], pageprops: { wikibase_item: 'Q90' }, revisions: [{ revid: 5, timestamp: '2026-12-01T00:00:00Z', slots: { main: { content: 'Text' } } }] }],
      },
    }),
  });
  try {
    const p = await loadForEdit(en, 'paris');
    assert.deepEqual([p.title, p.exists, p.text, p.revid, p.timestamp, p.starttimestamp, p.qid, p.rtl], ['Paris', true, 'Text', 5, '2026-12-01T00:00:00Z', '2026-12-21T10:00:00Z', 'Q90', false]);
    assert.deepEqual(p.protection, [{ type: 'edit', level: 'autoconfirmed' }]);
    assert.equal(f.calls[0].params.get('curtimestamp'), '1');
  } finally {
    f.restore();
  }
});

test('a missing page loads as a new page; an RTL wiki is reported', async () => {
  const f = stubFetch({ [en.api]: () => ({ curtimestamp: 'now', query: { general: { lang: 'he', rtl: true }, pages: [{ ns: 0, title: 'New', missing: true }] } }) });
  try {
    const p = await loadForEdit(en, 'New');
    assert.deepEqual([p.exists, p.text, p.revid, p.timestamp, p.rtl, p.lang], [false, '', 0, null, true, 'he']);
  } finally {
    f.restore();
  }
});

test('title suggestions come from opensearch', async () => {
  const f = stubFetch({ [en.api]: (p) => (p.get('action') === 'opensearch' ? ['Par', ['Paris', 'Parma'], [], []] : {}) });
  try {
    assert.deepEqual(await suggestTitles(en, 'Par'), ['Paris', 'Parma']);
    assert.deepEqual(await suggestTitles(en, '  '), []);
  } finally {
    f.restore();
  }
});

test('saves with conflict timestamps and maps an edit conflict to a WikiError', async () => {
  let conflict = false;
  const f = stubFetch({
    [en.api]: (p) => {
      if (p.get('meta') === 'tokens') return { query: { tokens: { csrftoken: 'tok' } } };
      if (conflict) return { error: { code: 'editconflict', info: 'Edit conflict.' } };
      return { edit: { result: 'Success', title: 'Paris', newrevid: 9, newtimestamp: 't2' } };
    },
  });
  try {
    const r = await saveEdit(en, token, { title: 'Paris', text: 'x', summary: 's', minor: true, watch: 'watch', baseRevid: 5, basetimestamp: 't0', starttimestamp: 't1' });
    assert.deepEqual(r, { revid: 9, nochange: false, title: 'Paris', timestamp: 't2' });
    const sent = f.calls.find((c) => c.params.get('action') === 'edit')!.params;
    assert.deepEqual([sent.get('basetimestamp'), sent.get('starttimestamp'), sent.get('watchlist'), sent.get('minor'), sent.get('nocreate'), sent.get('createonly')], ['t0', 't1', 'watch', '1', '1', null]);
    await saveEdit(en, token, { title: 'New', text: 'x', summary: 's', isNew: true, starttimestamp: 't1' });
    const created = f.calls.filter((c) => c.params.get('action') === 'edit')[1].params;
    assert.deepEqual([created.get('createonly'), created.get('nocreate'), created.get('basetimestamp')], ['1', null, null]);
    conflict = true;
    await assert.rejects(saveEdit(en, token, { title: 'Paris', text: 'x', summary: 's' }), (e: unknown) => e instanceof WikiError && e.code === 'editconflict');
  } finally {
    f.restore();
  }
});

test('compares against a revision or against given text', async () => {
  const f = stubFetch({ [en.api]: () => ({ compare: { body: '<tr></tr>' } }) });
  try {
    assert.equal(await compareTexts(en, 'Paris', { revid: 5 }, 'new'), '<tr></tr>');
    assert.equal(f.calls[0].params.get('fromrev'), '5');
    assert.equal(f.calls[0].params.get('totext-main'), 'new');
    await compareTexts(en, 'Paris', { text: 'old' }, 'new');
    assert.equal(f.calls[1].params.get('fromtext-main'), 'old');
    assert.equal(f.calls[1].params.get('fromrev'), null);
  } finally {
    f.restore();
  }
});

test('lists categories in the text with status and DEFAULTSORT, and edits them', async () => {
  const f = stubFetch({
    [bn.api]: (p) => {
      if (p.get('siprop') === 'magicwords') return { query: { magicwords: [{ name: 'defaultsort', aliases: ['DEFAULTSORT:', 'পূর্বনির্ধারিত বাছাই:'], 'case-sensitive': true }] } };
      const titles = (p.get('titles') || '').split('|');
      if (p.get('list') === 'allpages' || p.get('action') === 'opensearch') return {};
      if (p.get('prop') === 'revisions|info') return { query: { pages: titles.map((t) => (t.endsWith('লাল') ? { title: t, missing: true } : { title: t, revisions: [{ slots: { main: { content: '' } } }] })) } };
      if (p.get('prop') === 'templates' || p.get('list') === 'backlinks' || p.get('generator')) return { query: { pages: [] } };
      return { query: { pages: titles.map((t) => (t.endsWith('লাল') ? { title: t, missing: true } : { title: t })) } };
    },
    [en.api]: () => ({ query: { pages: [] } }),
    'https://www.wikidata.org/w/api.php': () => ({ entities: {} }),
    '*': () => ({ query: { pages: [] } }),
  });
  try {
    const text = 'Body\n{{DEFAULTSORT:খ}}\n[[বিষয়শ্রেণী:ক]]\n[[Category:লাল|x]]\n[[বিষয়শ্রেণী:ক]]';
    const r = await textCategories(bn, text);
    assert.equal(r.prefix, 'বিষয়শ্রেণী');
    assert.equal(r.defaultsort, 'খ');
    assert.deepEqual(r.categories.map((c) => [c.name, c.sortkey, c.exists]), [['ক', null, true], ['লাল', 'x', false]]);
    const e = await editTextCategories(bn, 'পাতা', text, [{ op: 'add', name: 'গ' }, { op: 'remove', name: 'নেই' }], { removeRed: true });
    assert.ok(e.text.includes('[[বিষয়শ্রেণী:গ]]'));
    assert.ok(!e.text.includes('লাল'));
    assert.deepEqual(e.red, ['লাল']);
    assert.equal(e.skipped.length, 1);
    const plain = await editTextCategories(bn, 'পাতা', 'x', [{ op: 'add', name: 'ঘ' }], null);
    assert.equal(plain.text, 'x\n\n[[বিষয়শ্রেণী:ঘ]]');
  } finally {
    f.restore();
  }
});

test('finds links to disambiguation pages in unsaved text, through redirects', async () => {
  const f = stubFetch({
    [en.api]: (p) => {
      assert.equal(p.get('prop'), 'pageprops');
      return {
        query: {
          normalized: [{ from: 'merc', to: 'Merc' }],
          redirects: [{ from: 'Merc', to: 'Mercury' }],
          pages: [{ title: 'Mercury', pageprops: { disambiguation: '' } }, { title: 'Venus' }],
        },
      };
    },
  });
  try {
    const r = await textDisambigLinks(en, 'See [[Mercury]], [[merc|M]] and [[Venus]]. <!-- [[Mercury]] -->');
    assert.deepEqual(r.links.map((l) => [l.raw, l.dab]), [['[[Mercury]]', 'Mercury'], ['[[merc|M]]', 'Mercury']]);
    assert.deepEqual(r.dabs, ['Mercury']);
  } finally {
    f.restore();
  }
});

test('reads the item and sitelinks of a page', async () => {
  const f = stubFetch({
    [bn.api]: () => ({ query: { pages: [{ title: 'প্যারিস', pageprops: { wikibase_item: 'Q90' } }] } }),
    'https://www.wikidata.org/w/api.php': () => ({ entities: { Q90: { labels: { bn: { value: 'প্যারিস' } }, descriptions: {}, sitelinks: { enwiki: { site: 'enwiki', title: 'Paris', url: 'https://en.wikipedia.org/wiki/Paris' }, bnwiki: { site: 'bnwiki', title: 'প্যারিস' } } } } }),
  });
  try {
    const r = await pageItem(bn, 'প্যারিস');
    assert.equal(r.qid, 'Q90');
    assert.equal(r.label, 'প্যারিস');
    assert.equal(r.description, null);
    assert.deepEqual(r.sitelinks.map((s) => s.site), ['bnwiki', 'enwiki']);
  } finally {
    f.restore();
  }
  const g = stubFetch({ [bn.api]: () => ({ query: { pages: [{ title: 'X' }] } }) });
  try {
    assert.deepEqual(await pageItem(bn, 'X'), { qid: null, label: null, description: null, sitelinks: [] });
  } finally {
    g.restore();
  }
});

test('builds the automatic summary in the wiki language', () => {
  assert.equal(toolSummary('en', { links: 3, catsAdded: 2 }), 'Fixed 3 links; +2 categories');
  assert.equal(toolSummary('en', { tagsAdded: ['Orphan'], rules: ['Dashes'] }), '+{{Orphan}}; rules: Dashes');
  assert.equal(toolSummary('bn', { links: 1 }), '1টি সংযোগ ঠিক করা হয়েছে');
  assert.equal(toolSummary('xx', {}), '');
  assert.equal(withSuffix('Hi'), `Hi · ${SITE_NAME}`);
  assert.equal(withSuffix(`Hi · ${SITE_NAME}`), `Hi · ${SITE_NAME}`);
});
