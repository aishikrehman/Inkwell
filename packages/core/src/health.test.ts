import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assessHealth, checkHealth, editorUrl, hasSources, healthScore, languageLinks, proseLength, type HealthFacts } from './health';
import { bn, stubFetch } from './test/fake';

const facts = (o: Partial<HealthFacts>): HealthFacts => ({
  wiki: 'bnwiki', title: 'ক', exists: true, ns: 0, revid: 5, text: '', qid: 'Q1', redirect: false, disambig: false, shortdesc: 'x', usesShortdesc: true,
  links: [], categories: [], backlinks: 3, unlinkedItem: null, fixable: null, ...o,
});

test('measures prose without templates, references, tables and categories', () => {
  const text = "{{Infobox|a={{b}}}}\n'''ঢাকা''' [[বাংলাদেশ|দেশের]] রাজধানী।<ref>{{cite|x}}</ref>\n{| class=wikitable\n|-\n| a\n|}\n== ইতিহাস ==\n[[ফাইল:A.jpg|thumb|ছবি]]\n[[বিষয়শ্রেণী:শহর]]\n[[en:Dhaka]]";
  assert.equal(proseLength(bn, text), [...'ঢাকা দেশের রাজধানী। ইতিহাস'].length);
});

test('finds sources and language links', () => {
  assert.equal(hasSources('a<ref>x</ref>'), true);
  assert.equal(hasSources('a {{sfn|Lee|2001}}'), true);
  assert.equal(hasSources('a <!-- <ref>x</ref> -->'), false);
  assert.deepEqual(languageLinks(bn, '[[en:Dhaka]] [[w:Foo]] [[de:Dhaka|x]]'), [{ prefix: 'en', title: 'Dhaka' }]);
});

test('a healthy article scores 100', () => {
  const r = assessHealth(bn, facts({
    text: `${'ক '.repeat(900)}<ref>x</ref>`,
    links: [{ title: 'খ', ns: 0, missing: false, redirect: false, disambig: false }],
    categories: [{ name: 'বিষয়শ্রেণী:ক', hidden: false, missing: false }],
    fixable: { link: [], category: [], template: [] },
  }));
  assert.deepEqual(r.findings, []);
  assert.equal(r.score, 100);
  assert.ok(r.checked.includes('linkfixer'));
});

test('reports every problem with a fix and a lower score', () => {
  const r = assessHealth(bn, facts({
    text: 'ছোট <ref>http://a.example/x</ref>',
    qid: null,
    shortdesc: null,
    backlinks: 0,
    unlinkedItem: { qid: 'Q42', site: 'enwiki', title: 'Small' },
    links: [
      { title: 'লাল', ns: 0, missing: true, redirect: false, disambig: false },
      { title: 'দ্ব্যর্থ', ns: 0, missing: false, redirect: false, disambig: true },
      { title: 'পুনর্নির্দেশ', ns: 0, missing: false, redirect: true, disambig: false },
    ],
    categories: [{ name: 'বিষয়শ্রেণী:নেই', hidden: false, missing: true }, { name: 'বিষয়শ্রেণী:লুকানো', hidden: true, missing: false }],
    fixable: { link: ['Paris → প্যারিস'], category: [], template: ['Citation needed → তথ্যসূত্র প্রয়োজন'] },
  }));
  const ids = r.findings.map((f) => f.id);
  assert.deepEqual([...ids].sort(), ['bare-refs', 'disambig-links', 'fixable-links', 'fixable-templates', 'no-shortdesc', 'orphan', 'red-categories', 'red-links', 'redirect-links', 'stub', 'uncategorized', 'unlinked-item'].sort());
  assert.equal(r.findings[0].severity, 'medium');
  const byId = Object.fromEntries(r.findings.map((f) => [f.id, f]));
  assert.equal(byId['fixable-links'].fix?.transform, 'linkfixer');
  assert.equal(byId['bare-refs'].fix?.transform, 'reffill');
  assert.equal(byId['redirect-links'].fix?.transform, 'redirects');
  assert.deepEqual(byId['red-categories'].fix?.options, { tidy: { removeRed: true } });
  assert.equal(byId['disambig-links'].fix?.url, editorUrl('bnwiki', 'ক', 'disambig'));
  assert.equal(byId['unlinked-item'].items[0], 'Q42 (enwiki: Small)');
  assert.equal(byId.stub.count, 3);
  assert.equal(r.score, healthScore(r.findings));
  assert.ok(r.score < 30);
});

