import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { indexFile, indexStatus, indexTitle, indexWikitext, parseIndexConfig, pdfMetadata, proofreadConfig, FALLBACK_FIELDS } from './wsindex';
import { makeSite, stubFetch } from './test/fake';

const ws = makeSite({ dbname: 'bnwikisource', lang: 'bn', host: 'bn.wikisource.org', ns: [[6, 'চিত্র', 'File', ['File']], [10, 'টেমপ্লেট', 'Template'], [14, 'বিষয়শ্রেণী', 'Category'], [102, 'নির্ঘণ্ট', 'Index'], [104, 'পাতা', 'Page']] });

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

const PRP = { query: { proofreadnamespaces: { index: { id: 102, name: 'নির্ঘণ্ট' }, page: { id: 104, name: 'পাতা' } }, proofreadqualitylevels: [0, 1, 2, 3, 4].map((id) => ({ id, category: `Q${id}` })) } };

test('pdf metadata is flattened', () => {
  const m = pdfMetadata([{ name: 'Title', value: 'Gitanjali' }, { name: 'Pages', value: 3 }, { name: 'mergedMetadata', value: [{ name: 'Author', value: 'Tagore' }, { name: 'Title', value: 'Other' }] }]);
  assert.deepEqual(m, { Title: 'Gitanjali', Pages: '3', Author: 'Tagore' });
});

test('index config fields come from the JSON page', () => {
  const fields = parseIndexConfig(JSON.stringify({ Title: { label: 'শিরোনাম', type: 'string', header: true }, Progress: { label: 'অবস্থা', values: { C: 'প্রুফরিড', T: 'শেষ' }, default: 'C' }, Css: { hidden: true } }));
  assert.deepEqual(fields.map((f) => [f.key, f.label, f.type, f.default]), [['Title', 'শিরোনাম', 'string', ''], ['Progress', 'অবস্থা', 'select', 'C']]);
  assert.deepEqual(fields[1].values, [{ value: 'C', label: 'প্রুফরিড' }, { value: 'T', label: 'শেষ' }]);
  assert.deepEqual(parseIndexConfig('not json'), []);
});

test('index wikitext keeps field order', () => {
  const text = indexWikitext(FALLBACK_FIELDS.slice(0, 2), { Author: 'রবীন্দ্রনাথ ঠাকুর', Title: 'গীতাঞ্জলি', Pages: '<pagelist />' });
  assert.equal(text, '{{:MediaWiki:Proofreadpage_index_template\n|Title=গীতাঞ্জলি\n|Author=রবীন্দ্রনাথ ঠাকুর\n|Pages=<pagelist />\n}}');
  assert.equal(indexTitle({ indexPrefix: 'নির্ঘণ্ট' }, 'চিত্র:বই.pdf'), 'নির্ঘণ্ট:বই.pdf');
});

test('proofread config falls back to the minimal field set', async () => {
  stub = stubFetch({
    [ws.api]: (p) => {
      if (p.get('meta') === 'proofreadinfo') return PRP;
      if (p.get('prop')?.startsWith('revisions')) return { query: { pages: [{ title: p.get('titles'), missing: true }] } };
      throw new Error(`Unexpected ${p}`);
    },
  });
  const cfg = await proofreadConfig(ws);
  assert.equal(cfg.indexPrefix, 'নির্ঘণ্ট');
  assert.equal(cfg.pagePrefix, 'পাতা');
  assert.equal(cfg.levels.length, 5);
  assert.equal(cfg.fields, FALLBACK_FIELDS);
  assert.equal(cfg.fieldsFrom, null);
});

test('file page count and metadata are read', async () => {
  stub = stubFetch({
    [ws.api]: (p) => {
      assert.equal(p.get('titles'), 'চিত্র:বই.pdf');
      return { query: { pages: [{ title: 'চিত্র:বই.pdf', imagerepository: 'shared', imageinfo: [{ mime: 'application/pdf', pagecount: 12, size: 99, width: 600, height: 900, url: 'u', metadata: [{ name: 'Author', value: 'X' }] }] }] } };
    },
  });
  const f = await indexFile(ws, 'File:বই.pdf');
  assert.equal(f.pages, 12);
  assert.equal(f.shared, true);
  assert.deepEqual(f.metadata, { Author: 'X' });
});

test('transclusion check reports missing and untranscluded pages', async () => {
  stub = stubFetch({
    [ws.api]: (p) => {
      if (p.get('meta') === 'proofreadinfo') return PRP;
      if (p.get('prop')?.startsWith('revisions')) return { query: { pages: [{ title: p.get('titles'), missing: true }] } };
      if (p.get('list') === 'proofreadpagesinindex') {
        return { query: { proofreadpagesinindex: [1, 2, 3, 4].map((n) => ({ pageoffset: n, title: `পাতা:বই.pdf/${n}`, formattedpagenumber: n === 1 ? 'i' : String(n - 1) })) } };
      }
      if (p.get('prop') === 'proofread|transcludedin') {
        if (!p.get('ticontinue')) {
          return {
            continue: { ticontinue: 'x', continue: '||' },
            query: { pages: [
              { title: 'পাতা:বই.pdf/1', proofread: { quality: 0 } },
              { title: 'পাতা:বই.pdf/2', proofread: { quality: 3 }, transcludedin: [{ ns: 0, title: 'বই/১' }] },
              { title: 'পাতা:বই.pdf/3', proofread: { quality: 4 } },
              { title: 'পাতা:বই.pdf/4', missing: true },
            ] },
          };
        }
        return { query: { pages: [{ title: 'পাতা:বই.pdf/3', transcludedin: [{ ns: 0, title: 'বই/২' }] }, { title: 'পাতা:বই.pdf/2', transcludedin: [{ ns: 0, title: 'বই' }] }] } };
      }
      if (!p.get('prop') && p.get('titles')) return { query: { pages: [{ title: p.get('titles'), pageid: 5 }] } };
      throw new Error(`Unexpected ${p}`);
    },
  });
  const s = await indexStatus(ws, 'চিত্র:বই.pdf');
  assert.equal(s.index, 'নির্ঘণ্ট:বই.pdf');
  assert.equal(s.exists, true);
  assert.deepEqual(s.rows.map((r) => [r.label, r.exists, r.quality, r.transcludedIn]), [['i', true, 0, []], ['1', true, 3, ['বই', 'বই/১']], ['2', true, 4, ['বই/২']], ['3', false, null, []]]);
  assert.deepEqual(s.counts, { total: 4, missing: 1, notTranscluded: 0, byQuality: { 0: 1, 3: 1, 4: 1 } });
});
