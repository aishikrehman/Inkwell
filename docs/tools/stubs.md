# Stub expander (`stubs`)

Read-only. Finds short articles on the target wiki and shows what other wikis have on the same subject, so an editor can expand them. Nothing is saved on any wiki.

## Endpoints

| Method | Path | Body / query | Answer |
|---|---|---|---|
| GET | `/api/stubs/defaults` | `wiki` | `{ category, template, asbox }` — the target wiki's pages linked on Wikidata to enwiki `Category:Stubs`, `Template:Stub`, `Template:Asbox` (null when not linked) |
| POST | `/api/stubs/find` | `{ wiki, from: 'category'\|'template'\|'short'\|'list', name?, titles?, maxBytes = 3000, depth = 0 (0–3, category only), limit = 500 (≤ 5000) }` | `{ rows: [{ title, size, touched, user, qid }], scanned, truncated, categories }`, smallest first; redirects and missing pages left out; `maxBytes: 0` = any size; `titles` ≤ 500 |
| GET | `/api/stubs/sources` | `wiki`, `title`, `top = 8` (≤ 30), `prefer` (comma list of dbnames or language codes always shown) | `{ title, size, qid, label, description, own: Section[], sources: [{ wiki, lang, url, title, size, lead, sections: Section[] \| null, error? }], others, facts: [{ property, label, datatype, values, external }] }` |

`Section = { index, number, level, heading, anchor, size }`; `size` is in bytes, from the gap between section byte offsets (null for sections that come from a transcluded page).

## How it works

- **Defaults**: one `wbgetentities` call (`sites=enwiki`, three titles, `sitefilter=enwiki|<target>`), cached an hour. No wiki-specific names in code; the user can type any category or template (kept per wiki in the browser).
- **Find**: `categorymembers` (walking subcategories up to the chosen depth, at most 300 categories, in parallel), `embeddedin` (namespace 0) or `querypage=Shortpages`; then `info|pageprops|revisions` in 50-title chunks in parallel for size, last edit and Wikidata item.
- **Sources**: the page's item → its sitelinks on the same project family (host suffix, e.g. `wikipedia.org`) → size of each article (`prop=info`, 16 at a time, cached 10 min) → the largest `top` plus the `prefer` ones get `action=parse&prop=sections` (6 at a time, cached). Facts: the item's best-rank statements (up to 5 values each) with property and value labels in the target language, falling back to English (labels cached 30 min); identifiers are flagged `external` and hidden by default in the UI.
- **Translate hand-off**: links go to `/tool/translate?wiki=<target>&from=<wiki>&title=<title>&section=<index>` and set the shared source wiki to `<wiki>`. The Translate page does not read these query parameters yet (it only uses the shared source/target wikis), so the title has to be typed there.
