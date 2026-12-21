import { SUMMARY_TAIL } from '@wi/shared';
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { applySpelling, applyTypoPlan, checkTypos, foldWord, loadTypoList, parseTypoList, readUserTypoRules, spellingGroups, typoHits, compileTypos, typoSummary, localizeBn } from './typos';
import { runTransform } from './transforms';
import { bn, en, stubFetch } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

const LIST = `<!-- <Typo word="off" find="\\bofff\\b" replace="off" /> -->
<Typo word="the" find="\\b(T|t)eh\\b" replace="$1he" />
<Typo word="receive" find="\\b(R|r)ecieve\\b" replace="$1eceive" />
<Typo word="x" find="(?i)bad" replace="good" />`;

const listHandler = (site: typeof en, content: string) => (p: URLSearchParams) => {
  if (p.get('list') === 'allpages') return { query: { allpages: [{ title: 'Wikipedia:AutoWikiBrowser/Typos' }] } };
  if (p.get('titles')) return { query: { pages: [{ title: p.get('titles'), revisions: [{ revid: 7, slots: { main: { content } } }] }] } };
  throw new Error(`Unexpected ${p} on ${site.dbname}`);
};

test('parses an AWB typo list and skips commented and unsupported rules', () => {
  const rules = parseTypoList(LIST);
  assert.equal(rules.length, 3);
  const { compiled, skipped } = compileTypos(rules);
  assert.equal(compiled.length, 2);
  assert.equal(skipped.length, 1);
});

test('finds typos in prose only and keeps links, templates and URLs', () => {
  const { compiled } = compileTypos(parseTypoList(LIST));
  const text = 'Teh cat [[teh dog]] {{teh}} http://teh.org and teh end, recieve.';
  const hits = typoHits(text, [{ source: 'x', compiled }]);
  assert.deepEqual(hits.map((h) => [h.from, h.to]), [['Teh', 'The'], ['teh', 'the'], ['recieve', 'receive']]);
  assert.ok(hits[0].after.startsWith(' cat'));
  const r = applyTypoPlan(text, { typos: hits });
  assert.equal(r.text, 'The cat [[teh dog]] {{teh}} http://teh.org and the end, receive.');
  assert.equal(r.typos, 3);
});

test('a stale pick is skipped instead of breaking the text', () => {
  const r = applyTypoPlan('abc teh', { typos: [{ start: 4, end: 7, from: 'teh', to: 'the' }, { start: 0, end: 3, from: 'xyz', to: 'q' }] });
  assert.equal(r.text, 'abc the');
  assert.equal(r.skipped, 1);
});

test('user rules: "find => replace" lines, bad regex refused', () => {
  const rules = readUserTypoRules('# mine\nকরিয়াছে => করেছে\n\\bfoo\\b => bar');
  assert.equal(rules.length, 2);
  assert.throws(() => readUserTypoRules('(oops => x'));
  assert.throws(() => readUserTypoRules('no arrow here'));
});

test('folds Bangla spelling variants into one group, ignoring templates', () => {
  assert.equal(foldWord('শ্রেণী'), foldWord('শ্রেণি'));
  assert.equal(foldWord('বাংলা'), 'বাংলা');
  const text = 'শ্রেণী এক। শ্রেণি দুই। শ্রেণি তিন। {{শ্রেণী}} [[শ্রেণী]]';
  const groups = spellingGroups(text);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].forms.map((f) => [f.text, f.count]), [['শ্রেণি', 2], ['শ্রেণী', 1]]);
  const r = applySpelling(text, [{ forms: ['শ্রেণী', 'শ্রেণি'], to: 'শ্রেণি' }]);
  assert.equal(r.text, 'শ্রেণি এক। শ্রেণি দুই। শ্রেণি তিন। {{শ্রেণী}} [[শ্রেণী]]');
  assert.equal(r.count, 1);
});

test('non-Bangla words group by diacritics and hyphens', () => {
  const g = spellingGroups('A café near the cafe, by e-mail or email. Cafe starts here.');
  assert.deepEqual(g.map((x) => x.forms.map((f) => f.text).sort()), [['cafe', 'café'], ['e-mail', 'email']]);
});

test('Bangla localisation runs only the chosen rules on prose', () => {
  const r = applyTypoPlan('সাল 1971 ও {{x|1971}}', { localize: ['digits'] });
  assert.equal(r.text, 'সাল ১৯৭১ ও {{x|1971}}');
  assert.equal(r.counts.digits, 1);
  assert.equal(localizeBn('January 5', { months: true }).text.includes('জানুয়ারি'), true);
});

test('loads the wiki typo list once and reports missing lists', async () => {
  let n = 0;
  stub = stubFetch({ [en.api]: (p) => { n++; return listHandler(en, LIST)(p); }, [bn.api]: (p) => (p.get('list') === 'allpages' ? { query: { allpages: [] } } : { query: { pages: [] } }) });
  const a = await loadTypoList(en, null, true);
  assert.equal(a?.page, 'Wikipedia:AutoWikiBrowser/Typos');
  assert.equal(a?.compiled.length, 2);
  const calls = n;
  await loadTypoList(en);
  assert.equal(n, calls);
  const check = await checkTypos(bn, 'ভুল', { lists: [{ wiki: 'bnwiki' }] }, async () => bn);
  assert.equal(check.lists[0].error, 'nolist');
  assert.ok(check.localize, 'Bangla wiki gets localisation rules by default');
});

test('typos transform fixes all hits from the wiki list and user rules', async () => {
  stub = stubFetch({ [en.api]: listHandler(en, LIST) });
  const r = await runTransform('typos', { target: en }, 'Teh end. Colour.', { rules: ['Colour => Color'] });
  assert.equal(r.text, 'The end. Color.');
  assert.equal(r.changes.filter((c) => c.kind === 'typo').length, 2);
  assert.ok(r.summary.endsWith(SUMMARY_TAIL));
  const none = await runTransform('typos', { target: en }, 'Fine text.', {});
  assert.deepEqual(none.changes, []);
  assert.equal(none.text, 'Fine text.');
});

test('typos transform with picks, spelling and localisation writes a Bangla summary', async () => {
  const text = 'শ্রেণী ও শ্রেণি 1971';
  const r = await runTransform('typos', { target: bn }, text, { typos: [], spelling: [{ forms: ['শ্রেণী', 'শ্রেণি'], to: 'শ্রেণি' }], localize: ['digits'] });
  assert.equal(r.text, 'শ্রেণি ও শ্রেণি ১৯৭১');
  assert.match(r.summary, /বানানে সমতা/);
  assert.equal(typoSummary('en', { typos: 0, spelling: 0, localized: 0 }), 'Typo fixes');
});
