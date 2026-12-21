import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { bisectBlame, blameText, blameCompare, blameHistory, wikiwhoMatch, blameNormalize, blameMatcher, wikiwhoLang } from './blame';
import { bn, en, makeSite, stubFetch } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

function history(contents: string[]) {
  return contents.map((text, i) => ({ revid: 1000 + i, parentid: i ? 999 + i : 0, timestamp: `2020-01-${String((i % 28) + 1).padStart(2, '0')}T00:00:00Z`, user: `U${i}`, comment: `edit ${i}`, size: text.length, sha1: `sha-${text}`, text }));
}

function wikiRoutes(revs: ReturnType<typeof history>, pageTitle = 'Page') {
  return (p: URLSearchParams) => {
    assert.equal(p.get('action'), 'query');
    if (p.get('titles')) {
      const newest = [...revs].reverse();
      const start = Number(p.get('rvcontinue') || 0);
      const limit = Number(p.get('rvlimit'));
      const part = newest.slice(start, start + limit).map(({ text, ...r }) => r);
      return { ...(start + limit < newest.length && { continue: { rvcontinue: String(start + limit), continue: '||' } }), query: { pages: [{ title: pageTitle, ns: 0, revisions: part }] } };
    }
    const ids = p.get('revids')!.split('|').map(Number);
    const props = p.get('rvprop') || '';
    return { query: { pages: [{ title: pageTitle, revisions: ids.map((id) => revs.find((r) => r.revid === id)).filter(Boolean).map((r) => ({
      revid: r!.revid, parentid: r!.parentid, size: r!.size, user: r!.user, timestamp: r!.timestamp, comment: r!.comment, tags: [],
      ...(props.includes('content') && { slots: { main: { content: r!.text } } }),
    })) }] } };
  };
}

test('text helpers', () => {
  assert.equal(blameNormalize('  a \n\u00a0b  '), 'a b');
  assert.equal(blameNormalize(' a ', true), ' a ');
  assert.ok(blameMatcher('foo   bar')('x foo\nbar y'));
  assert.ok(!blameMatcher('foo bar', true)('x foo\nbar y'));
  assert.equal(wikiwhoLang(en), 'en');
  assert.equal(wikiwhoLang(bn), null);
  assert.equal(wikiwhoLang(makeSite({ dbname: 'enwiktionary', lang: 'en', host: 'en.wiktionary.org', ns: [] })), null);
});

test('bisect finds the first revision that has the text', async () => {
  const contents = Array.from({ length: 200 }, (_, i) => (i >= 137 ? `start NEEDLE ${i}` : `start ${i}`));
  const revs = history(contents);
  let fetched = 0;
  const r = await bisectBlame(revs, blameMatcher('NEEDLE'), async (ids) => { fetched += ids.length; return new Map(ids.map((id) => [id, revs.find((x) => x.revid === id)!.text])); });
  assert.equal(r.latest, 137);
  assert.equal(r.earliest, 137);
  assert.ok(r.inLatest);
  assert.ok(r.requests <= 20, `requests ${r.requests}`);
  assert.ok(fetched < 80);
});

test('bisect handles removed and re-added text', async () => {
  const contents = Array.from({ length: 300 }, (_, i) => (i >= 40 && i < 120) || i >= 250 ? `x NEEDLE ${i}` : `x ${i}`);
  const revs = history(contents);
  const r = await bisectBlame(revs, blameMatcher('NEEDLE'), async (ids) => new Map(ids.map((id) => [id, revs.find((x) => x.revid === id)!.text])));
  assert.equal(r.latest, 250);
  assert.equal(r.earliest, 40);
});

test('bisect finds text that is gone now, and stops at the budget', async () => {
  const contents = Array.from({ length: 100 }, (_, i) => (i >= 30 && i < 70 ? `y NEEDLE ${i}` : `y ${i}`));
  const revs = history(contents);
  const get = async (ids: number[]) => new Map(ids.map((id) => [id, revs.find((x) => x.revid === id)!.text]));
  const r = await bisectBlame(revs, blameMatcher('NEEDLE'), get);
  assert.equal(r.inLatest, false);
  assert.equal(r.latest, 30);
  const cut = await bisectBlame(revs, blameMatcher('NEEDLE'), get, { maxRequests: 2 });
  assert.equal(cut.exhausted, true);
  assert.ok(cut.requests <= 2);
  const none = await bisectBlame(revs, blameMatcher('ABSENT'), get);
  assert.equal(none.latest, -1);
});

test('bisect uses sha1 to skip identical revisions', async () => {
  const contents = Array.from({ length: 64 }, (_, i) => (i >= 10 ? 'same NEEDLE' : 'same'));
  const revs = history(contents);
  const r = await bisectBlame(revs, blameMatcher('NEEDLE'), async (ids) => new Map(ids.map((id) => [id, revs.find((x) => x.revid === id)!.text])));
  assert.equal(r.latest, 10);
  assert.ok(r.checked > r.requests);
});

