import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Token } from './auth';
import { addTag, applyPlannedEdit, dateVars, escapePipes, fillVars, openDiscussions, parseDeletionConfig, planClose, planNomination, planUntag, removeTemplates } from './deletion';
import { makeSite, stubFetch } from './test/fake';

const token: Token = { v: 2, accessToken: 'x', refreshToken: null, expiresAt: 0 };
const site = makeSite({ dbname: 'testwiki', lang: 'en', host: 'test.wikipedia.org', ns: [[2, 'User', 'User'], [3, 'User talk', 'User talk'], [4, 'Wikipedia', 'Project'], [10, 'Template', 'Template']] });
let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

const RAW = {
  speedy: {
    tag: '{{db-multiple|{criteria}}}',
    notify: '{{subst:db-notice|{page}}} ~~~~',
    category: 'Category:Candidates for speedy deletion',
    tagNames: ['Db-multiple', 'Db-g1', 'Db'],
    criteria: [
      { code: 'G1', label: 'Nonsense', tag: '{{db-g1}}', notify: '{{subst:nonsense-notice|{page}}} ~~~~' },
      { code: 'A7', label: 'No importance', namespaces: [0] },
    ],
  },
  prod: { tag: '{{subst:prod|{reason}}}', notify: '{{subst:prod-notice|{page}}}', tagNames: ['Proposed deletion/dated'] },
  venues: [{
    id: 'afd', label: 'Articles for deletion', namespaces: [0],
    tag: '{{subst:afd1|{subpage}}}', discussion: 'Wikipedia:Articles for deletion/{page}', repeat: 'Wikipedia:Articles for deletion/{page} ({n} nomination)',
    text: '{{subst:afd2|pg={page}|text={reason}}} ~~~~', log: 'Wikipedia:Articles for deletion/Log/{logdate}', notify: '{{subst:afd-notice|{page}|{discussion}}}',
    closeTop: "{{subst:afd top|'''{result}'''}} {rationale} ~~~~", closeBottom: '{{subst:afd bottom}}', tagNames: ['Article for deletion/dated'],
  }, { id: 'bad', discussion: 'No placeholder' }],
  monthNames: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
};
const cfg = parseDeletionConfig(RAW).config;
const NOW = new Date('2026-12-21T10:00:00Z');

function wiki(pages: Record<string, { text: string; revid: number; creator?: string }>, edits: URLSearchParams[] = []) {
  return stubFetch({ [site.api]: (p) => {
    if (p.get('type') === 'csrf') return { query: { tokens: { csrftoken: 'c' } } };
    if (p.get('action') === 'edit') { edits.push(p); return { edit: { result: 'Success', newrevid: 99, title: p.get('title') } }; }
    if (p.get('list') === 'categorymembers') return { query: { categorymembers: [{ title: 'Wikipedia:Articles for deletion/Foo', ns: 4 }] } };
    const titles = p.get('titles')!.split('|');
    if (p.get('rvdir') === 'newer') return { query: { pages: [{ title: titles[0], revisions: [{ user: pages[titles[0]]?.creator || 'Maker' }] }] } };
    return { query: { pages: titles.map((t) => (pages[t]
      ? { title: t, ns: t.startsWith('Wikipedia:') ? 4 : t.startsWith('User talk:') ? 3 : t.startsWith('Template:') ? 10 : 0, revisions: [{ revid: pages[t].revid, slots: { main: { content: pages[t].text } } }] }
      : { title: t, ns: 0, missing: true })) } };
  } });
}

test('parseDeletionConfig validates venues and keeps good parts', () => {
  const { config, warnings } = parseDeletionConfig(RAW);
  assert.equal(config.venues.length, 1);
  assert.equal(config.speedy?.criteria.length, 2);
  assert.equal(config.speedy?.criteria[1].label, 'No importance');
  assert.ok(warnings.some((w) => /must contain \{page\}/.test(w)));
  assert.deepEqual(parseDeletionConfig(undefined).config.venues, []);
  assert.match(parseDeletionConfig([]).warnings[0], /must be an object/);
});

test('text helpers fill placeholders, escape pipes and move tags', () => {
  assert.equal(fillVars('{{{discussion}}} {page} {unknown}', { discussion: 'D', page: 'P' }), '{{D}} P {unknown}');
  assert.equal(escapePipes('a|b [[x|y]] {{t|z}}'), 'a{{!}}b [[x|y]] {{t|z}}');
  assert.equal(addTag('Body', '{{db}}', 0), '{{db}}\nBody');
  assert.equal(addTag('Body', '{{db}}', 10), '<noinclude>{{db}}</noinclude>Body');
  assert.deepEqual(removeTemplates('{{Db-g1|x={{y}}}}\nText {{db}} end', ['Template:db-g1', 'Db']), { text: 'Text  end', removed: 2 });
  assert.equal(removeTemplates('<noinclude>{{db}}</noinclude>Body', ['db']).text, 'Body');
  const dv = dateVars('bn', { monthNames: [], localDigits: true }, NOW);
  assert.equal(dv.date, '2026-12-21');
  assert.equal(dv.day, '২১');
});

