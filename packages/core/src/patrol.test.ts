import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Token } from './auth';
import { changeDiff, filterBySize, parsePatrolConfig, rcParams, recentChanges, revertRisk, rollbackEdits, talkInfo, userLevel, warnUser, warningLevel, warningText } from './patrol';
import { bn, en, stubFetch } from './test/fake';

const token: Token = { v: 2, accessToken: 'x', refreshToken: null, expiresAt: 0 };
let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

test('rcParams maps filters to list=recentchanges', () => {
  const p = rcParams({ namespaces: [0, 2], anonOnly: true, unpatrolledOnly: true, hideMinor: true, tag: 'mw-blank', limit: 9999, types: ['new'] });
  assert.equal(p.rcshow, '!bot|!minor|anon|unpatrolled');
  assert.equal(p.rcnamespace, '0|2');
  assert.equal(p.rclimit, 500);
  assert.equal(p.rctype, 'new');
  assert.equal(p.rctag, 'mw-blank');
  assert.equal(rcParams({ hideBots: false }).rcshow, undefined);
  assert.equal(rcParams({ user: 'A', excludeUser: 'B' }).rcexcludeuser, undefined);
});

test('userLevel follows the RecentChanges experience levels', () => {
  const now = Date.parse('2026-12-21T00:00:00Z');
  assert.equal(userLevel(true, null, null, now), 'unregistered');
  assert.equal(userLevel(false, 3, '2026-12-20T00:00:00Z', now), 'newcomer');
  assert.equal(userLevel(false, 50, '2026-12-01T00:00:00Z', now), 'learner');
  assert.equal(userLevel(false, 900, '2020-01-01T00:00:00Z', now), 'experienced');
  assert.deepEqual(filterBySize([{ delta: -500 }, { delta: 10 }], { minSize: 100 }), [{ delta: -500 }]);
});

test('recentChanges reads patrol flags with a token and adds user facts', async () => {
  stub = stubFetch({ [bn.api]: (p) => {
    if (p.get('list') === 'users') return { query: { users: [{ name: 'Newbie', editcount: 2, registration: new Date().toISOString() }] } };
    assert.match(p.get('rcprop')!, /patrolled/);
    return { continue: { rccontinue: 'c1' }, query: { recentchanges: [
      { rcid: 1, type: 'edit', ns: 0, title: 'ক', revid: 11, old_revid: 10, user: 'Newbie', timestamp: 't', oldlen: 100, newlen: 40, unpatrolled: true, tags: ['mw-replace'] },
      { rcid: 2, type: 'new', ns: 0, title: 'খ', revid: 12, old_revid: 0, user: '1.2.3.4', anon: true, timestamp: 't', oldlen: 0, newlen: 900 },
    ] } };
  } });
  const r = await recentChanges(bn, { newUsersOnly: false }, token);
  assert.equal(r.canPatrol, true);
  assert.equal(r.continue, 'c1');
  assert.equal(r.items[0].patrolled, 'no');
  assert.equal(r.items[0].delta, -60);
  assert.equal(r.items[0].level, 'newcomer');
  assert.equal(r.items[1].level, 'unregistered');
  assert.equal(r.items[1].patrolled, 'yes');
});

test('recentChanges without a token refuses the unpatrolled filter', async () => {
  stub = stubFetch({ [bn.api]: () => ({ query: { recentchanges: [] } }) });
  await assert.rejects(() => recentChanges(bn, { unpatrolledOnly: true }), /patrol right/);
});

test('revertRisk only scores Wikipedias and posts to Lift Wing', async () => {
  const seen: string[] = [];
  stub = stubFetch({ 'https://api.wikimedia.org/service/lw/inference/v1/models/revertrisk-language-agnostic:predict': (_p, init) => {
    const b = JSON.parse(String(init?.body));
    seen.push(`${b.lang}:${b.rev_id}`);
    return { output: { probabilities: { true: b.rev_id === 5 ? 0.9 : 0.1 } } };
  } });
  const r = await revertRisk(bn, [5, 6, 5]);
  assert.equal(r.supported, true);
  assert.deepEqual(r.scores, { 5: 0.9, 6: 0.1 });
  assert.deepEqual(seen.sort(), ['bn:5', 'bn:6']);
  const commons = { ...en, server: '//commons.wikimedia.org' };
  assert.deepEqual(await revertRisk(commons, [1]), { supported: false, scores: {} });
});

