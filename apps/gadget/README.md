# Inkwell gadget

The Inkwell tools on any Wikimedia wiki, running in the reader's browser. The gadget bundles the same core code as the site (`packages/core`) and talks only to Wikimedia:

- the wiki you are on, through `mw.Api` (reads and saves, with your own session; no OAuth);
- other wikis and Wikidata through anonymous `fetch(…&origin=*)` for reads, and `mw.ForeignApi` for Wikidata writes;
- the OCR tool sends the scan's address to `ocr.wmcloud.org` (Wikimedia Cloud); Translate sends the text to MinT or Google, as you choose.

Nothing goes to the Inkwell server unless you load the script from it (see below).

## Build

```
npm run build -w @wi/gadget
```

Writes `dist/`. Every name comes from `WI_SITE_NAME` (root `.env`, default `Inkwell`; see `packages/shared/src/site.ts`): the file names, the global object (`window.Inkwell`), the config variable (`InkwellConfig`), the portlet (`p-inkwell`), the CSS class prefix and the storage keys (`inkwell-…`, from `SITE_ID`). The sources write classes as `tk-…`; the build renames them to the `SITE_ID` prefix.

| File | What |
| --- | --- |
| `Inkwell-all.readable.js` | Every tool in one readable file. Copy this into `MediaWiki:Gadget-Inkwell.js`. |
| `Inkwell-all.js` | The same, minified. |
| `Inkwell.js` / `Inkwell.readable.js` | Loader + core only; fetches `tools/<id>.js` for the tools that apply to the page. |
| `tools/<id>.js` | One module per tool. |
| `Inkwell.css` | The styles (also built into the scripts; nothing else to install). |

The API serves these at `/gadget/<file>` and `/gadget/tools/<id>.js`.

## Install

The site page `/wiki/Special:Gadget` builds the code for you: tick the tools, pick a way, copy.

**As a wiki gadget (recommended).** An interface administrator:

1. copies `Inkwell-all.readable.js` into `MediaWiki:Gadget-Inkwell.js` (a fixed copy that can be reviewed);
2. adds to `MediaWiki:Gadgets-definition`:
   ```
   * Inkwell[ResourceLoader|dependencies=mediawiki.api,mediawiki.ForeignApi,mediawiki.util,mediawiki.storage,mediawiki.user,jquery.textSelection,mediawiki.diff.styles]|Inkwell.js
   ```
3. writes a description in `MediaWiki:Gadget-Inkwell`.

**In your own scripts.** Paste the readable build into `Special:MyPage/common.js` (one wiki) or `meta:Special:MyPage/global.js` (every wiki). To keep only some tools, put this line first:

```js
window.InkwellConfig = { tools: ['linkfixer', 'kitcat'] };
```

**From the Inkwell server.** One line, always up to date, but your browser asks Toolforge for the script (so the server sees your IP address):

```js
mw.loader.load('https://inkwell.toolforge.org/gadget/Inkwell.js?tools=linkfixer,kitcat');
```

`InkwellConfig` also takes `site` (the Inkwell site used for "Open on Inkwell" links) and `css: false` (do not add the styles).

## Per-wiki settings

If `MediaWiki:Inkwell.json` exists, the gadget reads it:

```json
{
  "disabledTools": ["wdmerge"],
  "stubTemplates": ["Stub"],
  "redlinkTemplates": ["Ill"],
  "welcomeTemplates": ["Welcome"],
  "belowCategories": ["Authority control"]
}
```

`disabledTools` turns tools off for everyone (users cannot turn them back on). `stubTemplates` are offered as extra maintenance tags, `redlinkTemplates` are passed to Link Fixer, `welcomeTemplates` fill the Welcome menu, `belowCategories` keep these templates below the categories when kitCat sorts them.

## What appears where

Tools load only where they apply (`where` in `packages/shared/src/surfaces.ts`):

| Page | Tools |
| --- | --- |
| Article (and Draft) | Fix links, Categories, Maintenance tags, Fill references, Disambiguation links, Find and replace, Fix redirects (bypass), Move, Move to draft |
| Edit form | the **Inkwell** menu in the toolbar (2010 WikiEditor, CodeMirror 5/6, plain textarea) with every text tool, including Translate and Replace file; in the 2017 wikitext editor a Inkwell button |
| Missing page | Import this page (fills the edit form, then offers the Wikidata sitelink after you save) |
| Category | Categories |
| File | Replace file (usage list; the batch runs on the site), Edit file page |
| User talk | Welcome (template, preview, diff, save) |
| Redirect | Fix redirects (double redirect → final target) |
| Wikidata item | Labels, Check sitelinks, Merge items, Statements (one item) |
| Wikisource `Page:` | OCR |
| Wikisource `Index:` | Index status |
| Any page | Open in WikiEdit |

Every save shows the changes (a diff for wikitext, a change list for Wikidata, the move for moves) and needs one click. In the edit form the result goes into the edit box instead and you save as usual. Edit summaries are in the wiki's language and end with ` · Inkwell`. Batch work (many pages) is never done by the gadget; those tools link to the site.

Other parts: a "Inkwell" portlet menu (Vector, Monobook, Timeless), a floating Inkwell button on Minerva (mobile) and in the 2017 editor, and **Ctrl+K** (⌘K) to search the tools on the page. Messages are in English and Bangla (by `wgUserLanguage`).

## Code

`src/core` is the runtime (loader, dialogs, diff, save, editor menu, palette, i18n), `src/lib.ts` the parts of `@wi/core` the tools use, `src/tools/<id>.ts` one file per tool calling `register(id, { run, editor, init, afterSave })`. `src/shims` replace Node-only modules and route `fetch` (adds `origin=*` for other wikis, drops `User-Agent` headers that browsers may not send).
