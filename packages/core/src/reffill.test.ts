import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyRefs, buildCite, findBareRefs, findCiteTemplates, mapParams, proposeRefs, type CiteTemplate, type CiteTemplates } from './reffill';
import { bn, en, stubFetch, wikidataHandler, wikiHandler } from './test/fake';

test('finds bare and bracketed URL references, not filled ones or comments', () => {
  const text = 'A<ref>http://a.example/x.</ref> B<ref name="n">[https://b.example/y Some title]</ref> C<ref>{{Cite web|url=http://c}}</ref><!-- <ref>http://d.example</ref> --><ref name=z/>';
  const refs = findBareRefs(text);
  assert.deepEqual(refs.map((r) => [r.url, r.label, r.open]), [['http://a.example/x', '', '<ref>'], ['https://b.example/y', 'Some title', '<ref name="n">']]);
  assert.equal(text.slice(refs[1].start, refs[1].end), refs[1].raw);
});

test('maps TemplateData parameters through aliases', () => {
  const td = { params: { 'ইউআরএল': { aliases: ['url'] }, 'শিরোনাম': { aliases: ['title'] }, accessdate: {}, 'শেষাংশ': { aliases: ['last', 'last1'] }, 'শেষাংশ২': { aliases: ['last2'] } } };
  const m = mapParams(td);
  assert.equal(m.url, 'ইউআরএল');
  assert.equal(m.title, 'শিরোনাম');
  assert.equal(m['access-date'], 'accessdate');
  assert.equal(m.last, 'শেষাংশ');
  assert.equal(m.last2, 'শেষাংশ২');
  assert.equal(m.date, undefined);
});

const web: CiteTemplate = { kind: 'web', name: 'ওয়েব উদ্ধৃতি', found: true, params: { url: 'ইউআরএল', title: 'শিরোনাম', last: 'শেষাংশ', last2: 'শেষাংশ২' } };

test('builds a cite template with local names, English fallback and escaping', () => {
  const c = { itemType: 'webpage', title: 'A | B [x]', url: 'https://e.x/1', websiteTitle: 'Site', date: '2020-01-02', author: [['Ann', 'Lee'], ['Bo', 'Ray'], ['', 'Org']], language: 'en' };
  const out = buildCite(c, web, 'https://e.x/1', { accessDate: '2026-12-21' });
  assert.equal(out, '{{ওয়েব উদ্ধৃতি |ইউআরএল=https://e.x/1 |শিরোনাম=A &#124; B &#91;x&#93; |শেষাংশ=Lee |first=Ann |শেষাংশ২=Ray |first2=Bo |author3=Org |date=2020-01-02 |website=Site |language=en |access-date=2026-12-21}}');
  assert.equal(buildCite({ title: '' }, web, 'u', { accessDate: null }), null);
});

test('applies chosen replacements to every identical reference', () => {
  const r = applyRefs('<ref>http://a</ref> x <ref>http://a</ref> <ref>http://b</ref>', [{ raw: '<ref>http://a</ref>', replacement: '<ref>{{C}}</ref>' }, { raw: 'missing', replacement: 'y' }]);
  assert.equal(r.text, '<ref>{{C}}</ref> x <ref>{{C}}</ref> <ref>http://b</ref>');
  assert.equal(r.applied, 1);
});

test('finds local cite templates and proposes replacements from Citoid', async () => {
  const templates: CiteTemplates = { templates: { web, news: { kind: 'news', name: 'Cite news', found: false, params: {} }, journal: { kind: 'journal', name: 'Cite journal', found: false, params: {} }, book: { kind: 'book', name: 'Cite book', found: false, params: {} } } };
  const f = stubFetch({
    '*': () => new Response('{}', { status: 500 }),
    'https://bn.wikipedia.org/api/rest_v1/data/citation/mediawiki/http%3A%2F%2Fnews.example%2F1': () => [{ itemType: 'newspaperArticle', title: 'News', url: 'http://news.example/1', publicationTitle: 'Daily' }],
    'https://bn.wikipedia.org/api/rest_v1/data/citation/mediawiki/http%3A%2F%2Fgone.example': () => new Response('{"Error":"x"}', { status: 404 }),
  });
  try {
    const r = await proposeRefs(bn, 'a<ref>http://news.example/1</ref>b<ref>http://gone.example</ref>', templates, { accessDate: null });
    assert.equal(r[0].replacement, '<ref>{{ওয়েব উদ্ধৃতি |ইউআরএল=http://news.example/1 |শিরোনাম=News |website=Daily}}</ref>');
    assert.equal(r[0].template, 'ওয়েব উদ্ধৃতি');
    assert.equal(r[1].replacement, null);
    assert.ok(r[1].error);
  } finally {
    f.restore();
  }

  const g = stubFetch({
    [en.api]: wikiHandler(en, { 'Template:Cite web': { qid: 'Q1' }, 'Template:Cite news': { qid: 'Q2' } }),
    'https://www.wikidata.org/w/api.php': wikidataHandler({ Q1: { bnwiki: 'টেমপ্লেট:ওয়েব উদ্ধৃতি' }, Q2: {} }),
    [bn.api]: (p) => {
      assert.equal(p.get('action'), 'templatedata');
      return { pages: { '7': { title: 'টেমপ্লেট:ওয়েব উদ্ধৃতি', params: { 'ইউআরএল': { aliases: ['url'] } } } } };
    },
  });
  try {
    const t = await findCiteTemplates(en, bn);
    assert.equal(t.templates.web.name, 'ওয়েব উদ্ধৃতি');
    assert.equal(t.templates.web.params.url, 'ইউআরএল');
    assert.equal(t.templates.news.found, false);
    assert.equal(t.templates.news.name, 'Cite news');
  } finally {
    g.restore();
  }
});
