# Bulk page creator — `/tool/pagecreator`

Creates many pages at once, like pywikibot's pagefromfile. Core: `packages/core/src/pagecreator.ts`; route: `apps/api/src/routes/pagecreator.ts`; page: `apps/web/src/pages/tools/PageCreator.vue`.

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| POST | /api/pagecreator/parse | – | blocks: `{format:'blocks', text (≤ 6 MB), start? = '{{-start-}}', end? = '{{-stop-}}', titleMode?: 'bold'\|'heading'\|'line', stripTitle?, keepMarkers?}`; table: `{format:'table', text, delimiter? (auto), titleColumn, titleTemplate?, template}` | `{pages: DraftPage[]}`; table also `{headers, delimiter, unknown: string[] /* placeholders with no column */}` |
| POST | /api/pagecreator/status | – | `{wiki, titles (≤ 500)}` | `{pages: {title, normalized, exists, redirect, invalid, length, revid}[]}` |
| POST | /api/pagecreator/plan | – | `{wiki, title, text, mode, separator? = '\n\n'}` | `{exists, revid, title, skip, text /* final page text or null */, diff /* compare HTML, '' for new pages */}` |
| POST | /api/pagecreator/save | yes | `{wiki, title, text, mode: 'create'\|'append'\|'prepend'\|'overwrite', summary?, minor?, baseRevid?, separator?, confirmOverwrite (required true for overwrite)}` | `{title, revid, nochange, skipped, created, summary}`; `skipped` when the page appeared meanwhile in create mode; 400 `{code:'confirm'}` |

`DraftPage` = `{index, title, text, problem?: 'notitle'|'empty'|'duplicate'|'badtitle'|'long'}` (≤ 5000 pages).

## How it works

- Blocks: text between each start and end marker is one page (a missing end marker runs to the end of the input). The title is the first `'''bold'''` text (link markup removed), the first `=heading=` line, or the first line of the block (always removed from the text). Bold/heading titles can be removed from the text; markers can be kept.
- Table: CSV/TSV/semicolon/pipe with quotes (`""` escapes) and a header row; delimiter found from the first line. `{column}` placeholders (case-insensitive) are filled per row; `{{…}}` and `{{{…}}}` are left alone. The title comes from a column or a title pattern.
- Pages are checked against the wiki in chunks of 500 (`prop=info`). Create mode sends `createonly`; append/prepend use `appendtext`/`prependtext` with `nocreate` and fall back to creating when the page is missing; overwrite sends the whole text with `baserevid`.
- The web page shows a table with existence status, a rendered preview (`/api/preview`), editable wikitext and a diff for existing pages; existing pages can be reviewed one by one (diff + Save/Skip) during the run. Overwrite needs a confirmation dialog. Pause/Stop and a delay between edits (default 5 s). Settings in `wi-pagecreator:settings`.
- Edit summaries default to "Bulk page creator: …" in English or Bangla, always ending with " (Wikimedia ToolKIT)".
