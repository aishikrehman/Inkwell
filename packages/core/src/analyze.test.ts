import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { FixOptions } from '@wi/shared';
import { analyze, parseLink, parseTemplate, readWrapper, splitParams, wrapperRe, type Context } from './analyze';
import { config } from './config';
import { bn, en, stubFetch, wikiHandler, wikidataHandler, type FakePage } from './test/fake';

const enPages: Record<string, FakePage> = {
  Paris: { qid: 'Q90' },
  Germany: { qid: 'Q183' },
  Deutschland: { redirect: 'Germany' },
  Tokyo: { qid: 'Q1490' },
  Berlin: { qid: 'Q64' },
  Foreign: { qid: 'Q500' },
  Lonely: { qid: 'Q800' },
  'Template:Citation needed': { qid: 'Q600' },
  'Template:Cn': { redirect: 'Template:Citation needed' },
  'Template:Reflist': { qid: 'Q601' },
  'Template:Nolocal': { qid: 'Q602' },
  'Category:France': { qid: 'Q700' },
  'Category:Capitals': { redirect: 'Category:Capital cities' },
  'Category:Capital cities': { qid: 'Q701' },
  'Category:Nolocal cat': { qid: 'Q702' },
};

const bnPages: Record<string, FakePage> = {
  প্যারিস: {},
  জার্মানি: {},
  টোকিও: {},
  বার্লিন: {},
  বিদেশি: {},
  Berlin: { redirect: 'বার্লিন' },
  Existing: {},
  'টেমপ্লেট:তথ্যসূত্র প্রয়োজন': {},
  'টেমপ্লেট:সূত্র তালিকা': {},
  'টেমপ্লেট:Reflist': {},
  'বিষয়শ্রেণী:ফ্রান্স': {},
  'বিষয়শ্রেণী:রাজধানী': {},
};

const sitelinks: Record<string, Record<string, string>> = {
  Q90: { bnwiki: 'প্যারিস', enwiki: 'Paris' },
  Q183: { bnwiki: 'জার্মানি' },
  Q1490: { bnwiki: 'টোকিও' },
  Q64: { bnwiki: 'বার্লিন' },
  Q500: { bnwiki: 'বিদেশি' },
  Q800: { enwiki: 'Lonely' },
  Q600: { bnwiki: 'টেমপ্লেট:তথ্যসূত্র প্রয়োজন' },
  Q601: { bnwiki: 'টেমপ্লেট:সূত্র তালিকা' },
  Q602: { enwiki: 'Template:Nolocal' },
  Q700: { bnwiki: 'বিষয়শ্রেণী:ফ্রান্স' },
  Q701: { bnwiki: 'বিষয়শ্রেণী:রাজধানী' },
  Q702: {},
};

const ctx: Context = { source: en, target: bn, wrappers: ['Interlanguage link', 'Ill', 'অনিবন্ধিত'] };
let stub: ReturnType<typeof stubFetch>;

beforeEach(() => {
  stub = stubFetch({
    [en.api]: wikiHandler(en, enPages),
    [bn.api]: wikiHandler(bn, bnPages),
    [config.wikidataApi]: wikidataHandler(sitelinks),
  });
});
afterEach(() => stub.restore());

const run = async (text: string, opts: Partial<FixOptions> = {}, c: Context = ctx) => (await analyze(text, c, opts)).text;

test('splitParams keeps nested templates and links together', () => {
  assert.deepEqual(splitParams('a|{{b|c}}|[[d|e]]|f=g'), ['a', '{{b|c}}', '[[d|e]]', 'f=g']);
  assert.deepEqual(splitParams(''), ['']);
  assert.deepEqual(splitParams('x||y'), ['x', '', 'y']);
});

