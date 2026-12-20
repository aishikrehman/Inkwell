# Maintenance tagging (`tagger`)

Twinkle-like tagging that works on any wiki. Page: `/tool/tagger`. Core: `packages/core/src/tagger.ts`. Route: `apps/api/src/routes/tagger.ts`.

## Endpoints

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| POST | /api/tagger/find | – | `{wiki}` | `{tags:[{key,label,en,qid,name\|null,dated}], multiple:name\|null, set:TagSet}` |
| POST | /api/tagger/load | – | `{wiki, title}` | `{set:TagSet}` (page content must be JSON) |
| POST | /api/tagger/check | – | `{wiki, title, set, add:[key], remove:[key], date, group, diff?, follow?}` | `{title, revid, oldText, text, present:[{key\|null,name,inMultiple}], added:[name], removed:[name], skipped:[key], grouped, diff}` |
| POST | /api/tagger/save | yes | `{wiki, title, text, baseRevid, added:[name], removed:[name], note?}` | `{revid, nochange, title}` |

`TagSet` = `{tags:[{key,label,name,dated,params}], multiple, dateParam, above:[name]}`. Names are template names without the namespace.

## How it works

- Template names differ per wiki, so the tool works from a tag set kept per wiki in the browser (`wi-tagger-set:<dbname>`). "Find templates on this wiki" resolves a built-in list of enwiki maintenance templates (Unreferenced, More citations needed, Orphan, Uncategorized, Cleanup, Notability, Copy edit, Dead end, Underlinked, Expand, Multiple issues, …) through enwiki → Wikidata sitelinks to the local titles. The user picks which to use, edits rows, adds their own, and can export/import JSON or load a JSON page from the wiki.
- On check, redirects of every template in the set are fetched (cached 1 h), so tags written under another name are seen and can be removed.
- Tags are added at the top of the page, after templates listed under "kept above" (e.g. short description, hatnotes) or where the existing tags start. `date` is written as given into tags marked dated, using the set's date parameter name. Tags already on the page are skipped.
- With grouping on and a Multiple issues template in the set, two or more tags end up inside it (loose tags at the top are pulled in). An existing group is always reused; when it would hold only one tag it is unwrapped.
- Batch: a page list (PageListPicker or pasted), review of every diff (Save / Skip / Stop) or saving without review, Pause/Stop, delay between saves (default 5 s). Deletion tags are left out on purpose.
- Edit summary (local helper until the lead adds a summary kind): `Maintenance tags: +{{A}}, {{B}}; −{{C}} (Wikimedia ToolKIT)`.
