# WikiImporter HTTP API (contract between apps/api and apps/web)

Dev: web (Vite) on 127.0.0.1:5000 proxies `/api`, `/login`, `/auth`, `/logout` to the API on 127.0.0.1:5100.
The OAuth consumer calls back to `http://127.0.0.1:5000/?oauth_verifier=…&oauth_token=…` (OAuth 1.0a) or `/?code=…&state=…` (OAuth 2);
both Vite (dev) and the API (prod, GET `/`) rewrite/redirect that to `/auth/callback?…`.
All JSON. Errors: non-2xx with `{ "error": "<message>", "code": "<code>" }`. 401 = log in first.
Every POST needs header `X-CSRF-Token: <boot.csrf>` (except none). Wiki ids are dbnames (`enwiki`, `bnwiki`, `commonswiki`…).
Types come from `@wi/shared` (`packages/shared/src/types.ts`).

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| GET | /api/boot | – | – | `Boot` |
| GET | /login/start?to=/fixer | – | – | 302 to Meta |
| GET | /auth/callback | – | OAuth query | 302 to `to` |
| POST | /logout | yes | – | `{ok:true}` |
| POST | /api/lang | – | `{lang}` (`en`/`bn`) | `{ok:true}` |
| GET | /api/wikis | – | – | `{wikis: WikiRef[]}` sorted by dbname |
| GET | /api/wrappers?wiki=bnwiki | – | – | `{names: string[]}` interlanguage-link templates found automatically |
| POST | /api/fix/analyze | – | `{wiki, source, title, options: FixOptions, extraWrappers: string[]}` | `{title, revid, oldText, text, changes: Change[], missing: MissingPage[]}`; 404 `{code:'missingtitle'}` |
| POST | /api/diff | – | `{wiki, title, text}` | `{html}` (MediaWiki diff table rows, `action=compare`) |
| POST | /api/preview | – | `{wiki, title, text}` | `{html}` |
| POST | /api/save | yes | `{wiki, title, text, baseRevid?, changes: number, summary?}` | `{revid, nochange, title}`; summary defaults to `summary(targetLang,'fix',{n})` |
| POST | /api/import/prepare | – | `{source, wiki, title, engine: MtEngine, translateTitle: boolean}` | `ImportDraft` (core `importer.ts`) |
| POST | /api/import/save | yes | `{source, wiki, title /* full local title */, text, qid, sourceTitle, sourceRevid, overwrite: boolean}` | `{revid, title, sitelink: 'set'|'failed'|'none', sitelinkError?}`; without overwrite uses createonly (409 `{code:'articleexists'}`) |
| POST | /api/runs | yes | `{wiki, source, titles: string[], options: FixOptions, extraWrappers: string[]}` | `{id}`; 503 `{code:'nobackground'}` when Redis is off |
| GET | /api/runs | yes | – | `{runs: RunView[]}` (latest 20, items included) |
| GET | /api/runs/:id | yes | – | `RunView` (own runs only) |
| POST | /api/runs/:id/stop | yes | – | `{ok:true}` |

