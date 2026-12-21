import { SITE_NAME } from '@wi/shared';
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  batchToV1, bsSummary, checkDatatypes, clearPropertyTypeCache, entityLabels, groupCommands, normAmount, normTime, parseBatch, parseBsValue, planGroup,
  planSingle, propertyTypes, saveBsPlan, snakKey, toWbSnak, validateBatch, type BsEntityState, type WbClaim,
} from './batchstatements';
import { WikiError } from './http';
import { stubFetch } from './test/fake';

const WD = 'https://www.wikidata.org/w/api.php';
let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; clearPropertyTypeCache(); });

const TYPES: Record<string, string> = {
  P31: 'wikibase-item', P569: 'time', P625: 'globe-coordinate', P1082: 'quantity', P2048: 'quantity', P1476: 'monolingualtext',
  P214: 'external-id', P854: 'url', P1545: 'string', P813: 'time', P580: 'time', P5137: 'wikibase-sense', P18: 'commonsMedia', P248: 'wikibase-item',
};
const types = new Map<string, string | null>(Object.entries(TYPES));
const state = (o: Partial<BsEntityState> = {}): BsEntityState => ({ id: 'Q42', revid: 100, kind: 'item', labels: {}, descriptions: {}, aliases: {}, sitelinks: {}, claims: {}, ...o });
const itemSnak = (p: string, id: string) => ({ snaktype: 'value', property: p, datavalue: { type: 'wikibase-entityid', value: { 'entity-type': 'item', 'numeric-id': Number(id.slice(1)), id } } });

test('parseBsValue reads every value kind', () => {
  assert.deepEqual(parseBsValue('Q5'), { type: 'entity', id: 'Q5' });
  assert.deepEqual(parseBsValue('L7-S1'), { type: 'entity', id: 'L7-S1' });
  assert.deepEqual(parseBsValue('"Douglas Adams"'), { type: 'string', text: 'Douglas Adams' });
  assert.deepEqual(parseBsValue('en:"The Hitchhiker"'), { type: 'monolingual', lang: 'en', text: 'The Hitchhiker' });
  assert.deepEqual(parseBsValue('12.50~0.25U11573'), { type: 'quantity', amount: '+12.5', tolerance: '0.25', unit: 'Q11573' });
  assert.deepEqual(parseBsValue('-3'), { type: 'quantity', amount: '-3' });
  assert.deepEqual(parseBsValue('+1952-03-11T00:00:00Z/11'), { type: 'time', time: '+1952-03-11T00:00:00Z', precision: 11 });
  assert.deepEqual(parseBsValue('+1952-03-11T00:00:00Z/9'), { type: 'time', time: '+1952-00-00T00:00:00Z', precision: 9 });
  assert.deepEqual(parseBsValue('+1500-00-00T00:00:00Z/J'), { type: 'time', time: '+1500-00-00T00:00:00Z', precision: 9, julian: true });
  assert.deepEqual(parseBsValue('@43.26193/-2.93529'), { type: 'globe', lat: 43.26193, lon: -2.93529, precision: 1e-5 });
  assert.deepEqual(parseBsValue('somevalue'), { type: 'somevalue' });
  assert.deepEqual(parseBsValue('novalue'), { type: 'novalue' });
  assert.equal(parseBsValue('Douglas'), null);
  assert.equal(parseBsValue('+1952-13-11T00:00:00Z/11'), null);
});

test('normAmount and normTime canonicalise', () => {
  assert.equal(normAmount('007.500'), '+7.5');
  assert.equal(normAmount('-0'), '+0');
  assert.equal(normAmount('1e3'), '+1000');
  assert.equal(normTime('+01952-03-11T10:00:00Z', 10), '+1952-03-00T00:00:00Z');
});

test('parseBatch V1 with tabs: CREATE/LAST, terms, qualifiers, references, removal, comments', () => {
  const text = [
    'CREATE',
    'LAST\tLen\t"Test item"',
    'LAST\tSenwiki\t"Test page"',
    'Q42\tP31\tQ5\tP580\t+2001-00-00T00:00:00Z/9\tS854\t"https://example.org"\tS813\t+2026-12-21T00:00:00Z/11\t!S248\tQ36578',
    '-Q42\tP31\tQ6 /* wrong class */',
    '',
    'MERGE\tQ1\tQ2',
  ].join('\n');
  const r = parseBatch(text);
  assert.equal(r.format, 'v1');
  assert.equal(r.commands.length, 5);
  assert.deepEqual(r.errors.map((e) => e.line), [7]);
  assert.match(r.errors[0].message, /wdmerge/);
  const claim = r.commands[3];
  assert.ok(claim.op === 'claim');
  assert.equal(claim.qualifiers.length, 1);
  assert.equal(claim.references.length, 2);
  assert.equal(claim.references[0].length, 2);
  const rm = r.commands[4];
  assert.ok(rm.op === 'claim' && rm.remove && rm.comment === 'wrong class');
  assert.equal(batchToV1(r.commands).split('\n')[3], 'Q42\tP31\tQ5\tP580\t+2001-00-00T00:00:00Z/9\tS854\t"https://example.org"\tS813\t+2026-12-21T00:00:00Z/11\t!S248\tQ36578');
});

