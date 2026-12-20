# Wikidata Merge (`wdmerge`)

Merges two Wikidata items, one pair or a pasted list of pairs.

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| POST | /api/wdmerge/items | – | `{ids: string[] (≤ 100), lang}` | `{items: ItemView[]}` |
| POST | /api/wdmerge/check | – | `{a, b, lang}` (Q-ids or item URLs) | `MergeCheck`: `{a, b: ItemView, keep, sitelinkConflicts: {site, a, b}[], descriptionConflicts: {lang, a, b}[], aLinksB: string[], bLinksA: string[], sharedSitelinks: string[], problems: ('missing'\|'redirect'\|'same'\|'linked'\|'sitelinks'\|'descriptions')[]}` |
| POST | /api/wdmerge/merge | yes | `{from, to, ignoreDescriptions?, ignoreSitelinks?, redirect? = true, note?}` | `{from, to, redirected, revid}` |

`ItemView` = `{id, missing, redirectTo, lastrevid, modified, labels, descriptions, aliases (user language + en only), sitelinks (all), statements, properties, labelCount, descriptionCount, linksTo}`.

## How it works

- `check` reads both items in full with `wbgetentities` and compares them: sitelinks on the same wiki with different titles, descriptions in the same language with different text (all languages), and whether either item points at the other in a statement value or qualifier (`linked`). `keep` defaults to the lower (older) Q-id.
- The page blocks the merge while a problem remains that the options do not ignore (`linked`, `missing`, `redirect`, `same` always block).
- `merge` calls `wbmergeitems` (with `ignoreconflicts=description|sitelink` from the options). Wikibase turns the emptied item into a redirect itself; if it did not and `redirect` is on, `wbcreateredirect` is tried. The edit is logged with tool `wdmerge`, wiki `wikidatawiki`.
- Batch: pairs are checked first (no edits); the user picks which to merge and which side to keep; each pair is checked again just before its merge, with Pause/Stop and a delay (default 5 s).
