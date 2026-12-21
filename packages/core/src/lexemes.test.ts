import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { buildEntry, checkNewLexeme, DEFAULT_ENTRY, loadLexeme, mergeEntry, searchEntities } from './lexemes';
import { config } from './config';
import { stubFetch } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

const entity = {
  id: 'L7', type: 'lexeme', lastrevid: 55, lemmas: { bn: { language: 'bn', value: 'বই' } }, language: 'Q9610', lexicalCategory: 'Q1084',
  forms: [{ id: 'L7-F1', representations: { bn: { language: 'bn', value: 'বইগুলো' } }, grammaticalFeatures: ['Q146786'] }],
  senses: [{ id: 'L7-S1', glosses: { bn: { language: 'bn', value: 'গ্রন্থ' }, en: { language: 'en', value: 'book' } } }],
};

test('loads a lexeme with labels and builds an entry', async () => {
  stub = stubFetch({ [config.wikidataApi]: (p) => {
    if (p.get('props') === 'labels') return { entities: { Q9610: { labels: { bn: { value: 'বাংলা' } } }, Q1084: { labels: { en: { value: 'noun' } } }, Q146786: { labels: { bn: { value: 'বহুবচন' } } } } };
    return { entities: { L7: entity } };
  } });
  const lex = await loadLexeme('L7', 'bn');
  assert.equal(lex.revid, 55);
  assert.equal(lex.labels.Q9610, 'বাংলা');
  assert.equal(lex.labels.Q1084, 'noun');
  const text = buildEntry(lex, DEFAULT_ENTRY, ['bn']);
  assert.match(text, /^== বাংলা ==/);
  assert.match(text, /'''বই'''/);
  assert.match(text, /^# গ্রন্থ$/m);
  assert.match(text, /^\* বইগুলো \(বহুবচন\)$/m);
  assert.equal(buildEntry(lex, { entry: '{lemma}|{senses}', sense: '{n}. {gloss}', form: '' }, ['en']), 'বই|1. book\n');
  assert.equal(mergeEntry('Old\n\n', 'New\n'), 'Old\n\nNew\n');
  await assert.rejects(loadLexeme('Q1', 'bn'), /lexeme id/);
});

test('checks a new lexeme and searches', async () => {
  assert.equal(checkNewLexeme({ lemma: 'বই', lemmaLang: 'bn', language: 'Q9610', category: 'Q1084' }), null);
  assert.match(checkNewLexeme({ lemma: 'বই', lemmaLang: 'bn', language: 'bangla', category: 'Q1084' })!, /language/);
  stub = stubFetch({ [config.wikidataApi]: (p) => {
    assert.equal(p.get('type'), 'lexeme');
    return { search: [{ id: 'L7', label: 'বই', description: 'Bengali, noun' }] };
  } });
  assert.deepEqual(await searchEntities('বই', 'bn'), [{ id: 'L7', label: 'বই', description: 'Bengali, noun' }]);
});
