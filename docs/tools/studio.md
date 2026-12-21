# Template & module studio — `/tool/studio`

Two tabs. Core in `packages/core/src/studio.ts`.

**Edit and test**: code (wikitext editor for templates, Lua editor for modules), `/doc` and TemplateData (JSON, "Add parameters from the code", "Put into /doc"). Sample calls render with the unsaved code through TemplateSandbox (`templatesandboxtext`) when the wiki has it; otherwise parameters are filled into the template code first (marked "Approximate"; modules need the sandbox). The Scribunto console (`action=scribunto-console`, anonymous) runs Lua lines against the unsaved module and jumps to the error line. Saving shows diffs of the code and doc pages first; the target can be changed to the user's sandbox.

**Parameter migrator**: rules (rename, merge with a separator, remove (optionally only when empty), add when missing) apply to every call of the template and of its redirects, nested calls included, skipping comments/nowiki/pre. A rename onto a parameter that already has another value is a conflict and that call is left alone. Pages are checked 50 at a time, reviewed (changed block, rule log, conflicts) and saved with a delay, Pause and Stop; the server re-reads each page and refuses when it changed since the check.

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| GET | /api/studio/caps | – | `?wiki` | `{templateSandbox, console, scribunto}` |
| GET | /api/studio/page | – | `?wiki&title` | `{title, kind, exists, revid, code, doc: {title, exists, revid, text}, templateData, params}` |
| POST | /api/studio/preview | – | `{wiki, title, code, call}` | `{mode: 'sandbox'\|'substituted', html, templates}` |
| POST | /api/studio/console | – | `{wiki, title, code, question, session?}` | `{type, print, result, message, line, session}` |
| POST | /api/studio/diff | – | `{wiki, items: [{title, text}] (1–2)}` | `{items: [{title, exists, revid, same, diff}]}` |
| POST | /api/studio/save | yes | `{wiki, title, text, baseRevid?, note?}` | `{title, revid, nochange}`; only Template/Module pages, their /doc, or the user's own User: pages |
| GET | /api/studio/names | – | `?wiki&title` | `{names}` template + redirects |
| POST | /api/studio/migrate | – | `{wiki, template, rules, titles (≤ 50)}` | `{names, rows: [{title, revid, exists, changed, calls, log, conflicts, before, after}]}` |
| POST | /api/studio/migrate/save | yes | `{wiki, title, template, rules, baseRevid, note?}` | `{title, revid, nochange, conflicts}` |

Logged in My edits as tool `studio`.
