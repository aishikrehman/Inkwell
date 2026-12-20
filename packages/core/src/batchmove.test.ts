import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { checkMoves, canMoveStatus, movePage, parseMovePairs, moveRights } from './batchmove';
import type { Token } from './auth';
import { en, stubFetch } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

const token: Token = { v: 2, accessToken: 'x', refreshToken: null, expiresAt: 0 };

test('parseMovePairs reads pipe and tab lines and reports bad ones', () => {
  const r = parseMovePairs('Old_one|New one\n\nA\tB\nbroken line\nX|Y|Z\n  C | D  ');
  assert.deepEqual(r.pairs, [{ from: 'Old one', to: 'New one' }, { from: 'A', to: 'B' }, { from: 'C', to: 'D' }]);
  assert.deepEqual(r.bad, [4, 5]);
});

test('moveRights reads userinfo rights', async () => {
  stub = stubFetch({ [en.api]: (p) => {
    assert.equal(p.get('meta'), 'userinfo');
    return { query: { userinfo: { name: 'Me', rights: ['edit', 'move', 'suppressredirect'] } } };
  } });
  const r = await moveRights(en.api, token);
  assert.equal(r.name, 'Me');
  assert.equal(r.canMove, true);
  assert.equal(r.canSuppress, true);
  assert.equal(r.canMoveSubpages, false);
});

test('checkMoves sorts pairs into statuses', async () => {
  stub = stubFetch({ [en.api]: (p) => {
    if (p.get('redirects')) return { query: { redirects: [{ from: 'R', to: 'A' }, { from: 'R2', to: 'Elsewhere' }], pages: [] } };
    assert.equal(p.get('inprop'), 'protection|talkid');
    return { query: {
      normalized: [{ from: 'a', to: 'A' }],
      pages: [
        { title: 'A', ns: 0, pageid: 1, talkid: 9, protection: [{ type: 'move', level: 'sysop' }, { type: 'edit', level: 'autoconfirmed' }] },
        { title: 'B', ns: 0, missing: true, protection: [{ type: 'create', level: 'sysop' }] },
        { title: 'R', ns: 0, pageid: 2, redirect: true },
        { title: 'R2', ns: 0, pageid: 3, redirect: true },
        { title: 'C', ns: 0, pageid: 4 },
        { title: 'Gone', ns: 0, missing: true },
        { title: 'Bad[', invalid: true },
      ],
    } };
  } });
  const rows = await checkMoves(en, [
    { from: 'a', to: 'B' },
    { from: 'A', to: 'R' },
    { from: 'A', to: 'R2' },
    { from: 'A', to: 'C' },
    { from: 'Gone', to: 'B' },
    { from: 'A', to: 'a' },
    { from: 'A', to: 'Bad[' },
    { from: 'C', to: 'B' },
  ]);
  assert.deepEqual(rows.map((r) => r.status), ['ok', 'overredirect', 'exists', 'exists', 'missing', 'same', 'invalid', 'duplicate']);
  assert.deepEqual(rows[0].protection, ['move=sysop']);
  assert.deepEqual(rows[0].targetProtection, ['create=sysop']);
  assert.equal(rows[0].talk, true);
  assert.equal(canMoveStatus('overredirect'), true);
  assert.equal(canMoveStatus('exists'), false);
});

test('movePage sends the options and reads the answer', async () => {
  stub = stubFetch({ [en.api]: (p) => {
    if (p.get('meta') === 'tokens') return { query: { tokens: { csrftoken: 'T+\\' } } };
    assert.equal(p.get('action'), 'move');
    assert.equal(p.get('noredirect'), '1');
    assert.equal(p.get('movetalk'), '1');
    assert.equal(p.get('movesubpages'), null);
    assert.equal(p.get('watchlist'), 'watch');
    assert.equal(p.get('token'), 'T+\\');
    return { move: { from: 'A', to: 'B', reason: 'r', talkfrom: 'Talk:A', talkto: 'Talk:B', subpages: [{ from: 'A/1', to: 'B/1' }, { errors: [{ code: 'articleexists', message: 'exists' }] }] } };
  } });
  const r = await movePage(en.api, token, { from: 'A', to: 'B', reason: 'r', noredirect: true, movetalk: true, watch: true });
  assert.deepEqual(r, { from: 'A', to: 'B', talkFrom: 'Talk:A', talkTo: 'Talk:B', subpages: [{ from: 'A/1', to: 'B/1' }], redirect: false, errors: ['exists'] });
});