test('planNomination for speedy uses the criterion tag and notifies the creator', async () => {
  stub = wiki({ Junk: { text: 'asdf', revid: 5, creator: 'Newbie' } });
  const plan = await planNomination(site, cfg, { kind: 'speedy', title: 'Junk', criteria: ['G1'], reason: '', notify: true, user: 'Me', userLog: 'User:Me/CSD log', now: NOW });
  assert.deepEqual(plan.edits.map((e) => [e.role, e.mode, e.title]), [['tag', 'replace', 'Junk'], ['notify', 'section', 'User talk:Newbie'], ['userlog', 'append', 'User:Me/CSD log']]);
  assert.equal(plan.edits[0].after, '{{db-g1}}\nasdf');
  assert.equal(plan.edits[1].add, '{{subst:nonsense-notice|Junk}} ~~~~');
  assert.equal(plan.edits[1].heading, 'Junk');
  assert.match(plan.edits[2].add!, /^# 2026-12-21: \[\[:Junk\]\] — speedy \(G1\); \{\{user\|Newbie\}\} ~~~~~$/);
  const multi = await planNomination(site, cfg, { kind: 'speedy', title: 'Junk', criteria: ['G1', 'A7'], reason: '', notify: false, user: 'Me', now: NOW });
  assert.equal(multi.edits[0].after, '{{db-multiple|G1|A7}}\nasdf');
  await assert.rejects(() => planNomination(site, cfg, { kind: 'speedy', title: 'Junk', criteria: [], reason: '', notify: false, user: 'Me' }), /criterion/);
});

test('planNomination for a discussion picks the next free page and adds the log line', async () => {
  stub = wiki({
    Foo: { text: 'Article', revid: 7, creator: 'Me' },
    'Wikipedia:Articles for deletion/Foo': { text: 'old', revid: 1 },
    'Wikipedia:Articles for deletion/Log/2026 December 21': { text: '{{Wikipedia:Articles for deletion/Bar}}\n', revid: 3 },
  });
  const plan = await planNomination(site, cfg, { kind: 'discussion', venue: 'afd', title: 'Foo', reason: 'Not notable | at all', notify: true, user: 'Me', now: NOW });
  assert.equal(plan.discussion, 'Wikipedia:Articles for deletion/Foo (2 nomination)');
  const [tag, disc, log] = plan.edits;
  assert.equal(tag.after, '{{subst:afd1|Foo (2 nomination)}}\nArticle');
  assert.equal(disc.mode, 'create');
  assert.equal(disc.after, '{{subst:afd2|pg=Foo|text=Not notable {{!}} at all}} ~~~~');
  assert.equal(log.add, '{{Wikipedia:Articles for deletion/Foo (2 nomination)}}');
  assert.equal(plan.edits.length, 3);
  assert.ok(plan.notes.some((n) => /earlier discussion/.test(n)));
  assert.ok(plan.notes.some((n) => /You created/.test(n)));
});

test('planNomination warns about an existing tag and refuses missing pages', async () => {
  stub = wiki({ Tagged: { text: '{{Proposed deletion/dated|x}}\nText', revid: 2 } });
  const plan = await planNomination(site, cfg, { kind: 'prod', title: 'Tagged', reason: 'Why', notify: false, user: 'Me', now: NOW });
  assert.ok(plan.notes.some((n) => /already has a deletion tag/.test(n)));
  assert.equal(plan.edits[0].after.startsWith('{{subst:prod|Why}}\n'), true);
  await assert.rejects(() => planNomination(site, cfg, { kind: 'prod', title: 'Gone', reason: 'x', notify: false, user: 'Me' }), /does not exist/);
});

test('closer helpers list, close and untag', async () => {
  stub = wiki({ 'Wikipedia:Articles for deletion/Log/2026 December 20': { text: '{{Wikipedia:Articles for deletion/Foo}}\n{{Other}}', revid: 2 }, 'Wikipedia:Articles for deletion/Foo': { text: 'Discussion', revid: 4 }, Foo: { text: '{{Article for deletion/dated|page=Foo}}\nArticle', revid: 8 }, Spam: { text: '{{db-g1}}\nSpam', revid: 9 } });
  const open = await openDiscussions(site, cfg, 'afd', { now: NOW });
  assert.deepEqual(open, [{ title: 'Wikipedia:Articles for deletion/Foo', page: 'Foo' }]);
  const plan = await planClose(site, cfg, { venue: 'afd', discussion: open[0].title, result: 'keep', rationale: 'Sources found.', untag: true, page: 'Foo', user: 'Admin' });
  assert.equal(plan.edits[0].after, "{{subst:afd top|'''keep'''}} Sources found. ~~~~\nDiscussion\n{{subst:afd bottom}}\n");
  assert.equal(plan.edits[1].after, 'Article');
  const u = await planUntag(site, cfg, 'Spam');
  assert.equal(u.edits[0].after, 'Spam');
});

test('applyPlannedEdit sends the right edit for each mode', async () => {
  const edits: URLSearchParams[] = [];
  stub = wiki({}, edits);
  await applyPlannedEdit(site, token, { title: 'A', role: 'tag', mode: 'replace', exists: true, revid: 5, before: 'x', after: 'y' }, 's');
  await applyPlannedEdit(site, token, { title: 'B', role: 'discussion', mode: 'create', exists: false, revid: null, before: '', after: 'z' }, 's');
  await applyPlannedEdit(site, token, { title: 'C', role: 'log', mode: 'append', exists: true, revid: 1, before: 'a', after: 'a\nb', add: '\nb' }, 's');
  await applyPlannedEdit(site, token, { title: 'D', role: 'notify', mode: 'section', exists: false, revid: null, before: '', after: '== H ==\nn', add: 'n', heading: 'H' }, 's');
  assert.equal(edits[0].get('baserevid'), '5');
  assert.equal(edits[0].get('nocreate'), '1');
  assert.equal(edits[1].get('createonly'), '1');
  assert.equal(edits[2].get('appendtext'), '\nb');
  assert.equal(edits[3].get('section'), 'new');
  assert.equal(edits[3].get('sectiontitle'), 'H');
  assert.equal(edits[3].get('text'), 'n');
});
