import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyLinkChoices, disambigEntries, disambigLinkPages, disambigOptions, findDisambigLinks, findDuplicateLinks, linkKey, parseLinks } from './disambig';
import { bn, en, stubFetch } from './test/fake';

const page = (title: string, content: string) => ({ query: { pages: [{ pageid: 1, ns: 0, title, revisions: [{ revid: 7, timestamp: 't', slots: { main: { content } } }] }] } });

test('link keys normalise case, underscores and fragments and skip files, categories and interwikis', () => {
  assert.equal(linkKey(en, 'foo_bar#x'), 'Foo bar');
  assert.equal(linkKey(en, ':Category:x'), 'Category:X');
  assert.equal(linkKey(en, 'Category:x'), null);
  assert.equal(linkKey(bn, 'চিত্র:x.jpg'), null);
  assert.equal(linkKey(bn, 'en:Paris'), null);
  assert.equal(linkKey(en, '#Section'), null);
});

test('parses links outside comments and nowiki, with sections and context', () => {
  const text = 'Lead [[A]] x\n== One ==\n<!-- [[B]] --> [[b|Bee]] <nowiki>[[C]]</nowiki>\n[[File:X.jpg|thumb|cap [[D]]]]';
  const links = parseLinks(text, en);
  assert.deepEqual(links.map((l) => [l.key, l.label, l.section]), [['A', null, ''], ['B', 'Bee', 'One'], ['D', null, 'One']]);
  assert.equal(links[0].before, 'Lead ');
  assert.equal(links[0].after, ' x');
});

test('duplicate links: later ones only, outside templates and refs, optionally per section', () => {
  const text = '[[A]] [[B]] {{T|[[A]]}} <ref>[[A]]</ref> [[a|again]]\n== S ==\n[[A]] [[B]] [[B]]';
  assert.deepEqual(findDuplicateLinks(text, en).map((l) => l.raw), ['[[a|again]]', '[[A]]', '[[B]]', '[[B]]']);
  assert.deepEqual(findDuplicateLinks(text, en, { perSection: true }).map((l) => l.raw), ['[[a|again]]', '[[B]]']);
});

test('applies retarget, unlink and keep choices', () => {
  const text = 'x [[Mercury]] y [[mercury|metal]] z [[Mercury (planet)|Mercury]] [[Mercury#Use]]';
  const links = parseLinks(text, en);
  const r = applyLinkChoices(text, [
    { ...links[0], action: 'retarget', to: 'Mercury (planet)' },
    { ...links[1], action: 'retarget', to: 'Mercury (element)' },
    { ...links[2], action: 'keep' },
    { ...links[3], action: 'unlink' },
  ], en);
  assert.equal(r.text, 'x [[Mercury (planet)|Mercury]] y [[Mercury (element)|metal]] z [[Mercury (planet)|Mercury]] Mercury#Use');
  assert.deepEqual([r.applied, r.retargeted, r.unlinked, r.skipped], [3, 2, 1, 0]);
});

test('retarget to the shown text keeps a plain link; stale positions are skipped', () => {
  const text = '[[Java|java]] [[Old]]';
  const links = parseLinks(text, en);
  const r = applyLinkChoices(text, [{ ...links[0], action: 'retarget', to: 'Java' }, { ...links[1], raw: '[[Other]]', action: 'unlink' }], en);
  assert.equal(r.text, '[[java]] [[Old]]');
  assert.equal(r.skipped, 1);
});

test('finds links to disambiguation pages, also through redirects', async () => {
  const f = stubFetch({
    [en.api]: (p) => {
      if (p.get('generator') === 'links') {
        return { query: { redirects: [{ from: 'Merc', to: 'Mercury' }], pages: [{ title: 'Mercury', pageprops: { disambiguation: '' } }, { title: 'Venus' }, { title: 'Jupiter (disambiguation)', pageprops: { disambiguation: '' } }] } };
      }
      return page('Planets', 'See [[Mercury]], [[merc|Merc]] and [[Venus]]. {{About|Jupiter (disambiguation)}}');
    },
  });
  try {
    const r = await findDisambigLinks(en, 'Planets');
    assert.deepEqual(r.links.map((l) => [l.raw, l.dab]), [['[[Mercury]]', 'Mercury'], ['[[merc|Merc]]', 'Mercury']]);
    assert.deepEqual(r.hidden, ['Jupiter (disambiguation)']);
  } finally {
    f.restore();
  }
});

test('lists the options of a disambiguation page in order with descriptions', async () => {
  const text = "'''Mercury''' may be:\n* [[Mercury (planet)]], the first planet\n* [[Mercury (element)|Mercury]], a ''metal''<ref>x</ref>\n* [[Category:Foo]]\n== See also ==\n* [[Mercury]]\n{{Disambiguation}}\n[[Freddie Mercury]]";
  assert.deepEqual(disambigEntries(text, en, 'Mercury'), [
    { target: 'Mercury (planet)', description: 'Mercury (planet), the first planet' },
    { target: 'Mercury (element)', description: 'Mercury, a metal' },
    { target: 'Freddie Mercury', description: '' },
  ]);
  const f = stubFetch({
    [en.api]: (p) => (p.get('prop')?.includes('info')
      ? { query: { pages: [{ title: 'Mercury (planet)' }, { title: 'Mercury (element)', missing: true }, { title: 'Freddie Mercury', redirect: true }] } }
      : page('Mercury', text)),
  });
  try {
    const r = await disambigOptions(en, 'Mercury');
    assert.deepEqual(r.options.map((o) => [o.target, o.missing, o.redirect]), [['Mercury (planet)', false, false], ['Mercury (element)', true, false], ['Freddie Mercury', false, true]]);
  } finally {
    f.restore();
  }
});

test('reads Special:DisambiguationPageLinks and resolves the linking pages', async () => {
  const f = stubFetch({
    [en.api]: (p) => (p.get('list') === 'querypage'
      ? { query: { querypage: { results: [{ title: 'Mercury', value: '11' }, { title: 'Mercury', value: '12' }, { title: 'Java', value: '11' }] } } }
      : { query: { pages: [{ pageid: 11, title: 'Planets' }, { pageid: 12, title: 'Gods' }] } }),
  });
  try {
    const r = await disambigLinkPages(en, 100);
    assert.deepEqual(r.titles, ['Planets', 'Gods']);
    assert.deepEqual(r.pairs[2], { page: 'Planets', dab: 'Java' });
  } finally {
    f.restore();
  }
});