test('readWrapper drops language codes and reads lt/label', () => {
  assert.deepEqual(readWrapper('Local|en|Foreign'), { positional: ['Local', 'Foreign'], label: null });
  assert.deepEqual(readWrapper('Local|en|Foreign|lt=Shown'), { positional: ['Local', 'Foreign'], label: 'Shown' });
  assert.deepEqual(readWrapper('Local|zh-hans|Foreign|label = L |preserve=1'), { positional: ['Local', 'Foreign'], label: 'L' });
  assert.deepEqual(readWrapper('Tokyo|টোকিও'), { positional: ['Tokyo', 'টোকিও'], label: null });
  assert.deepEqual(readWrapper('a = b = c|X'), { positional: ['X'], label: null });
});

test('wrapperRe matches names case-insensitively on the first letter and with underscores', () => {
  assert.equal(wrapperRe([]), null);
  const re = wrapperRe(['Interlanguage link', 'অনিবন্ধিত'])!;
  const hits = (s: string) => [...s.matchAll(re)].map((m) => m[1]);
  assert.deepEqual(hits('{{interlanguage_link|A|de|B}}'), ['A|de|B']);
  assert.deepEqual(hits('{{ Interlanguage  link |A}}'), ['A']);
  assert.deepEqual(hits('{{অনিবন্ধিত|Tokyo|টোকিও}}'), ['Tokyo|টোকিও']);
  assert.deepEqual(hits('{{Interlanguage link|A|{{nowrap|B}}}}'), ['A|{{nowrap|B}}']);
  assert.deepEqual(hits('{{{Interlanguage link|}}}'), []);
  assert.deepEqual(hits('{{Interlanguage links|A}}'), []);
});

test('parseLink', () => {
  assert.deepEqual(parseLink(ctx, 'Paris'), { ns: 0, rest: 'Paris', anchor: '', explicitSource: false, leadingColon: false });
  assert.deepEqual(parseLink(ctx, 'Germany#History'), { ns: 0, rest: 'Germany', anchor: '#History', explicitSource: false, leadingColon: false });
  assert.deepEqual(parseLink(ctx, ':en:Germany'), { ns: 0, rest: 'Germany', anchor: '', explicitSource: true, leadingColon: true });
  assert.deepEqual(parseLink(ctx, 'wikipedia:Category:France'), { ns: 14, rest: 'France', anchor: '', explicitSource: true, leadingColon: false });
  assert.deepEqual(parseLink(ctx, ':Category:X'), { ns: 14, rest: 'X', anchor: '', explicitSource: false, leadingColon: true });
  assert.deepEqual(parseLink(ctx, 'বিষয়শ্রেণী:X'), { ns: 14, rest: 'X', anchor: '', explicitSource: false, leadingColon: false });
  assert.equal(parseLink(ctx, '#Section'), null);
  assert.equal(parseLink(ctx, 'File:X.jpg'), null);
  assert.equal(parseLink(ctx, 'চিত্র:X.jpg'), null);
  assert.equal(parseLink(ctx, ':Image:X.jpg'), null);
  assert.equal(parseLink(ctx, 'en:File:X.jpg'), null);
  assert.equal(parseLink(ctx, ':de:Berlin'), null);
  assert.equal(parseLink(ctx, 'commons:X'), null);
  assert.equal(parseLink(ctx, ':en:'), null);
});

test('parseTemplate', () => {
  assert.deepEqual(parseTemplate(ctx, 'Citation needed'), { rest: 'Citation needed', hadPrefix: false });
  assert.deepEqual(parseTemplate(ctx, ' Template:Citation needed '), { rest: 'Citation needed', hadPrefix: true });
  assert.deepEqual(parseTemplate(ctx, 'টেমপ্লেট:X'), { rest: 'X', hadPrefix: true });
  assert.deepEqual(parseTemplate(ctx, 'NATO'.toLowerCase()), { rest: 'nato', hadPrefix: false });
  assert.equal(parseTemplate(ctx, 'PAGENAME'), null);
  assert.equal(parseTemplate(ctx, 'CURRENTYEAR'), null);
  assert.equal(parseTemplate(ctx, 'DEFAULTSORT:Foo'), null);
  assert.equal(parseTemplate(ctx, 'lc:Foo'), null);
  assert.equal(parseTemplate(ctx, ':Main page'), null);
  assert.equal(parseTemplate(ctx, 'Category:Foo'), null);
});

