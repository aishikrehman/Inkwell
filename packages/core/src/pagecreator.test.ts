import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { detectDelimiter, fillTemplate, pageStates, parseBlocks, parseTable, placeholders, plannedText, tablePages, writePage } from './pagecreator';
import type { Token } from './auth';
import { bn, stubFetch } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });
const token: Token = { v: 2, accessToken: 'x', refreshToken: null, expiresAt: 0 };

test('parseBlocks takes the first bold text as title', () => {
  const text = "junk\n{{-start-}}\n'''Dhaka''' is a city.\n{{-stop-}}\n{{-start-}}\n'''[[Khulna|Khulna city]]''' is in the south.\n{{-stop-}}\n{{-start-}}\nno title\n{{-stop-}}";
  const pages = parseBlocks(text);
  assert.equal(pages.length, 3);
  assert.equal(pages[0].title, 'Dhaka');
  assert.equal(pages[0].text, "'''Dhaka''' is a city.");
  assert.equal(pages[1].title, 'Khulna city');
  assert.equal(pages[2].problem, 'notitle');
});

test('parseBlocks with custom markers, heading titles and stripping', () => {
  const text = '<<\n== Rajshahi ==\nA city.\n>>\n<<\n=Rajshahi=\nAgain\n>>';
  const pages = parseBlocks(text, { start: '<<', end: '>>', titleMode: 'heading', stripTitle: true });
  assert.deepEqual(pages.map((p) => [p.title, p.text, p.problem]), [['Rajshahi', 'A city.', undefined], ['Rajshahi', 'Again', 'duplicate']]);
});

test('parseBlocks title line mode always removes the line', () => {
  const pages = parseBlocks('{{-start-}}\nসিলেট\nএকটি শহর।\n{{-stop-}}\n{{-start-}}\nBad [title]\nx\n{{-stop-}}', { titleMode: 'line' });
  assert.equal(pages[0].title, 'সিলেট');
  assert.equal(pages[0].text, 'একটি শহর।');
  assert.equal(pages[1].problem, 'badtitle');
});

test('parseBlocks can keep markers and handles a missing end marker', () => {
  const pages = parseBlocks("{{-start-}}\n'''A''' b", { keepMarkers: true });
  assert.equal(pages[0].text, "{{-start-}}\n'''A''' b\n{{-stop-}}");
});

test('parseTable reads CSV with quotes and TSV', () => {
  assert.equal(detectDelimiter('a\tb,c\td'), '\t');
  const t = parseTable('\ufefftitle,pop,note\r\n"Dhaka, city",10,"said ""hi"""\n\nKhulna,2,\n');
  assert.deepEqual(t.headers, ['title', 'pop', 'note']);
  assert.deepEqual(t.rows, [['Dhaka, city', '10', 'said "hi"'], ['Khulna', '2', '']]);
  const tsv = parseTable('name\tx\nA\t"multi\nline"');
  assert.deepEqual(tsv.rows, [['A', 'multi\nline']]);
});

test('fillTemplate replaces known columns and leaves wikitext braces', () => {
  const tpl = '{{Infobox city|name={Name}|pop={pop}}}\n{{{param}}} {unknown} {{Name}}';
  assert.deepEqual(placeholders(tpl), ['Name', 'pop', 'unknown']);
  assert.equal(fillTemplate(tpl, { name: 'Dhaka', pop: '10' }), '{{Infobox city|name=Dhaka|pop=10}}\n{{{param}}} {unknown} {{Name}}');
  assert.equal(fillTemplate('{x}', { x: '$& $1' }), '$& $1');
});

test('tablePages builds pages and marks problems', () => {
  const t = parseTable('title,pop\nDhaka,10\n,3\ndhaka,1');
  const pages = tablePages(t, 'Title', "'''{title}''' has {pop} people.");
  assert.equal(pages[0].text, "'''Dhaka''' has 10 people.");
  assert.equal(pages[1].problem, 'notitle');
  assert.equal(pages[2].problem, 'duplicate');
  const named = tablePages(t, '', 'x', '{title} ({pop})');
  assert.equal(named[0].title, 'Dhaka (10)');
});

test('pageStates reports existence after normalisation', async () => {
  stub = stubFetch({
    [bn.api]: (p) => {
      assert.equal(p.get('prop'), 'info');
      return { query: { normalized: [{ from: 'dhaka', to: 'Dhaka' }], pages: [{ title: 'Dhaka', pageid: 1, length: 50, lastrevid: 7 }, { title: 'Khulna', missing: true }, { title: 'A|b', invalid: true }] } };
    },
  });
  const s = await pageStates(bn, ['dhaka', 'Khulna', 'A|b']);
  assert.deepEqual(s.map((x) => [x.normalized, x.exists, x.invalid, x.revid]), [['Dhaka', true, false, 7], ['Khulna', false, false, 0], ['A|b', false, true, 0]]);
});

test('plannedText for each mode', () => {
  assert.equal(plannedText('create', null, 'x'), 'x');
  assert.equal(plannedText('create', 'old', 'x'), null);
  assert.equal(plannedText('append', 'old\n', 'x'), 'old\n\nx');
  assert.equal(plannedText('prepend', '\nold', 'x'), 'x\n\nold');
  assert.equal(plannedText('overwrite', 'old', 'x'), 'x');
});

test('writePage sends createonly and treats articleexists as skipped', async () => {
  const sent: URLSearchParams[] = [];
  stub = stubFetch({
    [bn.api]: (p) => {
      if (p.get('meta') === 'tokens') return { query: { tokens: { csrftoken: 'c' } } };
      sent.push(p);
      if (p.get('title') === 'Old') return { error: { code: 'articleexists', info: 'exists' } };
      return { edit: { result: 'Success', title: p.get('title'), newrevid: 9, new: true } };
    },
  });
  const a = await writePage(bn, token, { title: 'New', text: 'x', mode: 'create', summary: 's' });
  assert.deepEqual(a, { title: 'New', revid: 9, nochange: false, skipped: false, created: true });
  assert.equal(sent[0].get('createonly'), '1');
  const b = await writePage(bn, token, { title: 'Old', text: 'x', mode: 'create', summary: 's' });
  assert.equal(b.skipped, true);
});

test('writePage appends with nocreate and falls back to create on a missing page', async () => {
  const sent: URLSearchParams[] = [];
  stub = stubFetch({
    [bn.api]: (p) => {
      if (p.get('meta') === 'tokens') return { query: { tokens: { csrftoken: 'c' } } };
      sent.push(p);
      if (p.get('nocreate')) return { error: { code: 'missingtitle', info: 'missing' } };
      return { edit: { result: 'Success', title: p.get('title'), newrevid: 3 } };
    },
  });
  const r = await writePage(bn, token, { title: 'X', text: 'add', mode: 'append', summary: 's' });
  assert.equal(sent[0].get('appendtext'), '\n\nadd');
  assert.equal(sent[1].get('createonly'), '1');
  assert.equal(sent[1].get('text'), 'add');
  assert.equal(r.revid, 3);
});
