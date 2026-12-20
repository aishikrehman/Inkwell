import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { redirectLinks, redirectTargetOf, redirectReport, resolveRedirects, retargetText, splitFragment, tagRedirectText } from './redirects';
import { bn, en, stubFetch } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

test('redirect text helpers work with any magic word', () => {
  assert.equal(redirectTargetOf('#পুনর্নির্দেশ [[ঢাকা_শহর#ইতিহাস]]\n[[বিষয়শ্রেণী:X]]'), 'ঢাকা শহর#ইতিহাস');
  assert.equal(redirectTargetOf('Not a redirect [[A]]'), null);
  assert.equal(retargetText('#REDIRECT [[B]]\n{{R from move}}', 'C#Top'), '#REDIRECT [[C#Top]]\n{{R from move}}');
  assert.throws(() => retargetText('Plain text', 'C'));
  assert.deepEqual(splitFragment('A#b c'), { page: 'A', fragment: 'b c' });
  assert.equal(tagRedirectText('#REDIRECT [[X]]', 'Db-r1', 'top'), '{{Db-r1}}\n#REDIRECT [[X]]');
  assert.equal(tagRedirectText('#REDIRECT [[X]]\n', '{{Delete|reason}}', 'bottom'), '#REDIRECT [[X]]\n{{Delete|reason}}\n');
});

test('redirectReport pages through querypage and keeps cache info', async () => {
  let n = 0;
  stub = stubFetch({ [en.api]: (p) => {
    assert.equal(p.get('qppage'), 'DoubleRedirects');
    n++;
    return n === 1
      ? { continue: { qpoffset: 2, continue: '-||' }, query: { querypage: { cached: true, cachedtimestamp: '2026-12-20T00:00:00Z', results: [{ title: 'A' }, { title: 'B' }] } } }
      : { query: { querypage: { cached: true, results: [{ title: 'B' }, { title: 'C' }] } } };
  } });
  assert.deepEqual(await redirectReport(en, 'DoubleRedirects', 10), { titles: ['A', 'B', 'C'], cached: true, cachedAt: '2026-12-20T00:00:00Z' });
});

test('resolveRedirects finds the final target and keeps the section', async () => {
  const texts: Record<string, string> = {
    A: '#REDIRECT [[B]]',
    D: '#REDIRECT [[B#Own]]',
    S: '#REDIRECT [[C]]',
    L1: '#REDIRECT [[L2]]',
    L2: '#REDIRECT [[L1]]',
    X: '#REDIRECT [[Nowhere]]',
    P: 'Plain page',
  };
  stub = stubFetch({ [en.api]: (p) => {
    const titles = p.get('titles')!.split('|');
    if (p.get('prop') === 'revisions|info') {
      return { query: { pages: titles.map((t, i) => (texts[t]
        ? { title: t, ns: 0, ...(t !== 'P' && { redirect: true }), revisions: [{ revid: 100 + i, slots: { main: { content: texts[t] } } }] }
        : { title: t, missing: true })) } };
    }
    assert.ok(p.get('redirects'));
    return { query: {
      redirects: [
        { from: 'A', to: 'B' }, { from: 'B', to: 'C', tofragment: 'Sec' }, { from: 'D', to: 'B', tofragment: 'Own' },
        { from: 'S', to: 'C' }, { from: 'L1', to: 'L2' }, { from: 'L2', to: 'L1' }, { from: 'X', to: 'Nowhere' },
      ],
      pages: [{ title: 'C', ns: 0, pageid: 5 }, { title: 'Nowhere', missing: true }],
    } };
  } });
  const rows = await resolveRedirects(en, ['A', 'D', 'S', 'L1', 'X', 'P', 'Q']);
  const by = Object.fromEntries(rows.map((r) => [r.title, r]));
  assert.equal(by.A.status, 'fix');
  assert.equal(by.A.target, 'C#Sec');
  assert.deepEqual(by.A.chain, ['B', 'C']);
  assert.equal(by.D.target, 'C#Own');
  assert.equal(by.S.status, 'single');
  assert.equal(by.L1.status, 'loop');
  assert.equal(by.X.status, 'broken');
  assert.equal(by.P.status, 'notredirect');
  assert.equal(by.Q.status, 'missing');
  assert.equal(by.A.revid, 100);
});

test('redirectLinks lists pages that link through redirects', async () => {
  stub = stubFetch({ [bn.api]: (p) => {
    if (p.get('prop') === 'redirects') return { query: { pages: [{ title: 'ঢাকা', redirects: [{ title: 'ঢাকা শহর', fragment: 'ইতিহাস' }, { title: 'Dhaka' }, { title: 'Empty' }] }] } };
    assert.equal(p.get('lhshow'), '!redirect');
    return { query: { pages: [
      { title: 'ঢাকা শহর', linkshere: [{ title: 'ক' }] },
      { title: 'Dhaka', linkshere: [{ title: 'খ' }, { title: 'গ' }] },
      { title: 'Empty' },
    ] } };
  } });
  const r = await redirectLinks(bn, 'ঢাকা');
  assert.equal(r.total, 3);
  assert.equal(r.truncated, false);
  assert.deepEqual(r.redirects, [
    { redirect: 'Dhaka', fragment: '', links: ['খ', 'গ'] },
    { redirect: 'ঢাকা শহর', fragment: 'ইতিহাস', links: ['ক'] },
  ]);
});
