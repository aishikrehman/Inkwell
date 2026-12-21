import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  archiveKind, archiveName, archiveSortKey, appendTopic, buildArchivePlan, DEFAULT_TALK_LOCALE, findArchives, findSigTimes, insertReply,
  locateAnchor, parseTalk, parseVoteGroups, talkLocale, talkNumber, tallyVotes, threadStatuses, type TalkLocale,
} from './talk';
import { makeSite, stubFetch } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

const bnLoc: TalkLocale = {
  ...DEFAULT_TALK_LOCALE,
  months: [['জানুয়ারি'], ['ফেব্রুয়ারি'], ['মার্চ'], ['এপ্রিল'], ['মে'], ['জুন'], ['জুলাই'], ['আগস্ট'], ['সেপ্টেম্বর'], ['অক্টোবর'], ['নভেম্বর'], ['ডিসেম্বর']],
  utc: ['UTC', 'ইউটিসি'],
  digits: '০১২৩৪৫৬৭৮৯',
  userPrefixes: ['ব্যবহারকারী', 'ব্যবহারকারী আলাপ', 'User', 'User talk'],
  specialPrefixes: ['বিশেষ', 'Special'],
};

const PAGE = `{{Talk header}}

== Old one ==
Question here. [[User:Ana|Ana]] ([[User talk:Ana|talk]]) 10:00, 5 March 2020 (UTC)
:Answer. [[User:Bob]] 11:30, 6 March 2020 (UTC)
::Thanks. [[User:Ana|Ana]] 12:00, 6 March 2020 (UTC)
:Another. [[User:Cid]] 09:00, 7 March 2020 (UTC)

== Pinned ==
{{Pin}}
Stay. [[User:Bob]] 10:00, 1 January 2019 (UTC)

== Recent ==
New. [[User:Dan]] 10:00, 1 January 2099 (UTC)

== No date ==
Text without signature.
`;

test('findSigTimes reads English, Bangla and German style timestamps', () => {
  const en = findSigTimes('x 12:34, 5 March 2024 (UTC) y');
  assert.equal(en.length, 1);
  assert.equal(en[0].time, Date.UTC(2024, 2, 5, 12, 34));
  const bn = findSigTimes('১২:৩৪, ৫ মার্চ ২০২৪ (ইউটিসি)', bnLoc);
  assert.equal(bn[0].time, Date.UTC(2024, 2, 5, 12, 34));
  const de = findSigTimes('12:34, 5. Mär. 2024 (CET)', { ...DEFAULT_TALK_LOCALE, months: DEFAULT_TALK_LOCALE.months.map((m, i) => (i === 2 ? ['März', 'Mär'] : m)), offsetMinutes: 60 });
  assert.equal(de[0].time, Date.UTC(2024, 2, 5, 11, 34));
  assert.equal(talkNumber('২০২৪'), 2024);
});

test('parseTalk splits threads and comments with authors and depth', () => {
  const p = parseTalk(PAGE);
  assert.deepEqual(p.threads.map((t) => t.heading), ['Old one', 'Pinned', 'Recent', 'No date']);
  const t = p.threads[0];
  assert.equal(t.comments.length, 4);
  assert.deepEqual(t.comments.map((c) => [c.author, c.depth]), [['Ana', 0], ['Bob', 1], ['Ana', 2], ['Cid', 1]]);
  assert.deepEqual(t.authors, ['Ana', 'Bob', 'Cid']);
  assert.equal(t.lastTime, Date.UTC(2020, 2, 7, 9, 0));
  assert.equal(p.threads[3].lastTime, null);
  assert.equal(p.text.slice(0, p.headerEnd), '{{Talk header}}\n\n');
});

test('parseTalk finds Bangla user links', () => {
  const p = parseTalk('== ক ==\nলেখা [[ব্যবহারকারী:রহিম|রহিম]] ১০:০০, ১ জানুয়ারি ২০২৪ (ইউটিসি)\n', bnLoc);
  assert.equal(p.threads[0].comments[0].author, 'রহিম');
});

test('threadStatuses marks old, pinned, recent and undated; keepAtLeast holds back the newest', () => {
  const p = parseTalk(PAGE);
  const now = Date.UTC(2024, 0, 1);
  assert.deepEqual(threadStatuses(p, { olderThanDays: 30, keepAtLeast: 0, pinTemplates: ['Pin'] }, now), ['old', 'pinned', 'recent', 'undated']);
  assert.deepEqual(threadStatuses(p, { olderThanDays: 30, keepAtLeast: 4, pinTemplates: ['Pin'] }, now), ['keep', 'pinned', 'recent', 'undated']);
});