test('wikiwhoMatch maps text to WikiWho tokens and finds re-additions', () => {
  const tokens = [
    { str: 'the', o_rev_id: 1, in: [], out: [] },
    { str: 'quick', o_rev_id: 5, in: [], out: [] },
    { str: 'brown', o_rev_id: 5, in: [9], out: [7] },
    { str: 'fox', o_rev_id: 6, in: [], out: [] },
    { str: '.', o_rev_id: 1, in: [], out: [] },
  ];
  const m = wikiwhoMatch(tokens, 'Quick  Brown fox')!;
  assert.equal(m.tokens, 3);
  assert.deepEqual([...m.origins.entries()], [[5, 2], [6, 1]]);
  assert.equal(m.lastIn, 9);
  assert.equal(m.firstOrigin, 5);
  assert.equal(wikiwhoMatch(tokens, 'lazy dog'), null);
});

test('blameText uses WikiWho on a covered wiki', async () => {
  const revs = history(['a', 'a b', 'a b c']);
  stub = stubFetch({
    'https://wikiwho-api.wmcloud.org/en/api/v1.0.0-beta/latest_rev_content/Some_page/': () => ({
      success: true,
      revisions: [{ '1002': { time: 'x', tokens: [{ str: 'a', o_rev_id: 1000, in: [], out: [] }, { str: 'b', o_rev_id: 1001, in: [], out: [] }, { str: 'c', o_rev_id: 1002, in: [], out: [] }] } }],
    }),
    [en.api]: wikiRoutes(revs, 'Some page'),
  });
  const r = await blameText(en, 'Some page', 'B C');
  assert.equal(r.method, 'wikiwho');
  assert.ok(r.found);
  assert.equal(r.added?.revid, 1002);
  assert.equal(r.added?.delta, 2);
  assert.equal(r.first?.revid, 1001);
  assert.equal(r.parts.length, 2);
  assert.ok(stub.calls[0].params.get('o_rev_id') === 'true' && stub.calls[0].params.get('in') === 'true');
});

test('blameText falls back to bisecting when WikiWho fails or the wiki is not covered', async () => {
  const contents = Array.from({ length: 30 }, (_, i) => (i >= 12 ? `পাঠ্য নতুন বাক্য ${i}` : `পাঠ্য ${i}`));
  const revs = history(contents);
  stub = stubFetch({ [bn.api]: wikiRoutes(revs, 'পাতা') });
  const r = await blameText(bn, 'পাতা', 'নতুন বাক্য', { depth: 100 });
  assert.equal(r.method, 'bisect');
  assert.equal(r.fallback, 'unsupported');
  assert.equal(r.added?.revid, 1012);
  assert.equal(r.added?.user, 'U12');
  assert.equal(r.revisions, 30);
  assert.ok(r.requests >= 2);
  stub.restore();

  stub = stubFetch({
    'https://wikiwho-api.wmcloud.org/en/api/v1.0.0-beta/latest_rev_content/P/': () => new Response('{"success":false,"message":"busy"}', { status: 503 }),
    [en.api]: wikiRoutes(history(['one', 'one two']), 'P'),
  });
  const f = await blameText(en, 'P', 'two');
  assert.equal(f.method, 'bisect');
  assert.equal(f.fallback, 'failed');
  assert.equal(f.added?.revid, 1001);
  await assert.rejects(() => blameText(en, 'P', '   '));
});

test('blameHistory pages, orders oldest first and computes size changes', async () => {
  const revs = history(Array.from({ length: 7 }, (_, i) => 'x'.repeat(10 + i * 3)));
  stub = stubFetch({ [en.api]: (p) => (p.get('titles') ? wikiRoutes(revs)(p) : wikiRoutes(revs)(p)) });
  const h = await blameHistory(en, 'Page', 5);
  assert.equal(h.revs.length, 5);
  assert.equal(h.more, true);
  assert.deepEqual(h.revs.map((r) => r.revid), [1002, 1003, 1004, 1005, 1006]);
  assert.deepEqual(h.revs.map((r) => r.delta), [3, 3, 3, 3, 3]);
  const all = await blameHistory(en, 'Page', 500);
  assert.equal(all.more, false);
  assert.equal(all.revs[0].delta, 10);
});

test('blameCompare uses action=compare, or the text of the first revision', async () => {
  const revs = history(['first text', 'second']);
  stub = stubFetch({ [en.api]: (p) => (p.get('action') === 'compare' ? { compare: { body: `<tr><td>${p.get('fromrev')}-${p.get('torev')}</td></tr>` } } : wikiRoutes(revs)(p)) });
  assert.deepEqual(await blameCompare(en, 1000, 1001), { from: 1000, to: 1001, html: '<tr><td>1000-1001</td></tr>', firstText: null });
  assert.equal((await blameCompare(en, 0, 1000)).firstText, 'first text');
});
