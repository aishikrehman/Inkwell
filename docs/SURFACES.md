# Every tool, three ways

Each tool can be used:

1. **On its own page** `/tool/<id>`, with batch support where it makes sense (exists).
2. **Inside WikiEdit** `/tool/wikiedit`, working on the editor text (or on the loaded page / item).
3. **On any wiki**, as part of the Inkwell gadget, loaded per tool:

```js
window.InkwellConfig = { tools: ['kitcat', 'linkfixer'] };
mw.loader.load('https://inkwell.toolforge.org/gadget/Inkwell.js');
```

or, without the config object, `mw.loader.load('https://inkwell.toolforge.org/gadget/Inkwell.js?tools=kitcat,linkfixer')`. No `tools` means every tool that applies to the current page.

On a wiki the gadget saves with the user's own wiki session (`mw.Api` / `mw.ForeignApi`); no OAuth. Lookups go to the public API below.

## Manifest

`packages/shared/src/surfaces.ts` exports `SURFACES: Record<ToolId, Surface>`; the site, WikiEdit and the gadget build server (`/gadget/manifest.json`) all read it.

```ts
type Where = 'any' | 'edit' | 'missing' | 'article' | 'category' | 'file' | 'usertalk' | 'item' | 'wspage' | 'wsindex' | 'redirect';
interface Surface {
  editor?: { transform?: true; panel?: string };   // transform: a /api/v1/transform/<id> call on the editor text
  wiki?: { where: Where[]; label: string };         // where the gadget offers it
}
```

## Public API (`/api/v1/*`, CORS for Wikimedia origins, rate limited, no login)

### Transform: one call per text tool

`POST /api/v1/transform/<id>`

```json
{ "wiki": "bnwiki", "source": "enwiki", "title": "ঢাকা", "text": "…wikitext…", "options": { } }
```

answers

```json
{ "text": "…new wikitext…", "changes": [{ "kind": "link", "from": "Paris", "to": "প্যারিস", "label": "…" }], "summary": "… · Inkwell", "notes": [] }
```

`text` unchanged and `changes: []` when there is nothing to do. `summary` is in the wiki's content language. Tool ids with a transform: `linkfixer`, `kitcat` (options: `ops` CatOp[], `tidy`), `reffill`, `tagger` (options: `add`, `remove`, `date`), `disambig` (options: `choices`), `batchedit` (options: `rules` or `pack`), `translate` (options: `engine`, `from`, `to`), `fileusage` (options: `from`, `to`), `redirects` (bypass redirects in the text).

### Read-only aliases

`GET|POST /api/v1/<tool>/<op>` forwards to the tool's own non-saving endpoint (`/api/<tool>/<op>`), for an explicit allowlist only (lookups, checks, previews, OCR). Saving endpoints and anything needing login are never exposed here.

## Gadget

- `/gadget/Inkwell.js`: loader + core (the manifest is built in). Reads the tool list, then fetches `/gadget/tools/<id>.js` for each tool that applies to the current page (by `where`). `Inkwell-all.js` has every tool in one file (for MediaWiki:Gadget-Inkwell.js). The names follow `WI_SITE_NAME`.
- Each module calls `Inkwell.register(id, { label, where, run(ctx), editor?(ctx), init?, afterSave? })`. `ctx` gives `api` (mw.Api), `foreign(wiki)`, `lib` (browser-safe core), `ui`, `dialog`, `diff`, `save`, `load`, `review`, `msg`, `store`, `log`.
- The core adds a portlet link per tool ("Inkwell: <label>") and, in the edit form (2010, CodeMirror, 2017 source), one "Inkwell" dropdown with every transform tool; the result is shown as a diff and applied to the edit box on confirm.
- Messages in English and Bangla, by `wgUserLanguage`.
