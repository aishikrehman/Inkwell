import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { config } from './config';
import { fillInfobox, formatInfoboxDate, formatForDatatype, infoboxTemplateInfo, loadInfoboxMapping, normalizeInfoboxMapping, parseInfoboxMappingJson, proposeInfobox, proposeInfoboxPage } from './infobox';
import { bn, en, stubFetch } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

const item = (id: string) => ({ mainsnak: { snaktype: 'value', datavalue: { type: 'wikibase-entityid', value: { id } } }, rank: 'normal' });
const time = (t: string, precision: number) => ({ mainsnak: { snaktype: 'value', datavalue: { type: 'time', value: { time: t, precision, calendarmodel: 'http://www.wikidata.org/entity/Q1985727' } } }, rank: 'normal' });
const str = (s: string) => ({ mainsnak: { snaktype: 'value', datavalue: { type: 'string', value: s } }, rank: 'normal' });

test('mapping JSON is validated and shorthand works', () => {
  const m = parseInfoboxMappingJson(JSON.stringify({ templates: {
    'infobox_person': { image: 'P18:image', birth_date: { property: 'p569', format: 'date', style: 'iso' }, bad: 'X1', 'a|b': 'P1' },
    Empty: { x: 'nope' },
  } }));
  assert.deepEqual(m, { 'Infobox person': { image: { property: 'P18', format: 'image' }, birth_date: { property: 'P569', format: 'date', style: 'iso' } } });
  assert.deepEqual(normalizeInfoboxMapping([1]), {});
  assert.throws(() => parseInfoboxMappingJson('{nope'));
});

test('fillInfobox fills empty and missing params, keeps filled ones and the layout', () => {
  const text = 'Intro {{Other|x=1}}\n{{Infobox person\n| name         = A <!-- c -->\n| image        = <!-- photo -->\n| birth_date   =\n}}\nText';
  const out = fillInfobox(text, [
    { param: 'image', to: 'A.jpg', template: 'Infobox person' },
    { param: 'name', to: 'B', template: 'Infobox person' },
    { param: 'birth_place', to: '[[Dhaka|ঢাকা]] | x', template: 'Infobox person' },
    { param: 'birth_date', to: '1 May 1900', template: 'Infobox person' },
  ]);
  assert.equal(out, 'Intro {{Other|x=1}}\n{{Infobox person\n| name         = A <!-- c -->\n| image        = A.jpg <!-- photo -->\n| birth_date   = 1 May 1900\n| birth_place  = [[Dhaka|ঢাকা]] {{!}} x\n}}\nText');
  assert.equal(fillInfobox('{{Box|a=1}}', [{ param: 'b', to: '2' }]), '{{Box|a=1|b=2}}');
  assert.equal(fillInfobox('{{Box|a=1}}', [{ param: 'a', to: '2' }]), '{{Box|a=1}}');
  assert.equal(fillInfobox('<ref>{{Box|a=}}</ref>', [{ param: 'a', to: '2' }]), '<ref>{{Box|a=}}</ref>');
});

test('dates follow precision and style', () => {
  const v = { time: '+1861-05-07T00:00:00Z', precision: 11 };
  assert.equal(formatInfoboxDate(v, 'en', 'iso'), '1861-05-07');
  assert.equal(formatInfoboxDate(v, 'en', 'year'), '1861');
  assert.equal(formatInfoboxDate(v, 'en'), 'May 7, 1861');
  assert.equal(formatInfoboxDate({ time: '+1861-00-00T00:00:00Z', precision: 9 }, 'en'), '1861');
  assert.equal(formatInfoboxDate({ time: '-0500-00-00T00:00:00Z', precision: 9 }, 'en'), '');
  assert.equal(formatForDatatype('commonsMedia'), 'image');
  assert.equal(formatForDatatype(null, 'date'), 'date');
});

