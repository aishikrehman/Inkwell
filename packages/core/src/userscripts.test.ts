import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyScriptChanges, importLine, parseImports, parseScriptList, scriptLocation } from './userscripts';

test('parses a script directory', () => {
  const list = parseScriptList('== Editing ==\n=== Links ===\n{{User script table row|name=Fixer|code=User:A/fix.js|doc=User:A/fix|desc=Fixes [[link]]s {{kbd|Alt|F}}}}\n{{user script table row|code=m:User:B/skin.css|indent=1|desc=x}}');
  assert.equal(list.length, 2);
  assert.deepEqual([list[0].name, list[0].kind, list[0].desc, list[0].section], ['Fixer', 'js', 'Fixes links Alt+F', ['Editing', 'Links']]);
  assert.deepEqual([list[1].name, list[1].kind, list[1].forkOf], ['skin', 'css', 'Fixer']);
  assert.deepEqual(scriptLocation('m:User:B/x.js', 'bn.wikipedia.org'), { wiki: 'meta.wikimedia.org', title: 'User:B/x.js' });
  assert.deepEqual(scriptLocation('User:B/x.js', 'bn.wikipedia.org'), { wiki: 'bn.wikipedia.org', title: 'User:B/x.js' });
  assert.deepEqual(scriptLocation('fr:Utilisateur:C/y.js', 'en.wikipedia.org'), { wiki: 'fr.wikipedia.org', title: 'Utilisateur:C/y.js' });
});

test('reads and changes import lines', () => {
  const text = "importScript('User:A/one.js');\n// mw.loader.load('//meta.wikimedia.org/w/index.php?title=User:B/two.js&action=raw&ctype=text/javascript');\nvar x = 1;\n";
  const found = parseImports(text, 'en.wikipedia.org');
  assert.deepEqual(found.map((s) => [s.key, s.enabled]), [['en.wikipedia.org|User:A/one.js', true], ['meta.wikimedia.org|User:B/two.js', false]]);
  const r = applyScriptChanges(text, 'en.wikipedia.org', { remove: ['en.wikipedia.org|User:A/one.js'], add: [{ wiki: 'meta.wikimedia.org', title: 'User:B/two.js' }, { wiki: 'en.wikipedia.org', title: 'User:C/three.css' }] });
  assert.deepEqual([r.removed, r.toggled, r.added], [['en.wikipedia.org|User:A/one.js'], ['meta.wikimedia.org|User:B/two.js'], ['en.wikipedia.org|User:C/three.css']]);
  assert.equal(r.text, `mw.loader.load('//meta.wikimedia.org/w/index.php?title=User:B/two.js&action=raw&ctype=text/javascript');\nvar x = 1;\n${importLine({ wiki: 'en.wikipedia.org', title: 'User:C/three.css' })}\n`);
  assert.match(importLine({ wiki: 'en.wikipedia.org', title: 'User:C/three.css' }), /ctype=text\/css', 'text\/css'\)/);
  const again = applyScriptChanges(r.text, 'en.wikipedia.org', { add: [{ wiki: 'en.wikipedia.org', title: 'User:C/three.css' }], disable: ['meta.wikimedia.org|User:B/two.js'] });
  assert.deepEqual([again.already, again.toggled], [['en.wikipedia.org|User:C/three.css'], ['meta.wikimedia.org|User:B/two.js']]);
  assert.match(again.text, /^\/\/ mw\.loader/);
});