test('unsourced and dead-end only for articles; shortdesc only where the wiki uses one', () => {
  const art = assessHealth(bn, facts({ text: 'x '.repeat(1000), usesShortdesc: false, shortdesc: null, categories: [{ name: 'বিষয়শ্রেণী:ক', hidden: false, missing: false }] }));
  assert.deepEqual(art.findings.map((f) => f.id).sort(), ['dead-end', 'unsourced']);
  assert.ok(art.notes.length);
  const tpl = assessHealth(bn, facts({ ns: 10, text: 'x', backlinks: null, categories: [{ name: 'বিষয়শ্রেণী:ক', hidden: false, missing: false }] }));
  assert.deepEqual(tpl.findings, []);
  const dab = assessHealth(bn, facts({ disambig: true, text: 'x', links: [{ title: 'ক (১)', ns: 0, missing: false, redirect: false, disambig: true }], categories: [{ name: 'বিষয়শ্রেণী:দ্ব্যর্থতা নিরসন', hidden: false, missing: false }] }));
  assert.deepEqual(dab.findings, []);
});

test('missing pages and redirects stop early', () => {
  const m = assessHealth(bn, facts({ exists: false }));
  assert.deepEqual(m.findings.map((f) => f.id), ['missing']);
  assert.equal(m.score, 0);
  assert.match(m.findings[0].fix!.url, /^\/tool\/importer\?/);
  const r = assessHealth(bn, facts({ redirect: true, text: '#REDIRECT [[খ]]' }));
  assert.deepEqual(r.findings.map((f) => f.id), ['redirect']);
  assert.equal(r.score, 100);
});

test('gathers facts from the wiki API and Wikidata', async () => {
  const text = "'''ক''' [[খ]] [[গ|গা]] [[ঘ]] [[ঙ]] [[en:K]]<ref>http://a.example</ref>\n[[বিষয়শ্রেণী:চ]]";
  const f = stubFetch({
    [bn.api]: (p) => {
      if (p.get('list') === 'backlinks') return { query: { backlinks: [{ title: 'ক' }] } };
      if (p.get('prop') === 'categories') return { query: { pages: [{ title: 'ক', categories: [{ title: 'বিষয়শ্রেণী:চ' }, { title: 'বিষয়শ্রেণী:লুকানো', hidden: true }] }] } };
      if (p.get('prop') === 'revisions|pageprops|info') return { query: { pages: [{ title: 'ক', ns: 0, revisions: [{ revid: 9, slots: { main: { content: text } } }], pageprops: {} }] } };
      if (p.get('prop') === 'pageprops|info') {
        assert.deepEqual(p.get('titles')!.split('|'), ['খ', 'গ', 'ঘ', 'ঙ']);
        return { query: { redirects: [{ from: 'গ', to: 'গগ' }], pages: [{ title: 'খ', ns: 0 }, { title: 'গগ', ns: 0 }, { title: 'ঘ', ns: 0, missing: true }, { title: 'ঙ', ns: 0, pageprops: { disambiguation: '' } }] } };
      }
      if (!p.get('prop')) return { query: { pages: [{ title: 'বিষয়শ্রেণী:চ', ns: 14, missing: true }, { title: 'বিষয়শ্রেণী:লুকানো', ns: 14 }] } };
      throw new Error(`Unexpected ${p}`);
    },
    'https://www.wikidata.org/w/api.php': (p) => {
      if (p.get('titles') === 'Template:Short description') return { entities: { Q5: { id: 'Q5', sitelinks: {} } } };
      assert.equal(p.get('sites'), 'enwiki');
      assert.equal(p.get('titles'), 'K');
      return { entities: { Q7: { id: 'Q7', sitelinks: {} } } };
    },
  });
  try {
    const r = await checkHealth(bn, 'ক');
    const ids = r.findings.map((x) => x.id).sort();
    assert.deepEqual(ids, ['disambig-links', 'orphan', 'red-categories', 'red-links', 'redirect-links', 'stub', 'uncategorized', 'unlinked-item', 'bare-refs'].sort());
    assert.equal(r.revid, 9);
    assert.deepEqual(r.findings.find((x) => x.id === 'redirect-links')!.items, ['গ']);
    assert.equal(r.checked.includes('shortdesc'), true);
    assert.equal(r.checked.includes('linkfixer'), false);
  } finally {
    f.restore();
  }
});