test('archive patterns: kinds, names and sort keys', () => {
  assert.equal(archiveKind('{page}/Archive {n}'), 'numbered');
  assert.equal(archiveKind('{page}/Archive {year}/{month}'), 'dated');
  assert.equal(archiveKind('Archive {n}'), null);
  assert.equal(archiveKind('{page}/{n}/{year}'), null);
  const naming = { pattern: '{page}/সংগ্রহশালা {n}', page: 'আলাপ:ক', digits: '০১২৩৪৫৬৭৮৯', months: bnLoc.months };
  assert.equal(archiveName(naming, { n: 12 }), 'আলাপ:ক/সংগ্রহশালা ১২');
  assert.equal(archiveSortKey(naming, 'আলাপ:ক/সংগ্রহশালা ১২'), 12);
  const dated = { pattern: '{page}/{year} {monthname}', page: 'Talk:X', digits: null, months: DEFAULT_TALK_LOCALE.months };
  assert.equal(archiveName(dated, { time: Date.UTC(2020, 2, 7) }), 'Talk:X/2020 March');
  assert.equal(archiveSortKey(dated, 'Talk:X/2020 March'), 202003);
});

test('buildArchivePlan appends to the latest numbered archive and updates the links line', () => {
  const talk = parseTalk(PAGE.replace('{{Talk header}}', `{{User:MiszaBot/config|counter=1}}\n<!-- archive-links -->'''Archives:''' [[Talk:X/Archive 1|1]]`));
  const plan = buildArchivePlan({
    talk, title: 'Talk:X', selected: [0], naming: { pattern: '{page}/Archive {n}', page: 'Talk:X', digits: null, months: DEFAULT_TALK_LOCALE.months },
    archives: [{ title: 'Talk:X/Archive 1', key: 1, bytes: 100 }], texts: { 'Talk:X/Archive 1': 'Old stuff' }, maxBytes: 150 * 1024,
    header: { newHeader: 'Archive of {page}. {prev}', linksLabel: "'''Archives:'''" }, boxTemplate: null, boxNames: [], counterTemplates: ['User:MiszaBot/config'],
  });
  assert.deepEqual(plan.targets, ['Talk:X/Archive 1']);
  assert.equal(plan.edits.length, 2);
  assert.match(plan.edits[0].after, /^Old stuff\n\n== Old one ==/);
  const talkEdit = plan.edits[1];
  assert.doesNotMatch(talkEdit.after, /== Old one ==/);
  assert.match(talkEdit.after, /== Pinned ==/);
  assert.match(talkEdit.after, /\[\[Talk:X\/Archive 1\|1\]\]/);
});

test('buildArchivePlan starts a new archive when the size limit is reached and adds a box', () => {
  const talk = parseTalk(PAGE);
  const plan = buildArchivePlan({
    talk, title: 'Talk:X', selected: [0, 3], naming: { pattern: '{page}/Archive {n}', page: 'Talk:X', digits: null, months: DEFAULT_TALK_LOCALE.months },
    archives: [{ title: 'Talk:X/Archive 1', key: 1, bytes: 1000 }], texts: { 'Talk:X/Archive 1': 'x' }, maxBytes: 1100,
    header: { newHeader: 'Archive of [[{page}]].\nPrevious: {prev}', linksLabel: 'Archives:' }, boxTemplate: 'Archives', boxNames: [], counterTemplates: [],
  });
  assert.deepEqual(plan.newTitles, ['Talk:X/Archive 2']);
  const a2 = plan.edits.find((e) => e.title === 'Talk:X/Archive 2')!;
  assert.match(a2.after, /^Archive of \[\[Talk:X\]\]\.\nPrevious: \[\[Talk:X\/Archive 1\]\]\n\n== Old one ==/);
  assert.match(plan.edits[plan.edits.length - 1].after, /^\{\{Talk header\}\}\n\{\{Archives\}\}/);
});

test('buildArchivePlan with a dated pattern files threads by their last date', () => {
  const talk = parseTalk(PAGE);
  const plan = buildArchivePlan({
    talk, title: 'Talk:X', selected: [0, 1], naming: { pattern: '{page}/Archive {year}', page: 'Talk:X', digits: null, months: DEFAULT_TALK_LOCALE.months },
    archives: [], texts: {}, maxBytes: 1, header: { newHeader: '', linksLabel: 'Archives:' }, boxTemplate: null, boxNames: ['Talk header'], counterTemplates: [],
  });
  assert.deepEqual(plan.targets, ['Talk:X/Archive 2019', 'Talk:X/Archive 2020']);
  assert.doesNotMatch(plan.edits[2].after, /archive-links/);
});