test('parseBatch accepts | and || separators and keeps | inside quotes', () => {
  const r = parseBatch('Q42|P1545|"a|b"||Q42|Den|"writer"');
  assert.equal(r.errors.length, 0);
  assert.equal(r.commands.length, 2);
  const c = r.commands[0];
  assert.ok(c.op === 'claim' && c.snak.value.type === 'string' && c.snak.value.text === 'a|b');
});

test('parseBatch gives clear per-line errors', () => {
  const r = parseBatch('Q42\tP31\nX1\tP31\tQ5\nQ42\tLen\tplain\nQ42\tP31\tQ5\tP580\nQ42\tFoo\t"x"\nQ42\tP31\tLAST\nLAST\tLen\t"x"');
  assert.deepEqual(r.errors.map((e) => e.line), [1, 2, 3, 4, 5, 6]);
  const g = groupCommands(r.commands);
  assert.equal(g.errors[0].line, 7);
  assert.match(g.errors[0].message, /CREATE/);
});

test('parseBatch reads the CSV form', () => {
  const csv = [
    'qid,Len,Den,P31,qal1545,S854,#,P214',
    'Q42,Douglas Adams,,Q5,"""1""",https://example.org,note,113230702',
    ',New thing,"a ""quoted"" description",Q5,,,,',
  ].join('\n');
  const r = parseBatch(csv);
  assert.equal(r.format, 'csv');
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.commands.map((c) => c.op), ['term', 'claim', 'claim', 'create', 'term', 'term', 'claim']);
  const p31 = r.commands[1];
  assert.ok(p31.op === 'claim');
  assert.equal(p31.qualifiers[0].property, 'P1545');
  assert.equal(p31.references[0][0].property, 'P854');
  const desc = r.commands[5];
  assert.ok(desc.op === 'term' && desc.text === 'a "quoted" description' && desc.entity === 'LAST');
  const checked = checkDatatypes(r, types);
  assert.deepEqual(checked.errors, []);
  const ext = checked.commands[2];
  assert.ok(ext.op === 'claim' && ext.snak.value.type === 'string' && ext.snak.value.text === '113230702');
  const url = (checked.commands[1] as any).references[0][0];
  assert.deepEqual(url.value, { type: 'string', text: 'https://example.org' });
});

test('checkDatatypes rejects unknown properties and mismatched values', () => {
  const r = checkDatatypes(parseBatch('Q42\tP31\t"human"\nQ42\tP999999\tQ5\nQ42\tP569\tQ5\nQ42\tP31\tsomevalue\nQ42\tP5137\tL7-S1\nQ42\tP5137\tQ7'), new Map([...types, ['P999999', null]]));
  assert.deepEqual(r.errors.map((e) => e.line), [1, 2, 3, 6]);
  assert.match(r.errors[1].message, /does not exist/);
  assert.equal(r.commands.length, 2);
});

test('propertyTypes fetches datatypes once and caches them', async () => {
  let calls = 0;
  stub = stubFetch({
    [WD]: (p) => {
      calls++;
      assert.equal(p.get('props'), 'datatype');
      return { entities: { P31: { id: 'P31', datatype: 'wikibase-item' }, P0: { id: 'P0', missing: '' } } };
    },
  });
  const a = await propertyTypes(['P31', 'P0']);
  assert.equal(a.get('P31'), 'wikibase-item');
  assert.equal(a.get('P0'), null);
  await propertyTypes(['P31']);
  assert.equal(calls, 1);
});

test('snakKey matches API snaks against parsed values', () => {
  const api = { snaktype: 'value', property: 'P1082', datavalue: { type: 'quantity', value: { amount: '+1500', unit: '1', upperBound: '+1510' } } };
  assert.equal(snakKey(api), snakKey(toWbSnak({ property: 'P1082', value: { type: 'quantity', amount: '1500.0' }, raw: '1500.0' })));
  const time = { snaktype: 'value', property: 'P569', datavalue: { type: 'time', value: { time: '+1952-03-11T00:00:00Z', precision: 11, calendarmodel: 'http://www.wikidata.org/entity/Q1985727' } } };
  assert.equal(snakKey(time), snakKey(toWbSnak({ property: 'P569', value: parseBsValue('+1952-03-11T00:00:00Z/11')!, raw: '' })));
  assert.equal(snakKey(itemSnak('P31', 'Q5')), 'P31|e|Q5');
  const q = toWbSnak({ property: 'P2048', value: parseBsValue('1.80~0.05U11573')!, raw: '' });
  assert.deepEqual(q.datavalue!.value, { amount: '+1.8', unit: 'http://www.wikidata.org/entity/Q11573', upperBound: '+1.85', lowerBound: '+1.75' });
});

