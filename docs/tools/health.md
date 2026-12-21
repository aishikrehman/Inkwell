# Page health

Checks one page (or a list) and gives a score from 0 to 100 with findings, each with a fix.

| Method | Path | Body | Answer |
|---|---|---|---|
| POST | `/api/health/check` | `{ wiki, source?, title, stubChars? }` | `HealthReport` |
| POST | `/api/health/fix` | `{ wiki, source?, title, transform, options? }` | `{ title, revid, oldText, text, changed, changes, summary, notes, diff }` |
| POST | `/api/health/save` (login) | `{ wiki, title, text, baseRevid, summary, changes, note? }` | `{ revid, nochange, title, summary }` |
| POST | `/api/v1/health` (public, CORS, 20/min) | as check | `HealthReport` |

`HealthReport`: `{ wiki, title, exists, revid, ns, qid, length, prose, score, findings[], checked[], notes[] }`. A finding: `{ id, severity: high|medium|low|info, count, items[], message, hint, fix: { transform?, options?, panel?, tool?, url } | null }`. `message` has `{n}` for `count`.

## Checks

| id | severity | fix |
|---|---|---|
| `missing` | high | Importer |
| `redirect` | info | |
| `fixable-links` / `-categories` / `-templates` (Link Fixer dry run, needs `source`) | medium | transform `linkfixer`, panel `fixlinks` |
| `red-links` (links in the text) | low | WikiEdit |
| `red-categories` | medium | transform `kitcat` `{ tidy: { removeRed: true } }`, panel `categories` |
| `uncategorized` (no visible category) | medium | panel `categories` |
| `unsourced` (articles; no `<ref>` or sfn/harv) | high | panel `tags` |
| `bare-refs` | medium | transform `reffill`, panel `refs` |
| `disambig-links` | medium | panel `disambig` |
| `redirect-links` | low | transform `redirects` |
| `no-item` / `unlinked-item` (item found from language links or the source page) | medium | panel `wikidata` |
| `no-shortdesc` (only where enwiki's Template:Short description has a local sitelink) | low | WikiEdit |
| `orphan` (no article backlinks) | low | |
| `dead-end` (no links to existing articles) | medium | WikiEdit |
| `stub` (text shorter than `stubChars`, default 1500) | low | panel `tags` |

Score: 100 minus 20/10/5/0 per high/medium/low/info finding (×1.5 when count > 5), floored at 0. Fix URLs open `/tool/wikiedit?wiki=&title=&panel=`. The page accepts `?wiki=&title=` and checks at once.