test('plain, lower-case, piped and anchored links', async () => {
  const r = await analyze('[[Paris]] [[paris]] [[Paris|the city]] [[Germany#History|history]] [[Germany#Top]]', ctx);
  assert.equal(r.text, '[[প্যারিস]] [[প্যারিস]] [[প্যারিস|the city]] [[জার্মানি#History|history]] [[জার্মানি#Top]]');
  assert.ok(r.changes.every((c) => c.kind === 'link' && !c.viaRedirect));
});

test('explicit source interwiki links', async () => {
  assert.equal(await run('[[:en:Germany]] [[:wikipedia:Germany|G]] [[:w:Paris]]'), '[[জার্মানি]] [[জার্মানি|G]] [[প্যারিস]]');
  assert.equal(await run('[[en:Germany]]'), '[[en:Germany]]');
  assert.equal(await run('[[:en:Category:France]]'), '[[:বিষয়শ্রেণী:ফ্রান্স]]');
  assert.equal(await run('[[:en:Lonely]] [[:de:Berlin]]'), '[[:en:Lonely]] [[:de:Berlin]]');
});

test('category links and colon category links', async () => {
  const r = await analyze('[[Category:France]]\n[[Category:France|Key]]\n[[:Category:France]]\n[[:Category:France|see]]', ctx);
  assert.equal(r.text, '[[বিষয়শ্রেণী:ফ্রান্স]]\n[[বিষয়শ্রেণী:ফ্রান্স|Key]]\n[[:বিষয়শ্রেণী:ফ্রান্স]]\n[[:বিষয়শ্রেণী:ফ্রান্স|see]]');
  assert.deepEqual(r.changes, [{ kind: 'category', from: 'Category:France', to: 'বিষয়শ্রেণী:ফ্রান্স', viaRedirect: false }]);
});

test('file links are skipped but links in their captions are fixed', async () => {
  const text = '[[File:Paris.jpg|thumb|View of [[Paris]]]] [[Image:Paris.jpg]] [[চিত্র:Paris.jpg|x]] [[:File:Paris.jpg]]';
  const r = await analyze(text, ctx);
  assert.equal(r.text, text.replace('[[Paris]]', '[[প্যারিস]]'));
  const asked = stub.calls.flatMap((c) => (c.params.get('titles') || '').split('|'));
  assert.ok(!asked.some((t) => /Paris\.jpg/.test(t)));
});

test('template renames with and without prefix', async () => {
  const text = '{{Citation needed|date=May}} {{citation needed}} {{Template:Citation needed}} {{টেমপ্লেট:Citation needed}} {{ Citation needed }}';
  const r = await analyze(text, ctx);
  assert.equal(r.text, '{{তথ্যসূত্র প্রয়োজন|date=May}} {{তথ্যসূত্র প্রয়োজন}} {{টেমপ্লেট:তথ্যসূত্র প্রয়োজন}} {{টেমপ্লেট:তথ্যসূত্র প্রয়োজন}} {{ তথ্যসূত্র প্রয়োজন }}');
  assert.deepEqual(r.changes, [{ kind: 'template', from: 'Template:Citation needed', to: 'টেমপ্লেট:তথ্যসূত্র প্রয়োজন', viaRedirect: false }]);
});

test('template parameters, magic words and parser functions are untouched', async () => {
  const text = '{{{name|}}} {{{1}}} {{{Citation needed|}}} {{PAGENAME}} {{DEFAULTSORT:Paris}} {{#if:{{{x|}}}|[[Paris]]|b}} {{lc:Paris}}';
  const r = await analyze(text, ctx, { links: false, linksViaRedirect: false, cats: false, catsViaRedirect: false });
  assert.equal(r.text, text);
  assert.deepEqual(r.changes, []);
  assert.equal(stub.calls.length, 0);
});

