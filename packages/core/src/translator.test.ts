import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { applyGlossary, assemble, blockKind, changedShare, paramMap, prepareTranslation, publishTitle, readable, redLinks, renameParams, splitBlocks, splitSections, templateCalls, translateBlocks, translateOptions } from './translator';
import { clearResolveCache } from './resolve';
import { config } from './config';
import { emptyParam, type TemplateInfo } from './templatedata';
import { bn, en, makeSite, stubFetch, wikiHandler, wikidataHandler, type Handler } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; clearResolveCache(); });

const MINT = 'https://cxserver.wikimedia.org/v2/translate/en/bn/MinT';
const fakeMint: Handler = (_p, init) => {
  const html = JSON.parse(String(init?.body)).html as string;
  return { contents: html.replace(/<p id="t(\d+)">([\s\S]*?)<\/p>/g, (_m, n, t) => `<p id="t${n}">${t.replace(/\b(?!T\d)([A-Za-z]+)\b/g, (w: string) => w.toUpperCase())}</p>`) };
};

const info = (title: string, params: { name: string; aliases?: string[] }[]): TemplateInfo => ({
  title, description: '', params: params.map((p) => ({ ...emptyParam(p.name), aliases: p.aliases || [] })), paramOrder: params.map((p) => p.name), format: null, missing: false, source: 'templatedata',
});

test('splitBlocks keeps templates, tables, refs and comments together', () => {
  const text = 'Lead one.\nStill lead.\n\n{{Infobox x\n| a = 1\n\n| b = 2\n}}\n\nText<ref>long\n\nref</ref> end.\n== History ==\n<!-- a\n\nb -->\nPara.\n\n{|\n| c\n\n|}\n[[Category:X]]';
  const blocks = splitBlocks(text);
  assert.deepEqual(blocks, [
    'Lead one.\nStill lead.',
    '{{Infobox x\n| a = 1\n\n| b = 2\n}}',
    'Text<ref>long\n\nref</ref> end.',
    '== History ==',
    '<!-- a\n\nb -->\nPara.',
    '{|\n| c\n\n|}',
    '[[Category:X]]',
  ]);
});

test('blockKind tells blocks apart', () => {
  assert.equal(blockKind('== A ==', en, bn), 'heading');
  assert.equal(blockKind('{{Infobox\n| a = b\n}}', en, bn), 'template');
  assert.equal(blockKind('[[Category:A]]\n[[বিষয়শ্রেণী:B]]\n{{DEFAULTSORT:A}}', en, bn), 'meta');
  assert.equal(blockKind('{{DEFAULTSORT:A}}', en, bn), 'meta');
  assert.equal(blockKind('[[File:A.jpg|thumb|Cap]]', en, bn), 'media');
  assert.equal(blockKind('* one\n* two', en, bn), 'list');
  assert.equal(blockKind('{|\n|a\n|}', en, bn), 'table');
  assert.equal(blockKind('Paris is [[France|French]].', en, bn), 'prose');
});

test('readable turns wikitext into plain text', () => {
  assert.equal(readable("'''Paris'''<ref>x</ref> is the [[capital city|capital]] of [[France]].{{cn}}"), 'Paris[*] is the capital of France.⟨cn⟩');
  assert.equal(readable('== Name =='), 'Name');
  assert.equal(readable('* [https://x.org Site] and {{lang|fr|Paris}}'), '• Site and ⟨fr, Paris⟩');
});

test('splitSections groups blocks under headings', () => {
  const s = splitSections('Lead.\n\n== A ==\nOne.\n\nTwo.\n=== B ===\nThree.\n[[Category:X]]', en, bn);
  assert.deepEqual(s.map((x) => [x.id, x.heading, x.level, x.blocks.map((b) => b.kind)]), [
    ['s0', '', 1, ['prose']],
    ['s1', 'A', 2, ['heading', 'prose', 'prose']],
    ['s2', 'B', 3, ['heading', 'prose']],
  ]);
  assert.equal(s[0].blocks[0].start, '');
});

test('assemble joins parts with one blank line', () => {
  assert.equal(assemble(['== A ==', '', 'Text\n\n\n', '[[Category:X]]']), '== A ==\n\nText\n\n[[Category:X]]\n');
});

test('templateCalls finds nested calls and skips parameters', () => {
  const calls = templateCalls('{{A|x={{B|1}}|{{{p|}}}}} {{C}}');
  assert.deepEqual(calls.map((c) => c.name), ['B', 'A', 'C']);
});

