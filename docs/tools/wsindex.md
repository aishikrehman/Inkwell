# Wikisource Index wizard (`wsindex`)

Creates an `Index:` page for a PDF/DjVu file and checks how far its pages are proofread and transcluded.

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| GET | /api/wsindex/config?wiki=bnwikisource | – | – | `ProofreadConfig`: `{indexNs, pageNs, indexPrefix, pagePrefix, levels: {level, name}[], fields: IndexField[], fieldsFrom: string \| null}`; 502 `{code:'noproofread'}` without ProofreadPage |
| GET | /api/wsindex/file?wiki=…&file=… | – | – | `IndexFile`: `{title, exists, shared, mime, pages, size, width, height, url, thumb, metadata: {[name]: string}}` |
| GET | /api/wsindex/status?wiki=…&index=… | – | index or file name, prefix optional | `IndexStatus`: `{index, exists, file, pageCount, rows: {title, n, label, exists, quality, transcludedIn: string[]}[], counts: {total, missing, notTranscluded, byQuality}, truncated}` (max 2,000 pages) |
| POST | /api/wsindex/create | yes | `{wiki, file, text, summary?}` | `{revid, title}`; title is `<index ns>:<file name>`, created with createonly (`articleexists` if it exists); logged with tool `wsindex` |

How it works:
- Config: `meta=proofreadinfo&piprop=namespaces|qualitylevels`; fields from `MediaWiki:Proofreadpage index data config.json` (or the same title without `.json`), hidden fields left out; otherwise Title, Author, Year, Publisher, Source, Image, Pages, Progress.
- File: `prop=imageinfo&iiprop=size|mime|metadata|url` on the Wikisource API itself, so Commons files come through the shared repository; `pagecount` gives the page count, PDF metadata is flattened to name/value pairs and can fill Title/Author.
- Page numbers: the web builder turns ranges (from, to, numbers / roman / ROMAN / blank / own label, optional restart number) into `<pagelist 1to2=Cover 3=1 3to8=roman 9=1 … />` with a live per-page label preview (`apps/web/src/components/wsindex/pagelist.ts`).
- The index text is `{{:MediaWiki:Proofreadpage_index_template |Field=…}}`, editable by hand before saving.
- Transclusion check: page list from `list=proofreadpagesinindex` (labels included); if that is unavailable or the index is missing, `Page:<file>/1…N` from the file's page count, else `list=allpages` in the Page namespace. Then `prop=proofread|transcludedin&tinamespace=0` in chunks of 50 (with continuation). A gap is a page not created, or a page with text (quality ≠ 0) not transcluded in any main-namespace page.