### kitCat (Category Management) — `/tool/kitcat`

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| POST | /api/cat/analyze | – | `{wiki, source, title, options: {hidden?, remove?, follow?, skip? (regex), add?: string[], drop?: string[], engine?: MtEngine}}` | `CategoryAnalysis` (core `catsync.ts`): `{title, revid, redirect, qid, sourceTitle, oldText, text, add, remove, existing, extra, missing: {sourceCategory, qid, suggested}[]}`; `sourceTitle:null` when no Wikidata counterpart |
| POST | /api/cat/populate | – | `{wiki, source, title /* local category */, namespaces: number[]}` | `{title, qid, sourceTitle, add: string[], present: string[], truncated}` |
| GET | /api/cat/page?wiki=&title= | – | – | `{title, revid, text, inText: {name, sortkey}[], other: {name, hidden}[]}` |
| GET | /api/cat/suggest?wiki=&q= | – | – | `{prefix, items: {name, exists}[]}` |
| POST | /api/cat/apply | – | `{wiki, title, ops: CatOp[], follow?}`; `CatOp` = `{op:'add',name,sortkey?}` \| `{op:'remove',name}` \| `{op:'rename',from,to}` \| `{op:'sortkey',name,sortkey}` | `{title, revid, oldText, text, applied, skipped}` (no edit) |
| POST | /api/cat/create-category | yes | `{wiki, source, title, sourceCategory, qid?, parents? = true}` | `{revid, title, qid, wikidata: 'linked'|'created'|'failed', wikidataError?}`; createonly; text = local equivalents of the source category's parents |
| POST | /api/cat/link | yes | `{wiki, source, title, target /* Qid or source title */}` | `{qid, title}` (sets sitelink, adds label if missing) |
| GET | /api/lists/kinds | – | – | `{kinds: ListKind[], special: string[]}` |
| POST | /api/lists | – (watchlist: yes) | `{wiki, kind, params, limit? = 500 (≤ 5000), mapTo?}`; `params` = `{title?, titles?, query?, user?, depth? (0–3), days?, from?, to?, onlyNew?, psid?, wanted?: 'templates'\|'categories'\|'pages', special?, namespaces?: number[], filter?: {include?, exclude? (regex), redirects?: 'any'\|'only'\|'none'}}` | `{titles: string[], truncated}`; `mapTo` renames namespaces into that wiki's names |
| GET | /api/namespaces?wiki= | – | – | `{namespaces: {id, name}[]}` (id ≥ 0) |
| GET | /api/myedits?limit=&before=&tool=&wiki= | yes | – | `{edits: {id, tool, wiki, title, revid, summary, changes, at}[], next}`; every save from `/api/save`, `/api/import/save` and background runs is logged |

`POST /api/save` also takes optional `kind: 'catsync'|'catpopulate'|'catedit'|'catbulk'` with `source`, `sourceTitle`, `added`, `removed`, `category`, `detail`, `note` to build the summary (`summary(targetLang, kind, …)`); an explicit `summary` still wins.

## Public API (v1)

These are for the on-wiki gadget and other tools (`apps/gadget`). They are read-only, need no login and no CSRF token (route `config: { public: true }`), and are rate-limited per IP. CORS: `Access-Control-Allow-Origin` is set to the request's `Origin` only when it is `https://` on `*.wikipedia.org`, `*.wikimedia.org`, `*.wiktionary.org`, `*.wikibooks.org`, `*.wikiquote.org`, `*.wikisource.org`, `*.wikinews.org`, `*.wikiversity.org`, `*.wikivoyage.org`, `www.wikidata.org`, `*.mediawiki.org` or `*.wikifunctions.org`. `OPTIONS /api/v1/*` answers the preflight (204, or 403 `{code:'origin'}`). Errors have the same shape as the rest of the API (429 when over the limit).

| Method | Path | Limit/min | Body / query | Answer |
|---|---|---|---|---|
| GET | /api/v1/wikis | 30 | – | `{wikis: WikiRef[]}` (cached 1 h) |
| GET | /api/v1/wrappers?wiki=bnwiki | 60 | – | `{names: string[]}` |
| POST | /api/v1/analyze | 60 | `{wiki, source, text?, title?, options?: FixOptions, extraWrappers?: string[], skip?: {kind, from}[]}`; `text` (raw wikitext, ≤ 2 MB) wins over `title` | `{text, changes: Change[], missing: MissingPage[]}`, plus `{title, revid}` when read by `title`; 404 `{code:'missingtitle'}` |
| POST | /api/v1/lists | 30 | as `/api/lists` (`limit` ≤ 5000), without `watchlist` | as `/api/lists` |
| POST | /api/v1/import/prepare | 20 | as `/api/import/prepare` | `ImportDraft` |
| GET | /gadget/ToolKIT.js, /gadget/ToolKIT.css | 120 | – | the gadget files from `apps/gadget`, `Cache-Control: public, max-age=300`, `Access-Control-Allow-Origin: *` |