test('proposeInfobox finds the infobox through a redirect and proposes only empty params', async () => {
  const text = '{{Persondata box\n| name = Rabindranath\n| image =\n| occupation = poet\n}}\nBody';
  stub = stubFetch({
    [bn.api]: (p) => {
      if (p.get('action') === 'templatedata') return { pages: { 1: { title: 'টেমপ্লেট:তথ্যছক ব্যক্তি', params: { birth_place: { aliases: ['জন্মস্থান'] }, image: {} } } } };
      if (p.get('redirects')) {
        return { query: {
          redirects: [{ from: 'টেমপ্লেট:Persondata box', to: 'টেমপ্লেট:তথ্যছক ব্যক্তি' }],
          pages: [{ title: 'টেমপ্লেট:তথ্যছক ব্যক্তি' }],
        } };
      }
      if (p.get('prop') === 'pageprops') return { query: { pages: [{ title: 'রবীন্দ্রনাথ', pageprops: { wikibase_item: 'Q7241' } }] } };
      throw new Error(`Unexpected ${p}`);
    },
    [config.wikidataApi]: (p) => {
      if (p.get('props') === 'claims') return { entities: { Q7241: { id: 'Q7241', claims: {
        P18: [str('Rabindranath Tagore.jpg')],
        P19: [item('Q1348')],
        P569: [time('+1861-05-07T00:00:00Z', 11)],
        P106: [item('Q49757'), item('Q36180')],
        P2048: [{ mainsnak: { snaktype: 'value', datavalue: { type: 'quantity', value: { amount: '+1.75', unit: 'http://www.wikidata.org/entity/Q11573' } } }, rank: 'normal' }],
        P625: [{ mainsnak: { snaktype: 'novalue' }, rank: 'normal' }],
      } } } };
      assert.equal(p.get('sitefilter'), 'bnwiki');
      assert.equal(p.get('languages'), 'bn');
      const ids = p.get('ids')!.split('|');
      assert.deepEqual(ids.sort(), ['Q11573', 'Q1348']);
      return { entities: {
        Q1348: { id: 'Q1348', labels: { bn: { value: 'কলকাতা' } }, sitelinks: { bnwiki: { title: 'কলকাতা' } } },
        Q11573: { id: 'Q11573', labels: { bn: { value: 'মিটার' } }, sitelinks: {} },
      } };
    },
  });
  const r = await proposeInfobox(bn, 'রবীন্দ্রনাথ', text, {
    'তথ্যছক ব্যক্তি': {
      image: { property: 'P18', format: 'image' },
      birth_place: { property: 'P19', format: 'item' },
      birth_date: { property: 'P569', format: 'date', style: 'iso' },
      occupation: { property: 'P106', format: 'item', max: 2 },
      height: { property: 'P2048', format: 'auto' },
      coordinates: { property: 'P625', format: 'coord' },
    },
  });
  assert.equal(r.status, 'ok');
  assert.equal(r.qid, 'Q7241');
  assert.equal(r.template, 'Persondata box');
  assert.equal(r.mapped, 'তথ্যছক ব্যক্তি');
  assert.deepEqual(r.changes.map((c) => [c.param, c.to, c.property]), [
    ['image', 'Rabindranath Tagore.jpg', 'P18'],
    ['birth_place', '[[কলকাতা]]', 'P19'],
    ['birth_date', '1861-05-07', 'P569'],
    ['height', '1.75 মিটার', 'P2048'],
  ]);
  assert.deepEqual(r.skipped.map((s) => [s.param, s.reason]), [['occupation', 'filled'], ['coordinates', 'novalue']]);
  assert.equal(r.text, '{{Persondata box\n| name = Rabindranath\n| image = Rabindranath Tagore.jpg\n| occupation = poet\n| birth_place = [[কলকাতা]]\n| birth_date = 1861-05-07\n| height = 1.75 মিটার\n}}\nBody');
});

test('proposeInfobox reports a page without a mapped infobox or without an item', async () => {
  stub = stubFetch({ [en.api]: (p) => {
    if (p.get('redirects')) return { query: { pages: [] } };
    return { query: { pages: [{ title: 'X' }] } };
  } });
  const none = await proposeInfobox(en, 'X', '{{Other|a=}}', { 'Infobox person': { a: { property: 'P1', format: 'plain' } } });
  assert.equal(none.status, 'noinfobox');
  const noItem = await proposeInfobox(en, 'X', '{{Infobox person|a=}}', { 'Template:Infobox person': { a: { property: 'P1', format: 'plain' } } });
  assert.equal(noItem.status, 'noitem');
  assert.equal(noItem.text, '{{Infobox person|a=}}');
});

test('proposeInfoboxPage reads the page, alias already filled is respected', async () => {
  stub = stubFetch({
    [en.api]: (p) => {
      if (p.get('action') === 'templatedata') return { pages: { 1: { title: 'Template:Infobox film', params: { released: { aliases: ['release_date'] }, director: {} } } } };
      return { query: { pages: [{ title: 'Film', ns: 0, pageprops: { wikibase_item: 'Q5' }, revisions: [{ revid: 9, timestamp: 'x', slots: { main: { content: '{{Infobox film|release_date=1999|director=}}' } } }] }] } };
    },
    [config.wikidataApi]: (p) => {
      if (p.get('props') === 'claims') return { entities: { Q5: { claims: { P57: [item('Q9')], P577: [time('+2000-01-01T00:00:00Z', 9)] } } } };
      return { entities: { Q9: { labels: {}, sitelinks: { enwiki: { title: 'Jane Doe (director)' } } } } };
    },
  });
  const r = await proposeInfoboxPage(en, 'Film', { 'Infobox film': { released: { property: 'P577', format: 'date' }, director: { property: 'P57', format: 'item' } } });
  assert.equal(r.revid, 9);
  assert.deepEqual(r.changes.map((c) => c.to), ['[[Jane Doe (director)|Jane Doe]]']);
  assert.equal(r.text, '{{Infobox film|release_date=1999|director=[[Jane Doe (director)|Jane Doe]]}}');
});

test('loadInfoboxMapping and template info with suggestions', async () => {
  stub = stubFetch({
    [en.api]: (p) => {
      if (p.get('action') === 'templatedata') {
        return { pages: { 1: { title: 'Template:Infobox x', params: { image: { label: 'Image', type: 'wiki-file-name' }, born: { label: 'Birth date' }, old: { deprecated: true } }, paramOrder: ['born', 'image', 'old'], maps: { wikidata: { P18: 'image' } } } } };
      }
      return { query: { pages: [{ title: 'User:A/ib.json', ns: 2, revisions: [{ revid: 3, timestamp: 'x', slots: { main: { content: '{"Infobox x":{"image":"P18"}}' } } }] }] } };
    },
    [config.wikidataApi]: (p) => {
      if (p.get('action') === 'wbsearchentities') return { search: p.get('search') === 'Birth date' ? [{ id: 'P569', label: 'date of birth' }] : [] };
      return { entities: { P18: { datatype: 'commonsMedia' }, P569: { datatype: 'time' } } };
    },
  });
  const m = await loadInfoboxMapping(en, 'User:A/ib.json');
  assert.deepEqual(m.mapping, { 'Infobox x': { image: { property: 'P18', format: 'auto' } } });
  const info = await infoboxTemplateInfo(en, 'Infobox x', { suggest: true });
  assert.deepEqual(info.params.map((p) => [p.name, p.suggestion?.property, p.suggestion?.format, p.suggestion?.from]), [['born', 'P569', 'date', 'search'], ['image', 'P18', 'image', 'maps']]);
});
