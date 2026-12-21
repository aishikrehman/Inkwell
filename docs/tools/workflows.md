# Workflows — `/tool/workflows`

A workflow = name, page source, ordered steps, summary note, minor flag. Core in `packages/core/src/workflows.ts`; text tools reuse the Recipes transforms (`transformText`, `combineSummaries`, `validateStep`) without changing them, and the page uses Recipes' `StepEditor` for tool steps.

- Sources: pasted list (or any `PageListPicker` list, or a list handed over from SPARQL), category (+ depth), pages using a template, backlinks, search, prefix, SPARQL (items of the first item column → their sitelinks on the wiki).
- Steps: any Recipes tool, find and replace (plain or regex), add text at the top or end, move the page (pattern with `{title}`, `{name}`, `{base}`, `{ns}`; at most one), Wikidata label/description/alias of the page's item. Steps can be switched off.
- Every page is checked first (diff, planned move, Wikidata changes); only checked pages run, with a delay, Pause and Stop. The server re-plans each page and refuses when it changed since the check.
- Kept per user in the `SavedWorkflow` table (≤ 100, unique names); the current draft is kept in the browser. JSON import/export.

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| GET | /api/workflows | yes | – | `{workflows: [{id, name, wiki, updatedAt, workflow}]}` |
| POST | /api/workflows/save | yes | `{id?, wiki, workflow}` | `{id, name}` |
| POST | /api/workflows/:id/delete | yes | – | `{ok}` |
| POST | /api/workflows/list | – | `{wiki, source}` | `{titles, truncated, missing}` |
| POST | /api/workflows/plan | – | `{wiki, source?, title, workflow}` | `{title, text, changed, summary, steps, move, wikidata, revid, qid, diff}` |
| POST | /api/workflows/run | yes | `{wiki, source?, title, workflow, baseRevid}` | `{title, revid, moved, wikidata, errors, nochange}` |

Edits, moves and Wikidata changes are logged in My edits as tool `workflows`.
