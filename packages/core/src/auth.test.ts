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

test('edit with undo sends undo instead of text', async () => {
  const { stubFetch } = await import('./test/fake');
  const { edit } = await import('./auth');
  const api = 'https://xx.example.org/w/api.php';
  const stub = stubFetch({
    [api]: (p) => {
      if (p.get('meta') === 'tokens') return { query: { tokens: { csrftoken: 'c+\\' } } };
      assert.equal(p.get('undo'), '42');
      assert.equal(p.get('text'), null);
      assert.equal(p.get('nocreate'), '1');
      return { edit: { result: 'Success', title: 'A', newrevid: 43 } };
    },
  });
  try {
    const r = await edit(api, { v: 2, accessToken: 'x', refreshToken: null, expiresAt: 0 }, { title: 'A', summary: 's', undo: 42 });
    assert.equal(r.revid, 43);
    assert.equal(r.nochange, false);
  } finally {
    stub.restore();
  }
});
