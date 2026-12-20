# Batch editor — `/tool/batchedit`

AWB/JWB-style find and replace over a list of pages. Core: `packages/core/src/batchedit.ts`; route: `apps/api/src/routes/batchedit.ts`; page: `apps/web/src/pages/tools/BatchEdit.vue` (+ `components/batchedit/`).

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| GET | /api/batchedit/packs | – | – | `{packs: RulePack[]}` built-in packs (`typography`, `dashes`, `whitespace`, `categories`) |
| POST | /api/batchedit/test | – | `{wiki?, text (≤ 2 MB), rules: Rule[]}`; `wiki` only needed for `dupcats` | `{text, changed, hits: RuleHit[]}`; 400 `{code:'badrules'}` / `{code:'slowrules'}` |
| POST | /api/batchedit/page | – | `{wiki, title, rules: Rule[]}` | `{title, revid, timestamp, oldText, text, changed, hits}`; 404 `{code:'missingtitle'}` |
| GET | /api/batchedit/rules?wiki=&title= | – | – | `{title, name, rules}` read from an on-wiki JSON page (redirects followed); 400 `{code:'badrules'}` |
| POST | /api/batchedit/save | yes | `{wiki, title, text, baseRevid?, summary?, rules?: string[] /* names of rules that changed the page */, changes?, minor?}` | `{revid, nochange, title, summary}`; summary defaults to "Batch edit: <rule names> (Wikimedia ToolKIT)" in the wiki's language |

`Rule` = `{kind: 'plain'|'regex'|'dupcats', name?, find?, replace?, flags? ('imsu', g is always on), enabled? = true, mainOnly? = false}` (≤ 100 rules).
`RuleHit` = `{index, name, count, blocked?, error?}`.

## How it works

- `applyRules(text, rules, {site})` runs the enabled rules in order. Plain rules replace literally; regex rules take `$1`, `$<name>`, `$&` and `\n`/`\t` in the replacement.
- With `mainOnly`, protected regions (comments, `<nowiki>`, `<pre>`, `<math>`, `<syntaxhighlight>`, `<gallery>` and similar tags, nested templates, tag markup, link targets, URLs) are swapped for private-use placeholders first. If a rule removes or copies a placeholder, that rule is undone for the page and reported as `blocked`.
- `dupcats` removes repeated category links (any local or canonical name/alias of namespace 14) and keeps the first.
- On the server, rules run inside `vm` with a 3 s timeout (`applyRulesLimited`) so a slow regex cannot block the API.
- The page walks the list one page at a time: read + apply on the server, diff with `/api/diff`, then Save / Skip (or auto-save with a confirmation over N pages), with Pause/Stop and a delay between saves. Rules, saved packs and the page list live in localStorage (`wi-batchedit:*`); packs can be exported/imported as JSON or loaded from a wiki page.
