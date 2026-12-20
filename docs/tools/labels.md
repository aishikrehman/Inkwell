# Labels in many languages — `/tool/labels`

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| GET | /api/labels/languages?uselang=en | – | – | `{languages: {code, name, autonym}[]}` Wikidata term languages (`meta=wbcontentlanguages`, context `term`), sorted by code; English list cached a day |
| POST | /api/labels/items | – | `{wiki, titles: string[] (≤ 500)}` | `{items: {title, qid \| null}[]}` from `pageprops.wikibase_item`, redirects followed |
| POST | /api/labels/load | – | `{ids: string[] \| string (≤ 500 Q-ids), languages: string[] (1–60)}` | `{items: ItemTerms[]}`; `ItemTerms` = `{id, revid, missing?, labels: {lang: string}, descriptions: {lang: string}, aliases: {lang: string[]}, sitelinks: {lang: title} /* that language's Wikipedia */, suggest: {lang: label} /* sitelink title without disambiguation brackets, only where the label is empty */}` |
| POST | /api/labels/translate | – | `{from, to, texts: string[] (≤ 500), engine? = 'mint'}` | `{texts: string[]}` same order; `''` where the engine gave nothing new |
| POST | /api/labels/save | yes | `{id, baserevid?, labels?: {lang: string}, descriptions?: {lang: string}, aliases?: {lang: string[]} /* full new list */, note?}` | `{id, revid, nochange, count, languages}`; empty string removes a label/description; 400 `{code:'badterm'}` when label = description or a value is over 250 characters; Wikidata errors (e.g. `modification-failed` for a label+description already used by another item, `editconflict`) come back with their code |

## How it works

- Items come from pasted Q-ids/links or from any page list on a chosen wiki (PageListPicker), mapped to their Wikidata items.
- The chosen languages (plus the source and copy-from languages) are read with one `wbgetentities` per 50 items, together with the sitelinks of those languages' Wikipedias.
- The table shows one field at a time (labels / descriptions / also known as). Empty cells are tinted, changed cells are yellow, invalid cells red; each suggested cell names where it came from.
- Suggestions only fill empty cells: Wikipedia titles (brackets stripped), MinT translation of the source language's label or description (core `translateTexts`), and, only on request, copying a label (e.g. `mul` or `en`) to languages whose autonym is written in the same script as the label.
- Saving re-reads the item, checks label ≠ description and length ≤ 250, then sends one `wbeditentity` with only the changed labels/descriptions and alias add/remove operations, with `baserevid`. Save all runs item by item with Pause/Stop and a delay; an error is shown on that item and the run goes on.
- Edit summary: `Labels in many languages: N term changes (langs); note (Wikimedia ToolKIT)` (Wikibase adds its own automatic part).
