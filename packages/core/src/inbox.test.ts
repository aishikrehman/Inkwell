import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crossWikiNotifications, crossWikiWatchlist, noteKind, plainText, toNote, toWatchRow } from './inbox';
import { addWikis } from './sites';
import { stubFetch } from './test/fake';
import type { Token } from './auth';

const token: Token = { v: 2, accessToken: 'x', refreshToken: null, expiresAt: 0 };

test('note kinds and plain text', () => {
  assert.equal(noteKind('mention', 'mention'), 'mention');
  assert.equal(noteKind('edit-user-talk', 'edit-user-talk'), 'talk');
  assert.equal(noteKind('edit-thank', 'edit-thank'), 'thanks');
  assert.equal(noteKind('reverted', 'reverted'), 'reverted');
  assert.equal(noteKind('welcome', 'system'), 'other');
  assert.equal(plainText('<b>A</b>&nbsp;&amp; B'), 'A & B');
});

test('notes and watchlist rows', () => {
  const n = toNote({ id: 4, type: 'edit-thank', category: 'edit-thank', timestamp: { utciso8601: '2026-12-20T10:00:00Z' }, title: { full: 'X' }, agent: { name: 'A' }, read: '2026', revid: 9, '*': { header: '<b>A</b> thanked you', links: { primary: { url: '/wiki/X' } } } }, 'bnwiki', 'https://bn.wikipedia.org');
  assert.equal(n.key, 'n:bnwiki:4');
  assert.equal(n.kind, 'thanks');
  assert.equal(n.read, true);
  assert.equal(n.link, 'https://bn.wikipedia.org/wiki/X');
  const w = toWatchRow({ type: 'edit', ns: 0, title: 'Y', revid: 10, old_revid: 9, user: 'B', timestamp: '2026-12-20T11:00:00Z', oldlen: 100, newlen: 90, notificationtimestamp: '2026-12-20T11:00:00Z' }, 'bnwiki', 'https://bn.wikipedia.org');
  assert.equal(w.key, 'w:bnwiki:10');
  assert.equal(w.delta, -10);
  assert.equal(w.unread, true);
});

test('cross-wiki notifications expand foreign wikis', async () => {
  addWikis([{ dbname: 'bnwiki', url: 'https://bn.wikipedia.org', lang: 'bn', name: 'bn' }, { dbname: 'dewiki', url: 'https://de.wikipedia.org', lang: 'de', name: 'de' }]);
  const f = stubFetch({
    'https://bn.wikipedia.org/w/api.php': (p) => {
      assert.equal(p.get('meta'), 'notifications');
      return { query: { notifications: { rawcount: 2, list: [
        { id: 1, wiki: 'bnwiki', type: 'mention', category: 'mention', timestamp: { utciso8601: '2026-12-20T10:00:00Z' } },
        { id: 2, type: 'foreign', sources: { dewiki: {} } },
      ] } } };
    },
    'https://de.wikipedia.org/w/api.php': (p) => {
      assert.equal(p.get('notwikis'), 'dewiki');
      return { query: { notifications: { list: [{ id: 3, wiki: 'dewiki', type: 'edit-user-talk', category: 'edit-user-talk', timestamp: { utciso8601: '2026-12-20T12:00:00Z' } }] } } };
    },
  });
  try {
    const r = await crossWikiNotifications({ wiki: 'bnwiki', url: 'https://bn.wikipedia.org' }, token);
    assert.deepEqual(r.notes.map((n) => n.key), ['n:dewiki:3', 'n:bnwiki:1']);
    assert.equal(r.unread, 2);
  } finally {
    f.restore();
  }
});

test('watchlists from several wikis merge, errors stay per wiki', async () => {
  const f = stubFetch({
    'https://bn.wikipedia.org/w/api.php': () => ({ query: { watchlist: [{ type: 'edit', title: 'A', revid: 2, timestamp: '2026-12-20T10:00:00Z' }] } }),
    'https://de.wikipedia.org/w/api.php': () => ({ error: { code: 'mwoauth-invalid-authorization', info: 'nope' } }),
  });
  try {
    const r = await crossWikiWatchlist([{ wiki: 'bnwiki', url: 'https://bn.wikipedia.org' }, { wiki: 'dewiki', url: 'https://de.wikipedia.org' }], token, 24);
    assert.equal(r.rows.length, 1);
    assert.equal(r.errors[0].wiki, 'dewiki');
  } finally {
    f.restore();
  }
});
