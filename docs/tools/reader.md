# Reader and offline drafts

## Reader (`/read/<host>/<title>`)

Shows a page of any Wikimedia wiki inside the site: only the content (`action=parse`, Vector 2022 markup), rendered in a shadow root with the wiki's own `load.php` styles (`skins.vector.styles`, `site.styles` and the page's module styles), so wiki CSS and site CSS never mix. Links to any Wikimedia wiki stay in the reader, edit links open `/tool/wikiedit?wiki=&title=`, other links open in a new tab. `?action=history`, `?diff=`/`?oldid=` and `?search=` give history, diff, old revision and search views. The Tools menu lists every tool whose `SURFACES[id].wiki.where` fits the page (article, category, file, item, user talk, Wikisource page/index).

| Method | Path | Query | Answer |
|---|---|---|---|
| GET | `/api/reader/page` | `host`, `title` (empty = main page), `oldid?` | `ReaderPage` (html, styles URL, displaytitle, revid, langlinks, categories, item, redirectedFrom) |
| GET | `/api/reader/history` | `host`, `title`, `cont?` | `{ title, revs[{revid,parentid,user,timestamp,comment,size,delta,minor}], cont }` |
| GET | `/api/reader/diff` | `host`, `to`, `from?` (default: parent of `to`) | `{ title, from, to, html (diff rows), styles }` |
| GET | `/api/reader/search` | `host`, `q` | `{ hits[{title,snippet,href}] }` |
| GET | `/api/reader/suggest` | `host`, `q` | `{ titles[] }` |
| GET | `/api/reader/wiki` | `host` | `{ host, dbname, name, lang }` |
| GET | `/api/reader/manifest` | | web app manifest (name from `SITE_NAME`) |

## Offline

- `apps/web/public/sw.js`: app shell network-first with the cached shell as fallback; `/assets`, `/fonts`, `/icons` cache-first; `/api/reader/{page,diff,history,wiki}` network-first (8 s) with the last 150 answers kept; wiki `load.php?only=styles` stale-while-revalidate (25 kept). A new worker waits until the user clicks Reload in the banner.
- `apps/web/src/lib/offline.ts`: `initOffline()` registers the worker (production builds only, or `initOffline({ worker: true })`), adds the manifest link and starts draft sync. Exports `online`, `updateReady`, `applyUpdate()`.
- `apps/web/src/components/OfflineBanner.vue`: offline / not synced / new version bars.

## Cloud drafts

`apps/web/src/lib/clouddrafts.ts` keeps drafts in IndexedDB (`wi-offline` / `drafts`) and mirrors WikiEdit's own localStorage drafts (`wi-wikiedit-draft:<wiki>:<title>`) both ways, so WikiEdit works unchanged: a draft written there is pushed to the server; a newer draft from another device is written back to that key, where WikiEdit already offers it. When WikiEdit removes its key (saved or discarded) the draft becomes a tombstone. Sync runs every 30 s while visible, on `online`, on login and when the tab is hidden. `useCloudDrafts()` gives `drafts`, `pending`, `state`, `lastSync`, `save`, `remove`, `get`, `sync`, `mirror`.

| Method | Path | Body / query | Answer |
|---|---|---|---|
| GET | `/api/clouddrafts` (login) | | `{ drafts[{wiki,title,revid,at,size}] }` |
| POST | `/api/clouddrafts/sync` (login) | `{ since?, drafts[{wiki,title,text,revid,at,deleted}] }` (≤ 100) | `{ now, drafts[] }`: rows changed since `since` plus server rows that won |

Last write wins by the draft's own time (`at`, clamped to now + 5 min). Tombstones are kept 30 days. At most 1000 live drafts per user, 2 MB each. Table `CloudDraft` (unique `userId, wiki, title`).