test('links inside parser functions are still fixed', async () => {
  assert.equal(await run('{{#if:{{{x|}}}|[[Paris]]|b}}'), '{{#if:{{{x|}}}|[[প্যারিস]]|b}}');
});

test('interlanguage wrapper with label rules', async () => {
  assert.equal(await run('{{ill|Local|en|Foreign}}'), '[[বিদেশি|Local]]');
  assert.equal(await run('{{Interlanguage link|Local|en|Foreign|lt=Shown}}'), '[[বিদেশি|Shown]]');
  assert.equal(await run('{{ill|বিদেশি|en|Foreign}}'), '[[বিদেশি]]');
  assert.equal(await run('{{ill|Nowhere|en|Lonely}}'), '{{ill|Nowhere|en|Lonely}}');
  const r = await analyze('{{অনিবন্ধিত|Tokyo|টোকিও}} {{অনিবন্ধিত|Tokyo|Tōkyō}}', ctx);
  assert.equal(r.text, '[[টোকিও]] [[টোকিও|Tōkyō]]');
  assert.deepEqual(r.changes, [{ kind: 'wrapper', from: 'Tokyo', to: 'টোকিও', viaRedirect: false }]);
});

const viaRedirectText = '[[Paris]] [[Deutschland]] [[Category:France]] [[Category:Capitals]] {{Citation needed}} {{cn}} {{ill|X|en|Paris}} {{ill|Y|en|Deutschland}}';
const allFixed = '[[প্যারিস]] [[জার্মানি]] [[বিষয়শ্রেণী:ফ্রান্স]] [[বিষয়শ্রেণী:রাজধানী]] {{তথ্যসূত্র প্রয়োজন}} {{তথ্যসূত্র প্রয়োজন}} [[প্যারিস|X]] [[জার্মানি|Y]]';

test('all fixes apply by default and via-redirect changes are flagged', async () => {
  const r = await analyze(viaRedirectText, ctx);
  assert.equal(r.text, allFixed);
  const via = r.changes.filter((c) => c.viaRedirect).map((c) => `${c.kind}:${c.from}`).sort();
  assert.deepEqual(via, ['category:Category:Capitals', 'link:Deutschland', 'template:Template:Cn', 'wrapper:Deutschland']);
});

const toggles: [keyof FixOptions, string][] = [
  ['links', '[[Paris]] [[জার্মানি]] [[বিষয়শ্রেণী:ফ্রান্স]] [[বিষয়শ্রেণী:রাজধানী]] {{তথ্যসূত্র প্রয়োজন}} {{তথ্যসূত্র প্রয়োজন}} [[প্যারিস|X]] [[জার্মানি|Y]]'],
  ['linksViaRedirect', '[[প্যারিস]] [[Deutschland]] [[বিষয়শ্রেণী:ফ্রান্স]] [[বিষয়শ্রেণী:রাজধানী]] {{তথ্যসূত্র প্রয়োজন}} {{তথ্যসূত্র প্রয়োজন}} [[প্যারিস|X]] [[জার্মানি|Y]]'],
  ['cats', '[[প্যারিস]] [[জার্মানি]] [[Category:France]] [[বিষয়শ্রেণী:রাজধানী]] {{তথ্যসূত্র প্রয়োজন}} {{তথ্যসূত্র প্রয়োজন}} [[প্যারিস|X]] [[জার্মানি|Y]]'],
  ['catsViaRedirect', '[[প্যারিস]] [[জার্মানি]] [[বিষয়শ্রেণী:ফ্রান্স]] [[Category:Capitals]] {{তথ্যসূত্র প্রয়োজন}} {{তথ্যসূত্র প্রয়োজন}} [[প্যারিস|X]] [[জার্মানি|Y]]'],
  ['templates', '[[প্যারিস]] [[জার্মানি]] [[বিষয়শ্রেণী:ফ্রান্স]] [[বিষয়শ্রেণী:রাজধানী]] {{Citation needed}} {{তথ্যসূত্র প্রয়োজন}} {{ill|X|en|Paris}} [[জার্মানি|Y]]'],
  ['templatesViaRedirect', '[[প্যারিস]] [[জার্মানি]] [[বিষয়শ্রেণী:ফ্রান্স]] [[বিষয়শ্রেণী:রাজধানী]] {{তথ্যসূত্র প্রয়োজন}} {{cn}} [[প্যারিস|X]] {{ill|Y|en|Deutschland}}'],
];