test('paramMap matches names and aliases from both sides', () => {
  const src = info('Template:Infobox person', [{ name: 'birth_date' }, { name: 'name' }, { name: 'spouse', aliases: ['partner'] }]);
  const dst = info('টেমপ্লেট:তথ্যছক ব্যক্তি', [{ name: 'জন্ম_তারিখ', aliases: ['birth_date'] }, { name: 'নাম', aliases: ['name'] }, { name: 'দম্পতি', aliases: ['partner'] }]);
  const m = paramMap(src, dst);
  assert.equal(m.get('birth date'), 'জন্ম_তারিখ');
  assert.equal(m.get('partner'), 'দম্পতি');
  assert.equal(m.get('spouse'), 'দম্পতি');
  assert.equal(m.get('নাম'), 'নাম');
});

test('renameParams renames known parameters and reports unknown ones', () => {
  const maps = new Map([['তথ্যছক ব্যক্তি', { map: new Map([['name', 'নাম'], ['birth date', 'জন্ম_তারিখ']]), known: true }]]);
  const r = renameParams('{{তথ্যছক ব্যক্তি\n| name = A\n| birth_date = {{Birth date|1|2|3}}\n| odd = x\n}}', bn, maps);
  assert.equal(r.text, '{{তথ্যছক ব্যক্তি\n| নাম = A\n| জন্ম_তারিখ = {{Birth date|1|2|3}}\n| odd = x\n}}');
  assert.deepEqual(r.reports, [{ template: 'তথ্যছক ব্যক্তি', renamed: [['name', 'নাম'], ['birth_date', 'জন্ম_তারিখ']], unknown: ['odd'] }]);
});

test('applyGlossary replaces whole words only, longest first', () => {
  const g = [{ from: 'river', to: 'নদী' }, { from: 'river delta', to: 'ব-দ্বীপ' }];
  assert.equal(applyGlossary('The river delta and the riverbank by the River.', g), 'The ব-দ্বীপ and the riverbank by the নদী.');
});

test('changedShare measures how much was edited', () => {
  assert.equal(changedShare('a b c d', 'a b c d'), 0);
  assert.equal(changedShare('a b c d', 'a b x d'), 0.25);
  assert.equal(changedShare('', 'a'), 1);
  assert.equal(changedShare('', ''), 0);
});

test('publishTitle builds main, user and draft titles', () => {
  const wd = makeSite({ dbname: 'xxwiki', lang: 'xx', host: 'xx.wikipedia.org', ns: [[2, 'ব্যবহারকারী', 'User'], [118, 'খসড়া', 'Draft']] });
  assert.equal(publishTitle(wd, 'main', 'A_b', null), 'A b');
  assert.equal(publishTitle(wd, 'user', 'A', 'Me'), 'ব্যবহারকারী:Me/A');
  assert.equal(publishTitle(wd, 'draft', 'A', null), 'খসড়া:A');
  assert.throws(() => publishTitle(en, 'draft', 'A', null), /no Draft namespace/);
  assert.throws(() => publishTitle(wd, 'user', 'A', null), /Log in/);
});

test('translateBlocks protects wikicode, keeps refs, applies red-link modes and the glossary', async () => {
  stub = stubFetch({ [MINT]: fakeMint });
  const o = translateOptions(en, bn, 'mint', { red: [{ title: 'Seine', mode: 'ill' }, { title: 'Lutetia', mode: 'plain' }, { title: 'Gaul', mode: 'translate' }], ill: 'ইল', glossary: [{ from: 'city', to: 'নগর' }] });
  const [lead, list, head, box] = await translateBlocks([
    "'''Paris''' is a city<ref name=\"a\">Cite {{cite web|title=x}}</ref> on the [[Seine|river Seine]] in [[প্যারিস|old town]], once [[Lutetia]] of [[Gaul]].{{cn}}",
    '* [[প্যারিস]] item',
    '== History ==',
    '{{Infobox\n| name = Paris\n| motto = city of light\n}}',
  ], o);
  assert.equal(lead, "'''PARIS''' IS A নগর<ref name=\"a\">Cite {{cite web|title=x}}</ref> ON THE {{ইল|SEINE|en|Seine|lt=RIVER SEINE}} IN [[প্যারিস|OLD TOWN]], ONCE LUTETIA OF [[GAUL]].{{cn}}");
  assert.equal(list, '* [[প্যারিস]] ITEM');
  assert.equal(head, '== HISTORY ==');
  assert.equal(box, '{{Infobox\n| name = Paris\n| motto = নগর OF LIGHT\n}}');
});

test('translateBlocks with no engine only applies link modes', async () => {
  const o = translateOptions(en, bn, 'none', { red: [{ title: 'Seine', mode: 'plain' }] });
  assert.deepEqual(await translateBlocks(['On the [[Seine]] and [[প্যারিস]].'], o), ['On the Seine and [[প্যারিস]].']);
});

