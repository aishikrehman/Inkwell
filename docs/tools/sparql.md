# SPARQL editor — `/tool/sparql`

Queries run from the browser straight to `query.wikidata.org` (CodeMirror editor with SPARQL highlighting, Ctrl+Enter runs). Examples are built from the chosen wiki's language and URL. Results: table (paged, 100 rows), map (points from `wktLiteral` columns on OpenStreetMap tiles), chart (bars from the first numeric column), CSV / JSON download. Core helpers in `packages/core/src/sparql.ts` (also used by Workflows' SPARQL source); browser copies in `apps/web/src/components/sparql/sparql.ts`.

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| POST | /api/sparql/titles | – | `{wiki, ids: string[] /* Q-ids, ≤ 5000 */}` | `{titles, missing}` — the item's sitelink on `wiki` |

"Use as a page list": a column of items becomes local titles (through sitelinks), a column of article URLs on the chosen wiki or Commons `Special:FilePath` URLs is used as is. The list can be copied, downloaded, opened in Workflows or the SDC tagger (`localStorage['wi-handoff']`, `?list=handoff`) or turned into a Worklist.
