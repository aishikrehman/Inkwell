# WikiImporter notes

One site (name from `WI_SITE_NAME`, now Inkwell), two tools for any Wikimedia wiki: **Link Fixer** (rewrites links, categories and templates on a target wiki to local pages found through a source wiki + Wikidata) and **Importer** (copies pages from a source wiki, optional MinT/Google translation of templates, sets the Wikidata sitelink). Replaces the bnwiki user script `ব্যবহারকারী:Aishik Rehman/scripts/WikiImporter.js`. Same stack and conventions as Zury (`D:\@Claude\Zury`): Vue 3 + Vite web, Fastify API, BullMQ worker, Prisma on MariaDB, Wikimedia OAuth (1.0a or 2).

## Commands

- Start local DB: `"/c/Program Files/MariaDB 13.1/bin/mariadbd.exe" --defaults-file="D:/@Claude/WikiImporter/.mariadb/my.ini" --console` (port 3308, root without password, 127.0.0.1 only, data in `.mariadb/data`)
- Build packages after changes: `npx tsc -p packages/shared && npx tsc -p packages/core` (db: `npm run build -w @wi/db`)
- New migration: `cd packages/db && (set -a; . ../../.env; set +a; npx prisma migrate dev --name <name>)`
- Dev: API `cd apps/api && npx tsx watch src/index.ts` (5100), web `cd apps/web && npx vite` (5000, proxies to 5100). Open http://127.0.0.1:5000 (the OAuth consumer calls back there).
- Core tests against live wikis: see `packages/core` (`npx tsx` scripts).

## Map

- `docs/API.md` HTTP contract between api and web.
- `packages/core/src`: `sites.ts` (sitematrix, siteinfo, namespaces, interwiki prefixes), `resolve.ts` (existence, source→Wikidata→target), `wrappers.ts` (interlanguage-link templates found from Wikidata item of enwiki Template:Interlanguage link + redirects), `analyze.ts` (the rewriter), `translate.ts` (MinT/Google, wikicode protected), `importer.ts`, `pages.ts`, `auth.ts` (OAuth 1.0a/2, signed API calls, edit, sitelink, token sealing).
- `packages/shared`: types, i18n (`i18n/bn.json`), edit summaries in the target wiki's language (`summaries.ts`).
- `apps/api`, `apps/worker` (background Link Fixer runs, needs `WI_REDIS_URL`), `apps/web`.

## Behaviour notes

- A link/template is a candidate when it is missing on the target wiki or is a redirect there, or is an explicit source interwiki link (`[[:en:X]]`). Local equivalents only come from Wikidata sitelinks.
- Wiki-specific red-link wrappers (e.g. bnwiki `অনিবন্ধিত`) are not redirects of the interlanguage-link template; users add them under "Extra red-link templates" (kept per wiki in the browser).
- Reads never send `maxlag` (Wikidata's lag includes WDQS and was 700+ s).

## Conventions

As Zury: MariaDB only, no demo data, no hard-coded wiki/language, plain white cards, Google Sans, one element for phone and PC, English `t()` keys with `bn.json` in bnwiki's own terms, no needless comments, commit/push/deploy only when asked, share plans for new features first.

UI (whole site, gadget and editor): easy to understand, each part easy to tell apart, easy on the eyes (soft tints, spacing, readable size and AA contrast, light and dark), responsive from phone to wide screens, little text. Details in `docs/NEW-TOOLS-BRIEF.md` (UI rules).

## Work log

### 2026-12-21
- Built from scratch: core library (live-tested enwiki→bnwiki: Paris, Germany, `[[:en:…]]`, `{{Citation needed}}`, `{{Infobox country}}`, wrapper `{{অনিবন্ধিত|Tokyo|টোকিও}}` all mapped; template parameters `{{{name|}}}` left alone), Prisma schema + `init` migration, local MariaDB on 3308, `.env` with Zury's local OAuth 1.0a consumer (callback http://127.0.0.1:5000/).
- API (`apps/api`: auth, fix, importer, runs routes; CSRF only for logged-in or login-only POSTs), worker (`apps/worker`), web (`apps/web`, Vector 2022 / Codex look, later replaced by Zury's UI on the whole site at the user's request) written; all typecheck, `vite build` passes. Preview HTML links point to the target wiki.
- Claude's sandbox has no outbound network: an API started from Claude's shell cannot reach Wikimedia (`fetch failed`). Run the API from the user's own terminal (`cd apps/api; $env:PORT='5100'; npx tsx watch src/index.ts`); Vite on 5000 can stay in Claude's shell since it only proxies to 127.0.0.1:5100.
- Not yet tested end to end: login round trip, analyze/save, import/save + sitelink, background runs (no Redis locally).
- Tested in the user's Chrome: OAuth 1.0a login round trip works (Zury local consumer), analyze on bnwiki "রবীন্দ্রনাথ ঠাকুর" gives 21 changes, diff works, import/prepare works. Fixed HTTP 414 on long title lists: `call`/`authedCall` switch to POST when the query passes 1800 chars.
- Run both dev servers from the user's Terminal panel (Claude's sandbox can't reach Wikimedia, nor a server started outside it).
- Added a landing page (`/`, Play Store style) and started CatSyncer as a third tool (port of `meta:User:Aishik Rehman/Tools/catSyncer.js`, route `/catsync`).
- Site renamed "Inkwell". Tools live at /tool/linkfixer, /tool/importer, /tool/kitcat; /tools lists them; wiki-style pages at /wiki/Special:MyEdits, /wiki/Special:Preferences, /wiki/Help:Contents.
- UI: the user asked for Zury's UI on the whole site (replacing the Vector 2022 attempt). Styles come from Zury's zury.css.
- Added: automatic page lists (core `lists.ts`, 19 pywikibot-like sources, `/api/lists`, `PageListPicker`), kitCat (`categories.ts`, `catsync.ts`, `/api/cat/*`), My edits log (`Edit` table, `/api/myedits`), public `/api/v1/*` + on-wiki gadget (`apps/gadget`), core tests (`npm test`, 56 pass, offline with a fake fetch), Toolforge docs (README, docs/DEPLOY.md).
- Sidebar interlanguage links (`[[en:X]]` without a leading colon) are never rewritten.
- Nine more tools (labels, tagger, reffill, wdmerge, sitelinks, filebatch, wsindex, batchedit, disambig) built by agents from `docs/NEW-TOOLS-BRIEF.md`, wired in with `scripts/integrate-tool.cjs <id> <Page> "<Title>" [nochooser]`, `scripts/add-registry.cjs <json>` and `scripts/merge-bn.cjs` (merges `packages/shared/i18n/parts/*.bn.json`). Router meta `chooser: false` hides the shared wiki chooser.
- Speed: core `cache.ts` (TTL cache, `pmap`, cleared on edits via `pageChanged`), parallel lookups in `resolve.ts`, Link Fixer analyses two pages ahead, API responses compressed, wiki list cached in the browser.
- Wikimedia colours (`--wm-red/green/blue`, `data-wm`) per tool category; Width option (Standard/Wide); top bar has a Tools mega menu with every tool by category.
- Code lives in the private repo github.com/aishikrehman/Inkwell (not in `wikimedia` or `AishikBot-Private`, which are only idea sources).
