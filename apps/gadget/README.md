# Wikimedia ToolKIT gadget

Runs Link Fixer, kitCat quick categories and Importer directly on any Wikimedia wiki. It uses the wiki's own Codex and Vue, and saves with your own wiki session (`mw.Api`, and `mw.ForeignApi` for Wikidata sitelinks), so no OAuth login is needed. Lookups go to the public ToolKIT API (`/api/v1/…`, see `docs/API.md`).

The API serves the files at `/gadget/ToolKIT.js` and `/gadget/ToolKIT.css` (5-minute cache).

## Features

- **Tools menu**: "ToolKIT: Fix links", "ToolKIT: Categories", "ToolKIT: Import here" (missing pages only) and a link to the full site.
- **Fix links**: pick a source wiki (your page's language links are offered first). You get a list of changes with checkboxes, MediaWiki's own diff and an edit summary in the wiki's language. Saves with `baserevid`.
- **In the editor** (`action=edit`/`submit`, the 2010 toolbar, CodeMirror, or the 2017 wikitext editor's source mode): a "Fix links" button rewrites the edit box in place.
- **Categories** (HotCat-like): an "(edit)" link beside the categories bar. Add, remove or rename categories, with suggestions from the wiki's category pages, then save them all in one edit. Categories added by templates are shown locked.
- **Import here**: on a missing page, the gadget searches Wikidata for items whose label matches the title and that have a page on the source wiki. You can also type a source title. The prepared text opens in the edit form. After you save, it asks whether to add the Wikidata sitelink.

## Use as a personal userscript

On one wiki, add this to `Special:MyPage/common.js`. For every wiki, add it to `meta:Special:MyPage/global.js`:

```js
mw.loader.load('https://toolkit.toolforge.org/gadget/ToolKIT.js');
```

To use another ToolKIT server, set the config before the loader line:

```js
window.ToolKITConfig = { api: 'https://toolkit.toolforge.org' };
mw.loader.load('https://toolkit.toolforge.org/gadget/ToolKIT.js');
```

The script loads its own CSS from the same server. To stop that, set `css: false`.

## Install as a gadget (interface administrators)

1. Copy `ToolKIT.js` to `MediaWiki:Gadget-ToolKIT.js` and `ToolKIT.css` to `MediaWiki:Gadget-ToolKIT.css`.
2. Add this line to `MediaWiki:Gadgets-definition`:

```
* ToolKIT[ResourceLoader|requiresES6|dependencies=mediawiki.api,mediawiki.ForeignApi,mediawiki.util,mediawiki.Title,mediawiki.storage,mediawiki.diff.styles,jquery.textSelection,vue,@wikimedia/codex]|ToolKIT.js|ToolKIT.css
```

3. Create `MediaWiki:Gadget-ToolKIT` with a short description, for example `Wikimedia ToolKIT: fix links, quick categories and import pages`.

If the gadget should load from the server instead of a local copy, make `MediaWiki:Gadget-ToolKIT.js` only the `mw.loader.load(…)` line above. Keep `MediaWiki:Gadget-ToolKIT.css`: inside a gadget named `ToolKIT`, the script does not load its CSS from the server.

## Languages

Messages are in English and Bengali, picked from `wgUserLanguage`, with English as the fallback. Edit summaries use the wiki's content language (`wgContentLanguage`), also with English as the fallback.
