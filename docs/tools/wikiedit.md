# WikiEdit — `/tool/wikiedit`

A page editor for any wiki, with the other tools built in and working on the text in the editor. Core: `packages/core/src/wikiedit.ts`; route: `apps/api/src/routes/wikiedit.ts`; page: `apps/web/src/pages/tools/WikiEdit.vue` (+ `components/wikiedit/`).

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| POST | /api/wikiedit/load | – | `{wiki, title}` | `EditPage` = `{title, exists, text, revid, timestamp \| null, starttimestamp, qid, redirect, contentmodel, rtl, lang, protection: {type, level}[]}`; a missing page comes back with `exists:false`, `text:''`, `revid:0` |
| GET | /api/wikiedit/suggest?wiki=&q= | – | – | `{titles: string[]}` (opensearch, all namespaces) |
| POST | /api/wikiedit/diff | – | `{wiki, title, text, fromRevid?, fromText?}` | `{html}`; against the given revision, or against `fromText` |
| POST | /api/wikiedit/fixlinks | – | `{wiki, source, text, options?: FixOptions, extraWrappers?, skip?: {kind, from}[]}` | `{text, changes: Change[], missing: MissingPage[]}` |
| POST | /api/wikiedit/categories | – | `{wiki, text, title?, ops?: CatOp[], tidy?: {sort?, keepInPlace?, removeRed?, defaultsort?: string \| null}}` | `{prefix, categories: {name, sortkey, raw, inTemplate, exists, redirect}[], defaultsort, defaultsortWord, edit: null \| {text, applied, skipped, red, sorted, defaultsort}}`; the listing is of the edited text when ops/tidy are given |
| POST | /api/wikiedit/reffill | – | `{wiki, text, accessDate?}` or `{wiki, text, picks: {raw, replacement}[]}` | `{refs: RefProposal[], templates}` or `{text, applied}` |
| POST | /api/wikiedit/tags | – | `{wiki, text, set: TagSet, add?: key[], remove?: key[], date?, group?}` | `TagChange` = `{text, added, removed, skipped, present, grouped}` |
| POST | /api/wikiedit/rules | – | `{wiki?, text, rules: Rule[]}` | `{text, changed, hits}` (runs in the 3 s sandbox like the Batch editor); 400 `badrules` / `slowrules` |
| POST | /api/wikiedit/disambig | – | `{wiki, text}` or `{wiki, text, choices: LinkChoice[]}` | `{links: LinkOccurrence[], dabs}` or `ChoiceResult` |
| POST | /api/wikiedit/translate | – | `{wiki, source, text (≤ 20 000), from?, to?, engine?: 'mint' \| 'google'}` | `{text, from, to}`; translated line by line, blank lines kept |
| POST | /api/wikiedit/item | – | `{wiki, title}` | `{qid, label, description, sitelinks: {site, title, url}[]}` |
| POST | /api/wikiedit/summary | – | `{wiki, use: ToolUse}` | `{summary}` in the wiki's language (English fallback) |
| POST | /api/wikiedit/save | yes | `{wiki, title, text, summary?, use?, minor?, watch?: 'preferences' \| 'watch' \| 'unwatch' \| 'nochange', isNew?, baseRevid?, basetimestamp?, starttimestamp?, changes?}` | `{conflict:false, revid, nochange, title, timestamp, summary}` or, on an edit conflict (or a page created meanwhile), `{conflict:true, code, current: EditPage}` |

`ToolUse` = `{links?, catsAdded?, catsRemoved?, catsChanged?, catsSorted?, defaultsort?, refs?, tagsAdded?: string[], tagsRemoved?: string[], rules?: string[], dabs?, translated?}`. Summaries end with ` · Wikimedia ToolKIT`; an empty summary is built from `use`.

## How it works

- Open: the title box suggests titles (opensearch). Loading reads the text, revision id, its timestamp, `curtimestamp` (start timestamp), the item, protection and the wiki's direction (siteinfo `rtl`). A missing title opens as a new page (saved with `createonly`); existing pages save with `nocreate`, `baserevid`, `basetimestamp` and `starttimestamp`, so MediaWiki reports conflicts instead of overwriting.
- Editor: CodeMirror 6 with a small wikitext highlighter (headings, links, templates and parameters, `{{{args}}}`, tags/refs, comments, nowiki, external links, bold/italic, lists and tables, magic words, entities), line numbers, wrapping, search/replace (Ctrl+F / Ctrl+H), undo/redo, font size, RTL. Settings live in `wi-wikiedit:settings`. Drafts autosave to `wi-wikiedit-draft:<dbname>:<title>` and are offered when the page is opened again.
- Tabs: Edit, Preview (`/api/preview`), Changes (diff against the loaded revision). Keys: Ctrl+S save dialog, Ctrl+Shift+P preview, Ctrl+Shift+D changes.
- Tools panel (right at ≥1200 px, can be hidden; below the editor on phones): every tool sends the current editor text to its endpoint, and the result is shown as a proposed change (diff against the same text) that the user applies to the editor or discards. A proposal made from older text cannot be applied. Tools: Link Fixer (source wiki + Wikidata, per-change opt-out), categories (list with red/redirect status, add with suggestions from `/api/cat/suggest`, change, sort key, follow redirects, sort, remove red, DEFAULTSORT), bare references (Citoid), maintenance tags (tag set from `wi-tagger-set:<dbname>`, made in Tagger), find & replace rules (one quick rule, the Batch editor's current rules, its saved packs, or the built-in packs), disambiguation links (options from `/api/disambig/options`), translate the selection (MinT or Google), and the page's Wikidata item with links to the Sitelink manager and Labels tools.
- Applied tools add up into the automatic summary (e.g. "Fixed 3 links; +2 categories") until the user types their own. Save logs the edit with tool `wikiedit`. On a conflict the page shows the diff from the current version to the user's text and both texts side by side, with "Keep my text" (rebases on the current revision; save again), "Use the current text" and "Copy my text".