test('planGroup skips present values, adds qualifiers/references to matching claims, removes and creates', () => {
  const existing: WbClaim = {
    id: 'Q42$abc', type: 'statement', rank: 'normal', mainsnak: itemSnak('P31', 'Q5'),
    references: [{ hash: 'h', snaks: { P854: [{ snaktype: 'value', property: 'P854', datavalue: { type: 'string', value: 'https://a.example' } }] }, 'snaks-order': ['P854'] }],
  };
  const st = state({
    labels: { en: 'Douglas Adams' }, aliases: { en: ['DNA'] }, sitelinks: { enwiki: 'Douglas Adams' },
    claims: { P31: [existing], P106: [{ id: 'Q42$x', mainsnak: itemSnak('P106', 'Q36180') }] },
  });
  const text = [
    'Q42\tLen\t"Douglas Adams"',
    'Q42\tLbn\t"ডগলাস অ্যাডামস"',
    'Q42\tAen\t"DNA"',
    'Q42\tAen\t"Douglas Noël Adams"',
    'Q42\tP31\tQ5\tS854\t"https://a.example"',
    'Q42\tP31\tQ5\tP580\t+2001-00-00T00:00:00Z/9\tS854\t"https://b.example"',
    'Q42\tP569\t+1952-03-11T00:00:00Z/11',
    'Q42\tP569\t+1952-03-11T00:00:00Z/11\tS854\t"https://c.example"',
    '-Q42\tP106\tQ36180',
    '-Q42\tP106\tQ1',
  ].join('\n');
  const parsed = checkDatatypes(parseBatch(text), new Map([...types, ['P106', 'wikibase-item']]));
  assert.deepEqual(parsed.errors, []);
  const [g] = groupCommands(parsed.commands).groups;
  const plan = planGroup(g, st);
  assert.deepEqual(plan.rows.map((r) => r.status), ['present', 'new', 'present', 'new', 'present', 'update', 'new', 'update', 'remove', 'absent']);
  assert.equal(plan.changes, 6);
  assert.deepEqual(plan.data.labels, { bn: { language: 'bn', value: 'ডগলাস অ্যাডামস' } });
  assert.deepEqual(plan.data.aliases, [{ language: 'en', value: 'Douglas Noël Adams', add: '' }]);
  const claims = plan.data.claims!;
  assert.equal(claims.length, 3);
  const upd = claims[0] as WbClaim;
  assert.equal(upd.id, 'Q42$abc');
  assert.equal(upd.qualifiers!.P580.length, 1);
  assert.equal(upd.references!.length, 2);
  const born = claims[1] as WbClaim;
  assert.equal(born.id, undefined);
  assert.equal(born.references!.length, 1);
  assert.deepEqual(claims[2], { id: 'Q42$x', remove: '' });
  assert.equal(plan.v1.split('\n').length, 10);
});

test('planGroup handles CREATE groups, missing entities and lexeme limits', () => {
  const parsed = checkDatatypes(parseBatch('CREATE\nLAST\tLen\t"New"\nLAST\tP31\tQ5\nQ404\tP31\tQ5\nL7\tLen\t"x"\nL7\tP5137\tL7-S1'), types);
  const { groups } = groupCommands(parsed.commands);
  assert.deepEqual(groups.map((g) => g.key), ['new1', 'Q404', 'L7']);
  const created = planGroup(groups[0], null);
  assert.equal(created.create, true);
  assert.equal(created.changes, 3);
  assert.equal(created.v1, 'CREATE\nLAST\tLen\t"New"\nLAST\tP31\tQ5');
  const missing = planGroup(groups[1], state({ id: 'Q404', missing: true }));
  assert.equal(missing.rows[0].status, 'error');
  assert.equal(missing.v1, '');
  const lex = planGroup(groups[2], state({ id: 'L7', kind: 'lexeme' }));
  assert.deepEqual(lex.rows.map((r) => r.status), ['error', 'new']);
});