test('insertReply indents under the right comment and signs; appendTopic adds a section', () => {
  const p = parseTalk(PAGE);
  const at = locateAnchor(p, { heading: 'Old one', commentIndex: 1, author: 'Bob' })!;
  const r = insertReply(p, at, 'Me too.\n\nSecond line', true);
  assert.equal(r.inserted, '::Me too.\n::Second line ~~~~');
  assert.match(r.text, /::Thanks\. .*\n::Me too\.\n::Second line ~~~~\n:Another/);
  const end = insertReply(p, locateAnchor(p, { heading: 'Recent' })!, 'Ok ~~~~', true);
  assert.equal(end.inserted, ':Ok ~~~~');
  const moved = locateAnchor(p, { heading: 'Old one', commentIndex: 0, author: 'Cid', timeText: '09:00, 7 March 2020 (UTC)' });
  assert.equal(moved?.index, 3);
  const top = appendTopic('Text\n', 'New', 'Hello', true);
  assert.equal(top.text, 'Text\n\n== New ==\nHello ~~~~\n');
});

test('tallyVotes counts the last vote of each user by template or bold word', () => {
  const groups = parseVoteGroups('Support: support, সমর্থন\nOppose: oppose\n# note');
  assert.equal(groups.length, 2);
  const p = parseTalk(`== Vote ==
* '''Support''' good. [[User:A]] 10:00, 1 January 2024 (UTC)
* {{Oppose}} no. [[User:B]] 10:00, 1 January 2024 (UTC)
* '''Strong support''' [[User:C]] 10:00, 1 January 2024 (UTC)
*: '''Oppose''' changed my mind. [[User:A]] 11:00, 1 January 2024 (UTC)
* '''সমর্থন''' [[User:D]] 10:00, 2 January 2024 (UTC)
* '''Unsupported''' comment [[User:E]] 10:00, 2 January 2024 (UTC)
`);
  const t = tallyVotes(p.threads[0], groups);
  assert.deepEqual(t.groups.map((g) => [g.label, g.count]), [['Support', 2], ['Oppose', 2]]);
  assert.equal(t.voters, 4);
});

test('talkLocale reads month names, UTC name and digits from the wiki', async () => {
  const site = makeSite({ dbname: 'bnwiki', lang: 'bn', host: 'bn.wikipedia.org', ns: [[2, 'ব্যবহারকারী', 'User'], [3, 'ব্যবহারকারী আলাপ', 'User talk'], [-1, 'বিশেষ', 'Special']] });
  stub = stubFetch({
    [site.api]: (p) => {
      if (p.get('meta') === 'allmessages') return { query: { allmessages: [{ name: 'march', content: 'মার্চ' }, { name: 'timezone-utc', content: 'ইউটিসি' }, { name: 'april', missing: true }] } };
      if (p.get('meta') === 'siteinfo') return { query: { general: { timezone: 'UTC', timeoffset: 0 } } };
      if (p.get('action') === 'expandtemplates') return { expandtemplates: { wikitext: '১২৩৪৫৬৭৮৯০' } };
      throw new Error('unexpected');
    },
  });
  const loc = await talkLocale(site);
  assert.deepEqual(loc.months[2], ['মার্চ']);
  assert.deepEqual(loc.months[3], ['April']);
  assert.equal(loc.digits, '০১২৩৪৫৬৭৮৯');
  assert.ok(loc.utc.includes('ইউটিসি'));
  assert.ok(loc.userPrefixes.includes('ব্যবহারকারী'));
  assert.equal(parseTalk('== ক ==\nলেখা [[ব্যবহারকারী:রহিম]] ১০:০০, ১ মার্চ ২০২৪ (ইউটিসি)\n', loc).threads[0].lastTime, Date.UTC(2024, 2, 1, 10, 0));
});

test('findArchives lists numbered archives by prefix', async () => {
  const site = makeSite({ dbname: 'enwiki', lang: 'en', host: 'en.wikipedia.org', ns: [[1, 'Talk', 'Talk']] });
  stub = stubFetch({
    [site.api]: (p) => {
      if (p.get('list') === 'allpages') {
        assert.equal(p.get('apnamespace'), '1');
        assert.equal(p.get('apprefix'), 'X/Archive');
        return { query: { allpages: [{ title: 'Talk:X/Archive 2' }, { title: 'Talk:X/Archive 1' }, { title: 'Talk:X/Archive index' }] } };
      }
      return { query: { pages: [{ title: 'Talk:X/Archive 1', length: 10 }, { title: 'Talk:X/Archive 2', length: 20 }] } };
    },
  });
  const list = await findArchives(site, { pattern: '{page}/Archive {n}', page: 'Talk:X', digits: null, months: DEFAULT_TALK_LOCALE.months });
  assert.deepEqual(list, [{ title: 'Talk:X/Archive 1', key: 1, bytes: 10 }, { title: 'Talk:X/Archive 2', key: 2, bytes: 20 }]);
});
