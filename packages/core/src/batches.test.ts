import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { pagePrior, reverseBatchItem, rollbackReason } from './batches';
import type { Token } from './auth';
import { en, stubFetch } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

const token: Token = { v: 2, accessToken: 'x', refreshToken: null, expiresAt: 0 };
const none = new Set<string>();

function wiki(handle: (p: URLSearchParams) => unknown) {
  return stubFetch({ [en.api]: (p) => (p.get('meta') === 'tokens' ? { query: { tokens: { csrftoken: 'tok+\\' } } } : handle(p)) });
}

test('pagePrior reads existence, revision and protection', async () => {
  stub = stubFetch({ [en.api]: () => ({ query: { pages: [{ title: 'A', lastrevid: 7, protection: [{ type: 'edit', level: 'sysop', expiry: 'infinity' }] }] } }) });
  assert.deepEqual(await pagePrior(en, 'A'), { title: 'A', exists: true, revid: 7, protection: [{ type: 'edit', level: 'sysop', expiry: 'infinity' }] });
  stub.restore();
  stub = stubFetch({ [en.api]: () => ({ query: { pages: [{ title: 'B', missing: true }] } }) });
  assert.equal((await pagePrior(en, 'B')).exists, false);
});

test('edit rollback re-saves the parent revision when the batch edit is still the latest', async () => {
  const edits: URLSearchParams[] = [];
  stub = wiki((p) => {
    if (p.get('action') === 'edit') { edits.push(p); return { edit: { result: 'Success', newrevid: 12 } }; }
    if (p.get('revids') === '9') return { query: { pages: [{ revisions: [{ slots: { main: { content: 'old text' } } }] }] } };
    return { query: { pages: [{ title: 'A', revisions: [{ revid: 10, parentid: 9 }] }] } };
  });
  const r = await reverseBatchItem(en, token, { op: 'edit', title: 'A', revid: 10 }, 'Rollback', none);
  assert.deepEqual(r, { status: 'done', revid: 12 });
  assert.equal(edits[0].get('text'), 'old text');
  assert.equal(edits[0].get('baserevid'), '10');
});

test('edit rollback is a conflict when someone edited after the batch', async () => {
  stub = wiki(() => ({ query: { pages: [{ title: 'A', revisions: [{ revid: 11, parentid: 10 }] }] } }));
  assert.deepEqual(await reverseBatchItem(en, token, { op: 'edit', title: 'A', revid: 10 }, 'R', none), { status: 'conflict', note: 'edited' });
});

test('edit rollback of a created page deletes it only with the delete right', async () => {
  const actions: string[] = [];
  stub = wiki((p) => {
    actions.push(p.get('action')!);
    return p.get('action') === 'delete' ? { delete: { title: 'A' } } : { query: { pages: [{ title: 'A', revisions: [{ revid: 10, parentid: 0 }] }] } };
  });
  assert.equal((await reverseBatchItem(en, token, { op: 'edit', title: 'A', revid: 10 }, 'R', none)).note, 'created');
  assert.deepEqual(await reverseBatchItem(en, token, { op: 'edit', title: 'A', revid: 10 }, 'R', new Set(['delete'])), { status: 'done', note: 'deleted' });
  assert.ok(actions.includes('delete'));
});

test('no-change edits are skipped without calls', async () => {
  stub = wiki(() => { throw new Error('no call expected'); });
  assert.equal((await reverseBatchItem(en, token, { op: 'edit', title: 'A', revid: null }, 'R', none)).status, 'skipped');
});

test('move rollback moves back and reports a taken title as a conflict', async () => {
  let seen: URLSearchParams | null = null;
  stub = wiki((p) => { seen = p; return { move: { from: 'B', to: 'A' } }; });
  assert.equal((await reverseBatchItem(en, token, { op: 'move', title: 'A', target: 'B' }, 'R', new Set(['suppressredirect']))).status, 'done');
  assert.equal(seen!.get('from'), 'B');
  assert.equal(seen!.get('to'), 'A');
  assert.equal(seen!.get('noredirect'), '1');
  stub.restore();
  stub = stubFetch({ [en.api]: (p) => (p.get('meta') === 'tokens' ? { query: { tokens: { csrftoken: 't' } } } : { error: { code: 'articleexists', info: 'exists' } }) });
  assert.deepEqual(await reverseBatchItem(en, token, { op: 'move', title: 'A', target: 'B' }, 'R', none), { status: 'conflict', note: 'taken' });
});

test('delete rollback undeletes and restores protection', async () => {
  const calls: Record<string, string>[] = [];
  stub = wiki((p) => {
    if (p.get('action') === 'query') return { query: { pages: [{ title: 'A', missing: true }] } };
    calls.push(Object.fromEntries(p));
    return {};
  });
  const r = await reverseBatchItem(en, token, { op: 'delete', title: 'A', protection: [{ type: 'edit', level: 'sysop', expiry: 'infinity' }, { type: 'move', level: 'sysop', expiry: '2030-01-01T00:00:00Z' }] }, 'R', none);
  assert.equal(r.status, 'done');
  assert.equal(calls[0].action, 'undelete');
  assert.equal(calls[1].action, 'protect');
  assert.equal(calls[1].protections, 'edit=sysop|move=sysop');
  assert.equal(calls[1].expiry, 'infinity|2030-01-01T00:00:00Z');
});

test('delete rollback is a conflict when the page was re-created', async () => {
  stub = wiki(() => ({ query: { pages: [{ title: 'A', lastrevid: 3 }] } }));
  assert.deepEqual(await reverseBatchItem(en, token, { op: 'delete', title: 'A' }, 'R', none), { status: 'conflict', note: 'recreated' });
});

test('protect rollback restores old levels and clears new types', async () => {
  let seen: URLSearchParams | null = null;
  stub = wiki((p) => { seen = p; return { protect: {} }; });
  await reverseBatchItem(en, token, { op: 'protect', title: 'File:A.jpg', protection: [{ type: 'move', level: 'autoconfirmed', expiry: 'infinity' }], applied: ['upload', 'move'] }, 'R', none);
  assert.equal(seen!.get('protections'), 'move=autoconfirmed|upload=all');
  assert.equal(seen!.get('expiry'), 'infinity|infinite');
});

test('rollbackReason uses the wiki language', () => {
  assert.equal(rollbackReason('bn', 4, ' · X'), 'ব্যাচ #4 পূর্বাবস্থায় ফেরত · X');
  assert.equal(rollbackReason('fr', 4, ''), 'Rollback of batch #4');
});
