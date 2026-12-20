import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { call, chunks, WikiError } from './http';
import { stubFetch } from './test/fake';

const API = 'https://test.wikipedia.org/w/api.php';
let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

test('short requests use GET with json defaults', async () => {
  stub = stubFetch({ [API]: () => ({ ok: true }) });
  assert.deepEqual(await call(API, { action: 'query', titles: 'A', redirects: true, skip: false, gone: undefined }), { ok: true });
  const c = stub.calls[0];
  assert.equal(c.method, 'GET');
  assert.equal(c.params.get('format'), 'json');
  assert.equal(c.params.get('formatversion'), '2');
  assert.equal(c.params.get('redirects'), '1');
  assert.equal(c.params.has('skip'), false);
  assert.equal(c.params.has('gone'), false);
});

test('switches to POST when the query string exceeds 1800 chars', async () => {
  stub = stubFetch({ [API]: () => ({ ok: true }) });
  const titles = Array.from({ length: 50 }, (_, i) => `Some fairly long page title number ${i}`).join('|');
  await call(API, { action: 'query', titles });
  await call(API, { action: 'query', titles: 'Short' });
  assert.equal(stub.calls[0].method, 'POST');
  assert.equal(stub.calls[0].params.get('titles'), titles);
  assert.equal(stub.calls[1].method, 'GET');
});

test('retries on 429 then succeeds', async () => {
  let n = 0;
  stub = stubFetch({ [API]: () => (++n < 3 ? new Response('slow down', { status: 429, headers: { 'retry-after': '0.001' } }) : { done: n }) });
  assert.deepEqual(await call(API, { action: 'query' }), { done: 3 });
  assert.equal(stub.calls.length, 3);
});

test('API errors become WikiError with the code', async () => {
  stub = stubFetch({ [API]: () => ({ error: { code: 'badtoken', info: 'Invalid CSRF token.' } }) });
  await assert.rejects(call(API, { action: 'edit' }), (e: unknown) => e instanceof WikiError && e.code === 'badtoken' && e.message === 'Invalid CSRF token.');
});

test('chunks splits lists', () => {
  assert.deepEqual(chunks([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(chunks([]), []);
});
