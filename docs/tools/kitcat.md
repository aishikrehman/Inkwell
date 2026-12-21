# kitCat additions

New and changed endpoints (same format as `docs/API.md`). Category names may be given with or without the namespace prefix.

| Method | Path | Body / query | Returns |
|---|---|---|---|
| GET | `/api/cat/page` | `wiki`, `title` | as before, plus `missing` (red categories written in the page's own text), `keptRed` (red categories from templates or the software, never removed), `redirects` (`{name: {to, kind: 'soft' \| 'hard'}}`), `defaultsort` (`{word, key}`; `word` is the wiki's magic word without colon) |
| GET | `/api/cat/suggest` | `wiki`, `q` | `{prefix, items: [{name, exists, redirect}]}`; the typed name is included and marked when it does not exist |
| GET | `/api/cat/tree` | `wiki`, `category`, `dir=sub\|parent` | `{category, items: [{name, exists, redirect}]}` |
| POST | `/api/cat/status` | `{wiki, names[]}` (≤100) | `{items: [{name, exists, redirect}]}` |
| POST | `/api/cat/apply` | `{wiki, title, ops[], tidy?, follow?}`; `ops` may be empty when `tidy` is given. `tidy`: `{sort, keepInPlace, removeRed, defaultsort (string = set, null = remove), below[]}` | as before, plus `red`, `keptRed`, `sorted`, `defaultsort: {from, to} \| null` |
| POST | `/api/cat/summary` | `{wiki, kind, detail, note, …}` (same fields as the kitCat save) | `{summary}`, the automatic summary used to prefill the editable field |
| POST | `/api/cat/save` (login) | `{wiki, title, text, baseRevid, summary?, minor, kind, detail, note, changes}` | `{revid, nochange, title}`; empty summary → automatic kitCat summary; logged in My edits as `kitcat` |
| GET | `/api/cat/browse` | `wiki`, `category`, `limit` (≤5000) | `{category, exists, counts: {pages, subcats, files}, members: [{pageid, title, ns, type, sortkey, description, lastEdit, lastUser, talk, talkExists}], truncated}` |
| GET | `/api/cat/changes` | `wiki`, `category`, `days` (≤90, default 30) | `{category, changes: [{page, added (true/false/null), bundled, user, timestamp, revid, comment}], truncated}` |
| POST | `/api/cat/watch` (login) | `{wiki, titles[] (≤50), unwatch}` | `{done}` |

## How it works

- **Browse category**: `list=categorymembers` with `sortkeyprefix` and `type`, then `prop=info|description|revisions` in groups of 50 (four at a time) for short description, last edit and talk/subject page existence. Selection by click and shift-click, filters, sorting and copying happen in the browser. Move / copy / remove builds a reviewed plan (read + diff per page, nothing saved) and then saves with Pause/Stop and the delay setting.
- **Recent changes**: `list=recentchanges&rctype=categorize&rctitle=<category>`; whether a page was added or removed is read by matching the comment against the wiki's own `recentchanges-page-added-to-category` / `-removed-from-category` messages (and their `-bundled` forms) fetched with `meta=allmessages` in the content language.
- **Watch all**: `action=watch` with a watch token, 50 titles per call, on the user's own account after a confirm with the count.
- **Sort categories**: only categories in the page's own text count (not inside templates, comments, nowiki, `<includeonly>`/`<onlyinclude>`/`<noinclude>`). Order: the category with the page's own name first, then `Intl.Collator` in the wiki's language. "Gather" mode puts one category per line right after the DEFAULTSORT line (or where the last category was), keeps the block above templates named `…-stub` and above the per-wiki "templates that stay below categories" list (kept in the browser), drops exact duplicates (keeps the one with a sort key) and collapses the blank lines left behind. "Keep in place" only swaps categories between their existing spots.
- **DEFAULTSORT**: the wiki's aliases come from `siteinfo&siprop=magicwords` (cached a day); aliases with or without a trailing colon both match `{{ALIAS:key}}`. New keys go on their own line above the first category.
- **Red categories**: only red categories written in the page's own text are removed; red ones from templates or the software are listed as left alone.
- **Category redirects**: hard redirects, and soft redirects found through the local equivalents (Wikidata sitelinks + redirects, cached per wiki) of enwiki `Template:Category redirect`; the UI offers "Use the target".
- **Category input**: ↑/↓ choose, Enter picks, Esc closes, PageDown lists subcategories and PageUp parent categories of the highlighted (or typed) category; red and redirect suggestions are marked.
- **Commands box** (Edit page): `+Cat`, `-Cat`, `Old → New` / `Old -> New`, `Cat|key` (changes the key if the category is on the page, otherwise adds it with that key).
