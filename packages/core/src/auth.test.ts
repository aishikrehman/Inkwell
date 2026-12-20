import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seal, unseal } from './auth';

process.env.SESSION_SECRET = 'test-secret-one';

test('seal and unseal round trip', () => {
  const token = { v: 1, key: 'k', secret: 's', nested: { a: [1, 2, 'ক'] } };
  const sealed = seal(token);
  assert.notEqual(sealed, seal(token));
  assert.ok(!sealed.includes('secret'));
  assert.deepEqual(unseal(sealed), token);
});

test('tampered, empty or foreign values unseal to null', () => {
  const sealed = seal({ v: 2, accessToken: 'abc' });
  const b = Buffer.from(sealed, 'base64');
  for (const i of [0, 15, b.length - 1]) {
    const t = Buffer.from(b);
    t[i] ^= 1;
    assert.equal(unseal(t.toString('base64')), null);
  }
  assert.equal(unseal(''), null);
  assert.equal(unseal(null), null);
  assert.equal(unseal(undefined), null);
  assert.equal(unseal('not base64 at all'), null);
  process.env.SESSION_SECRET = 'test-secret-two';
  try {
    assert.equal(unseal(sealed), null);
  } finally {
    process.env.SESSION_SECRET = 'test-secret-one';
  }
  assert.deepEqual(unseal(sealed), { v: 2, accessToken: 'abc' });
});
