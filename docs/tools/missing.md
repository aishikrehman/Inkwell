# Missing articles (`missing`)

Two tabs at `/tool/missing` (`?tab=unconnected` opens the second).

- **Missing**: articles on the source wiki with no sitelink on the target wiki. Source: a category (depth 0–5, main namespace), a page list, a Wikidata class/property builder (the query itself filters on both wikis and orders by sitelinks), or any SPARQL query (items from `?item`, else the first item column). Rows show sitelink count, optional page views (source wiki, `prop=pageviews`, 30 or 60 days), and the Wikidata label/description (target language, then source language, then English, with a language badge when not the target's). Each row links to Translate and Importer (`?source=&wiki=&title=`). Export as CSV or a sortable wikitable (copy or download). Disambiguation pages are skipped.
- **Unconnected**: pages on the target wiki without a Wikidata item, from Special:UnconnectedPages or any page list. Suggestions come from the page's interlanguage links (items whose sitelink on that wiki matches; count shown) and `wbsearchentities` on the title in the target language and English. Each suggestion shows label, description and whether the item already has a target sitelink (then it cannot be chosen). Strong single matches are preselected; the user reviews, then connects with delay, pause and stop.

Core: `packages/core/src/missing.ts`. Wikidata calls are chunked by 50 and run in parallel (`pmap`); searches are cached for 10 minutes.

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| POST | `/api/missing/find` | no | `{ source, wiki, from: 'category'\|'list'\|'class'\|'sparql', category?, depth?, titles?, cls?, prop?, value?, subclasses?, query?, limit? (≤2000), views?: 0\|30\|60, sort?: 'sitelinks'\|'views'\|'title' }` | `{ rows: [{ title, qid, sitelinks, views, label, labelLang, description, descriptionLang }], checked, truncated, prefix }` (`prefix`: interwiki prefix of the source on the target wiki, or null) |
| GET | `/api/missing/unconnected?wiki=&limit=` | no | | `{ titles, cached, cachedAt }` (main namespace only) |
| POST | `/api/missing/suggest` | no | `{ wiki, titles (≤50), search? }` | `{ rows: [{ title, exists, qid, disambig, langlinks, suggestions: [{ qid, label, description, linked, via: ('langlinks'\|'search'\|'search-en')[], matches }] }] }` |
| POST | `/api/missing/connect` | yes | `{ wiki, title, qid, note? }` | `{ qid, title, revid, labelAdded }` — refuses when the page already has an item or the item already has a target sitelink. Sets the sitelink (and the target-language label when missing), summary `Connected [[<dbname>:<title>]]` + note + site tail; logged in My edits as tool `missing` on `wikidatawiki`. |
