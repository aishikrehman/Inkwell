# SDC tagger — `/tool/sdc`

Works on Commons (`commonswiki`) only. Core in `packages/core/src/sdc.ts`. Suggestions: the file's visible categories → their Wikidata items (`wikibase_item`) → the main topic (P301) of category items, or the item itself.

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| POST | /api/sdc/files | – | `{titles (≤ 200), lang}` | `{files: [{title, mid, exists, thumb, depicts, captions, revid}], labels}` |
| POST | /api/sdc/suggest | – | `{titles (≤ 50), lang}` | `{suggestions: {title: [{id, label, from}]}}` |
| GET | /api/sdc/search | – | `?q&lang` | `{hits}` |
| POST | /api/sdc/preview | – | `{items: [{title, depicts, captions}], replaceCaptions, lang}` | `{plans: [{title, exists, plan: {mid, addDepicts, captions, keptCaptions} \| null}], labels}` |
| POST | /api/sdc/save | yes | `{title, depicts, captions, replaceCaptions, note?}` | `{title, nochange, revid, plan}` — re-reads the file, adds only missing P180 statements, sets captions (existing ones kept unless `replaceCaptions`), one `wbeditentity` with `baserevid` |

The page reviews every file first, then saves with a delay (default 5 s), Pause and Stop. Logged in My edits as tool `sdc`.