test('translateBlocks puts back protected parts that the engine dropped', async () => {
  stub = stubFetch({ [MINT]: (_p, init) => {
    const html = JSON.parse(String(init?.body)).html as string;
    return { contents: html.replace(/__T\d+__/g, '') };
  } });
  const [out] = await translateBlocks(['Text<ref>r</ref> here.'], translateOptions(en, bn, 'mint', {}));
  assert.equal(out, 'Text here. <ref>r</ref>');
});

test('redLinks lists missing articles, templates and categories on the target', async () => {
  stub = stubFetch({ [bn.api]: wikiHandler(bn, { প্যারিস: {}, 'টেমপ্লেট:সূত্র তালিকা': {} }) });
  const r = await redLinks('[[প্যারিস]] [[Seine]] [[seine|x]] {{সূত্র তালিকা}} {{Nope|a}} {{#if:x|y}} [[Category:Gone]] [[:Category:Shown]]', { source: en, target: bn, wrappers: [] });
  assert.deepEqual(r.links, [{ title: 'Seine', count: 2 }]);
  assert.deepEqual(r.pages, [{ kind: 'category', title: 'বিষয়শ্রেণী:Gone' }, { kind: 'template', title: 'টেমপ্লেট:Nope' }]);
});

test('prepareTranslation maps links, localises parameters and finds the existing article', async () => {
  const text = "{{Infobox city\n| name = Paris\n| odd = 1\n}}\n'''Paris''' is in [[Germany]] near [[Seine]].\n\n== History ==\nOld.\n\n[[Category:France]]\n[[Category:Nolocal]]";
  const enPage: Handler = (p) => {
    if (p.get('prop') === 'revisions|pageprops') return { query: { pages: [{ ns: 0, title: 'Paris', pageid: 1, pageprops: { wikibase_item: 'Q90' }, revisions: [{ revid: 77, timestamp: 't', slots: { main: { content: text } } }] }] } };
    if (p.get('action') === 'templatedata') return { pages: { 1: { title: 'Template:Infobox city', params: { name: {}, odd: {} } } } };
    return wikiHandler(en, { Germany: { qid: 'Q183' }, 'Template:Infobox city': { qid: 'Q10' }, 'Category:France': { qid: 'Q700' } })(p);
  };
  const bnPage: Handler = (p) => {
    if (p.get('action') === 'templatedata') return { pages: { 1: { title: 'টেমপ্লেট:তথ্যছক শহর', params: { নাম: { aliases: ['name'] } } } } };
    return wikiHandler(bn, { জার্মানি: {}, 'টেমপ্লেট:তথ্যছক শহর': {}, 'বিষয়শ্রেণী:ফ্রান্স': {}, প্যারিস: {} })(p);
  };
  stub = stubFetch({
    [en.api]: enPage,
    [bn.api]: bnPage,
    [config.wikidataApi]: (p) => (p.get('titles') ? { entities: {} } : wikidataHandler({ Q90: { bnwiki: 'প্যারিস' }, Q183: { bnwiki: 'জার্মানি' }, Q10: { bnwiki: 'টেমপ্লেট:তথ্যছক শহর' }, Q700: { bnwiki: 'বিষয়শ্রেণী:ফ্রান্স' } })(p)),
  });
  const r = await prepareTranslation(en, bn, 'Paris', { engine: 'none', translateTitle: false });
  assert.equal(r.existing, 'প্যারিস');
  assert.equal(r.title, 'প্যারিস');
  assert.equal(r.sourceRevid, 77);
  assert.equal(r.attribution, '[[:en:Paris]] (oldid 77)');
  const all = r.sections.flatMap((s) => s.blocks);
  assert.equal(all[0].source, '{{তথ্যছক শহর\n| নাম = Paris\n| odd = 1\n}}');
  assert.equal(all[0].kind, 'template');
  assert.equal(all[1].source, "'''Paris''' is in [[জার্মানি]] near [[Seine]].");
  assert.deepEqual(r.params, [{ template: 'তথ্যছক শহর', renamed: [['name', 'নাম']], unknown: ['odd'] }]);
  assert.deepEqual(r.redLinks, [{ title: 'Seine', count: 1 }]);
  assert.deepEqual(r.redPages, [{ kind: 'category', title: 'বিষয়শ্রেণী:Nolocal' }]);
  const meta = all[all.length - 1];
  assert.equal(meta.kind, 'meta');
  assert.equal(meta.start, '[[বিষয়শ্রেণী:ফ্রান্স]]');
  assert.deepEqual(r.sections.map((s) => s.heading), ['', 'History']);
});
