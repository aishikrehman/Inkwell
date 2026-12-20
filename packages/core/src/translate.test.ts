import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { translateTexts, translateWikitext } from './translate';
import { stubFetch } from './test/fake';

const MINT = 'https://cxserver.wikimedia.org/v2/translate/en/bn/MinT';
const upper = (html: string) => html.replace(/(<[^>]+>|&\w+;)|([^<&]+)/g, (_m, keep: string | undefined, text: string | undefined) => keep ?? text!.toUpperCase());
let sent: string[];
let stub: ReturnType<typeof stubFetch>;

beforeEach(() => {
  sent = [];
  stub = stubFetch({
    [MINT]: (_p, init) => {
      const { html } = JSON.parse(String(init!.body)) as { html: string };
      sent.push(html);
      return { contents: upper(html) };
    },
  });
});
afterEach(() => stub.restore());

const opts = { from: 'en', to: 'bn', engine: 'mint' as const, keep: new Set(['Paris']), categoryNs: 'বিষয়শ্রেণী' };

test('translateTexts passes through for none or same language', async () => {
  assert.deepEqual(await translateTexts(['a'], 'en', 'bn', 'none'), ['a']);
  assert.deepEqual(await translateTexts(['a'], 'en', 'en', 'mint'), ['a']);
  assert.deepEqual(await translateTexts(['a & <b>'], 'en', 'bn', 'mint'), ['A & <B>']);
  assert.equal(stub.calls.length, 1);
});

test('translateWikitext protects wikicode and skips untranslatable params', async () => {
  const content = [
    '{{Infobox country',
    '| name = Bundesrepublik',
    '| image = Flag.svg',
    '| capital = [[Berlin]] city',
    '| motto = Unity and justice',
    '}}',
    "'''Germany''' is in [[Europe|europe]] near [[Paris]] with {{{param|}}} and {{lang|de|Land}}.<ref name=\"a\">cite</ref>",
    '* item with {{convert|5|km}}',
    '[[Category:Countries]]',
  ].join('\n');
  const out = (await translateWikitext(content, opts)).split('\n');
  assert.deepEqual(out, [
    '{{Infobox country',
    '| name = Bundesrepublik',
    '| image = Flag.svg',
    '| capital = [[BERLIN]] CITY',
    '| motto = UNITY AND JUSTICE',
    '}}',
    "'''GERMANY''' IS IN [[EUROPE]] NEAR [[Paris]] WITH {{{param|}}} AND {{lang|de|Land}}.<ref name=\"a\">CITE</ref>",
    '* ITEM WITH {{convert|5|km}}',
    '[[বিষয়শ্রেণী:COUNTRIES]]',
  ]);
  const all = sent.join('');
  for (const hidden of ['Bundesrepublik', 'Flag.svg', 'Infobox', 'param', 'convert', 'lang|de', 'ref name', 'Paris']) assert.ok(!all.includes(hidden), hidden);
});

test('translateWikitext keeps link text when the label differs', async () => {
  assert.equal(await translateWikitext('See [[Berlin|the capital]].', opts), 'SEE [[BERLIN|THE CAPITAL]].');
  assert.equal(await translateWikitext('[[Berlin]]er food', opts), '[[BERLIN|BERLINER]] FOOD');
});

test('translateWikitext leaves text without letters or with engine none alone', async () => {
  assert.equal(await translateWikitext('{{Reflist}}\n----\n| 123 = 456', opts), '{{Reflist}}\n----\n| 123 = 456');
  assert.equal(await translateWikitext('Hello', { ...opts, engine: 'none' }), 'Hello');
  assert.equal(stub.calls.length, 0);
});

test('translateWikitext restores nested templates and triple-brace parameters', async () => {
  const content = 'Text with {{outer|a={{inner|{{deep|x}}}}}} and {{{1|{{{fallback|}}}}}} here and {{#if:{{{x|}}}|yes|no}}.';
  const out = await translateWikitext(content, opts);
  assert.ok(!/__T\d+__/.test(out), out);
  assert.ok(out.includes('{{outer|a={{inner|{{deep|x}}}}}}'), out);
  assert.ok(out.includes('{{#if:{{{x|}}}|yes|no}}'), out);
  assert.ok(out.includes('{{{fallback|}}}'), out);
  assert.ok(out.startsWith('TEXT WITH'), out);
});