test('changeDiff compares with the parent or returns the text of a new page', async () => {
  stub = stubFetch({ [en.api]: (p) => {
    if (p.get('action') === 'compare') { assert.equal(p.get('fromrev'), '9'); return { compare: { body: '<tr></tr>' } }; }
    if (p.get('rvprop') === 'content') return { query: { pages: [{ revisions: [{ slots: { main: { content: 'Hello' } } }] }] } };
    const id = Number(p.get('revids'));
    return { query: { pages: [{ title: 'P', lastrevid: 12, revisions: [{ revid: id, parentid: id === 10 ? 9 : 0 }] }] } };
  } });
  const a = await changeDiff(en, 10);
  assert.equal(a.html, '<tr></tr>');
  assert.equal(a.oldRevid, 9);
  const b = await changeDiff(en, 11);
  assert.equal(b.text, 'Hello');
});

test('rollbackEdits falls back to restoring the last other version', async () => {
  let saved = '';
  stub = stubFetch({ [en.api]: (p) => {
    if (p.get('type') === 'rollback') return { query: { tokens: { rollbacktoken: 'r+\\' } } };
    if (p.get('action') === 'rollback') return { error: { code: 'permissiondenied', info: 'You do not have rollback' } };
    if (p.get('type') === 'csrf') return { query: { tokens: { csrftoken: 'c+\\' } } };
    if (p.get('action') === 'edit') { saved = p.get('text')!; assert.equal(p.get('baserevid'), '3'); return { edit: { result: 'Success', newrevid: 4, title: 'P' } }; }
    return { query: { pages: [{ title: 'P', revisions: [
      { revid: 3, user: 'Vandal', slots: { main: { content: 'bad2' } } },
      { revid: 2, user: 'Vandal', slots: { main: { content: 'bad' } } },
      { revid: 1, user: 'Good', slots: { main: { content: 'good' } } },
    ] }] } };
  } });
  const r = await rollbackEdits(en, token, { title: 'P', user: 'Vandal', summary: 's' });
  assert.deepEqual(r, { method: 'edit', revid: 4, count: 2 });
  assert.equal(saved, 'good');
});

test('warning helpers build text and read the level of this month', () => {
  assert.equal(warningText('uw-vandalism1', { page: 'X' }), '{{subst:uw-vandalism1|X}} ~~~~');
  assert.equal(warningText('{{subst:সতর্কীকরণ|{page}|{revid}}} ~~~~', { page: 'X', revid: 5 }), '{{subst:সতর্কীকরণ|X|5}} ~~~~');
  const talk = '== November 2026 ==\n<!-- Template:uw-vandalism4 -->\n== December 2026 ==\nHi <!-- Template:uw-vandalism2 --> ~~~~\n';
  assert.equal(warningLevel(talk, 'December 2026'), 2);
  assert.equal(warningLevel(talk, 'January 2027'), 0);
  assert.equal(warningLevel(talk), 4);
});

test('warnUser appends under this month heading or starts a new section', async () => {
  const now = new Date('2026-12-21T00:00:00Z');
  const params: URLSearchParams[] = [];
  let talk = '== December 2026 ==\nOld note\n';
  stub = stubFetch({ [en.api]: (p) => {
    if (p.get('type') === 'csrf') return { query: { tokens: { csrftoken: 'c' } } };
    if (p.get('action') === 'edit') { params.push(p); return { edit: { result: 'Success', newrevid: 9, title: 'User talk:V' } }; }
    return { query: { pages: [{ title: 'User talk:V', revisions: [{ revid: 1, slots: { main: { content: talk } } }] }] } };
  } });
  const info = await talkInfo(en, 'V', now);
  assert.equal(info.heading, 'December 2026');
  assert.equal(info.sameMonth, true);
  const a = await warnUser(en, token, { user: 'V', text: 'W', summary: 's' }, now);
  assert.equal(a.section, 'append');
  assert.equal(params[0].get('appendtext'), '\n\nW');
  talk = '== Hello ==\nx';
  const b = await warnUser(en, token, { user: 'V', text: 'W', summary: 's' }, now);
  assert.equal(b.section, 'new');
  assert.equal(params[1].get('sectiontitle'), 'December 2026');
});

test('parsePatrolConfig accepts names and labelled templates', () => {
  const { config, warnings } = parsePatrolConfig({ warnings: ['uw-test1', { label: 'Vandalism 2', template: 'uw-vandalism2' }, { label: 'x' }], summaries: ['vandalism'] });
  assert.deepEqual(config.warnings, [{ label: 'uw-test1', template: 'uw-test1' }, { label: 'Vandalism 2', template: 'uw-vandalism2' }]);
  assert.deepEqual(config.summaries, ['vandalism']);
  assert.equal(warnings.length, 1);
});
