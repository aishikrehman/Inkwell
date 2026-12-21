# Script & gadget manager — `/tool/scripts`

Core in `packages/core/src/userscripts.ts`. Three tabs:

- **Directory**: a list page of user scripts parsed from its row template (both kept in the browser; default `enwiki` · `Wikipedia:User scripts/List` · `User script table row`, changeable). Search, section and JS/CSS filters; "Code" shows the script source (with size and last editor) before installing.
- **Installed**: import lines (`importScript`, `importStylesheet`, `mw.loader.load`, `importScriptURI`) in `User:<name>/common.js` on the chosen wiki and `User:<name>/global.js` on Meta; turn off (comment out), turn on, remove.
- **Gadgets**: the wiki's gadgets by section with the user's current state; changes are saved with `action=options` (`gadget-<id>=1|0`).

Install/remove/toggle requests queue in the Changes card per target (this wiki or all wikis), are reviewed as a diff, then saved as one edit. New imports are written as `mw.loader.load('//host/w/index.php?title=…&action=raw&ctype=…')` lines with a backlink comment.

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| GET | /api/scripts/directory | – | `?wiki&page&row?` | `{title, home, scripts: [{id, name, code, doc, desc, section, kind, forkOf, ref: {wiki /* host */, title}}]}` |
| GET | /api/scripts/source | – | `?host&title` | `{title, host, size, text, lastEdit, lastUser, model}` |
| GET | /api/scripts/installed | yes | `?wiki` | `{local, global}` each `{wiki, host, title, exists, revid, scripts}` |
| POST | /api/scripts/plan | yes | `{wiki, scope: 'local'\|'global', add: [{wiki, title}], remove, disable, enable}` | `{title, wiki, revid, before, after, diff, added, removed, toggled, already}` |
| POST | /api/scripts/save | yes | same + `baseRevid` | `{title, revid, nochange}` |
| GET | /api/scripts/gadgets | – | `?wiki&lang` | `{gadgets: [{id, name, desc, section, default, hidden, enabled, rights}], mine}` |
| POST | /api/scripts/gadgets | yes | `{wiki, changes: {id: boolean}}` | `{changed}` |

Editing `.js` user pages needs the OAuth consumer to have the "Edit your user CSS/JSON/JavaScript" grant; `action=options` needs "Edit your preferences". Logged in My edits as tool `scripts`.