test('validateBatch reads types and entities, counts statuses', async () => {
  stub = stubFetch({
    [WD]: (p) => {
      if (p.get('props') === 'datatype') return { entities: Object.fromEntries(p.get('ids')!.split('|').map((id) => [id, TYPES[id] ? { id, datatype: TYPES[id] } : { id, missing: '' }])) };
      assert.equal(p.get('ids'), 'Q42');
      return { entities: { Q2: { id: 'Q2', lastrevid: 5, redirects: { from: 'Q42', to: 'Q2' }, labels: {}, claims: { P31: [{ id: 'Q2$1', mainsnak: itemSnak('P31', 'Q5') }] } } } };
    },
  });
  const v = await validateBatch('Q42\tP31\tQ5\nQ42\tP31\tQ6\nQ42\tP12345678\tQ5\nbad');
  assert.equal(v.plans.length, 1);
  assert.equal(v.plans[0].id, 'Q2');
  assert.equal(v.plans[0].redirectedFrom, 'Q42');
  assert.equal(v.counts.present, 1);
  assert.equal(v.counts.new, 1);
  assert.equal(v.counts.error, 2);
  assert.deepEqual(v.errors.map((e) => e.line), [3, 4]);
  assert.deepEqual(v.ids.sort(), ['P31', 'Q2', 'Q5', 'Q6']);
});

test('entityLabels uses the language, then English, then lemmas', async () => {
  stub = stubFetch({
    [WD]: (p) => {
      assert.equal(p.get('languages'), 'bn|en');
      return { entities: { Q5: { labels: { en: { value: 'human' } } }, P31: { labels: { bn: { value: 'নিদর্শন' }, en: { value: 'instance of' } } }, L7: { lemmas: { en: { value: 'cat' } } }, Q0: { missing: '' } } };
    },
  });
  assert.deepEqual(await entityLabels(['Q5', 'P31', 'L7', 'Q0', 'junk'], 'bn'), { Q5: 'human', P31: 'নিদর্শন', L7: 'cat' });
});

test('saveBsPlan posts wbeditentity (new=item or id+baserevid) and surfaces errors', async () => {
  const token = { v: 2 as const, accessToken: 't', refreshToken: null, expiresAt: 0 };
  const seen: URLSearchParams[] = [];
  let fail = false;
  stub = stubFetch({
    [WD]: (p) => {
      if (p.get('meta') === 'tokens') return { query: { tokens: { csrftoken: 'c+\\' } } };
      seen.push(p);
      if (fail) return { error: { code: 'editconflict', info: 'Edit conflict.' } };
      return { success: 1, entity: { id: p.get('id') || 'Q900', lastrevid: 77 } };
    },
  });
  const parsed = checkDatatypes(parseBatch('CREATE\nLAST\tLen\t"New"\nQ42\tP31\tQ5'), types);
  const { groups } = groupCommands(parsed.commands);
  const created = planGroup(groups[0], null);
  assert.deepEqual(await saveBsPlan(token, created, 's'), { id: 'Q900', revid: 77, nochange: false });
  assert.equal(seen[0].get('new'), 'item');
  assert.equal(seen[0].get('id'), null);
  assert.deepEqual(JSON.parse(seen[0].get('data')!), { labels: { en: { language: 'en', value: 'New' } } });
  const plan = planGroup(groups[1], state());
  assert.deepEqual(await saveBsPlan(token, plan, 's', 99), { id: 'Q42', revid: 77, nochange: false });
  assert.equal(seen[1].get('id'), 'Q42');
  assert.equal(seen[1].get('baserevid'), '99');
  assert.equal(JSON.parse(seen[1].get('data')!).claims[0].mainsnak.datavalue.value.id, 'Q5');
  fail = true;
  await assert.rejects(saveBsPlan(token, plan, 's'), (e: unknown) => e instanceof WikiError && e.code === 'editconflict');
  assert.deepEqual(await saveBsPlan(token, { ...plan, changes: 0 }, 's'), { id: 'Q42', revid: null, nochange: true });
});

test('bsSummary ends with the tool name', () => {
  assert.equal(bsSummary(1, ''), `Batch statements: 1 change · ${SITE_NAME}`);
  assert.equal(bsSummary(3, ' fix  ', ['wrong class']), `Batch statements: 3 changes; fix; wrong class · ${SITE_NAME}`);
});

test('planSingle plans exactly one entity group', async () => {
  stub = stubFetch({
    [WD]: (p) => {
      if (p.get('props') === 'datatype') return { entities: { P31: { id: 'P31', datatype: 'wikibase-item' } } };
      return { entities: { Q42: { id: 'Q42', lastrevid: 9, claims: {} } } };
    },
  });
  const one = await planSingle('Q42\tP31\tQ5\nQ42\tP31\tQ6');
  assert.equal(one.groups, 1);
  assert.equal(one.plan!.changes, 2);
  assert.equal(one.plan!.revid, 9);
  const two = await planSingle('Q42\tP31\tQ5\nQ43\tP31\tQ5');
  assert.equal(two.plan, null);
  assert.equal(two.groups, 2);
});