for (const [key, expected] of toggles) {
  test(`option ${key} off`, async () => {
    assert.equal(await run(viaRedirectText, { [key]: false }), expected);
  });
}

test('all link and template options off leaves text and skips the network', async () => {
  const r = await analyze(viaRedirectText, ctx, { links: false, linksViaRedirect: false, cats: false, catsViaRedirect: false, templates: false, templatesViaRedirect: false });
  assert.equal(r.text, viaRedirectText);
  assert.equal(stub.calls.length, 0);
});

test('renameAllTemplates renames templates that exist locally', async () => {
  assert.equal(await run('{{Reflist}}'), '{{Reflist}}');
  assert.equal(await run('{{Reflist|2}}', { renameAllTemplates: true }), '{{সূত্র তালিকা|2}}');
});

test('missing templates and categories are reported, articles are not', async () => {
  const r = await analyze('{{Nolocal}} {{Nolocal|x}} [[Category:Nolocal cat]] [[Lonely]]', ctx);
  assert.equal(r.text, '{{Nolocal}} {{Nolocal|x}} [[Category:Nolocal cat]] [[Lonely]]');
  const missing = [...r.missing].sort((a, b) => a.ns - b.ns);
  assert.deepEqual(missing, [
    { title: 'Template:Nolocal', resolved: 'Template:Nolocal', qid: 'Q602', ns: 10, suggested: 'টেমপ্লেট:Nolocal' },
    { title: 'Category:Nolocal cat', resolved: 'Category:Nolocal cat', qid: 'Q702', ns: 14, suggested: 'বিষয়শ্রেণী:Nolocal cat' },
  ]);
});

test('local redirects are candidates, local articles are not', async () => {
  const r = await analyze('[[Berlin]] [[Existing]]', ctx);
  assert.equal(r.text, '[[বার্লিন]] [[Existing]]');
  const sourceAsked = stub.calls.filter((c) => c.url === en.api).flatMap((c) => c.params.get('titles')!.split('|'));
  assert.deepEqual(sourceAsked, ['Berlin']);
});

test('skip list keeps chosen changes out', async () => {
  const r = await analyze('[[Paris]] [[Germany]]', { ...ctx, skip: [{ kind: 'link', from: 'Paris' }] });
  assert.equal(r.text, '[[Paris]] [[জার্মানি]]');
});

test('analyze is idempotent on its own output', async () => {
  const text = [
    viaRedirectText,
    '[[Paris|the city]] [[Germany#History]] [[:en:Germany]] [[:wikipedia:Category:France]] [[:Category:France]]',
    '[[File:A.jpg|thumb|[[Tokyo]]]] {{{name|}}} {{PAGENAME}} {{#if:a|b}} {{অনিবন্ধিত|Tokyo|টোকিও}} {{Nolocal}} [[Berlin]] [[Existing]]',
  ].join('\n');
  const once = await analyze(text, ctx);
  assert.notEqual(once.text, text);
  const twice = await analyze(once.text, ctx);
  assert.equal(twice.text, once.text);
  assert.deepEqual(twice.changes, []);
});
