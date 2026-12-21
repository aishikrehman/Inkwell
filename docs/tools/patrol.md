# Live patrol, Deletion requests, Copyvio check

Three maintenance tools: `/tool/patrol`, `/tool/deletion`, `/tool/copyvio`.

## Endpoints

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| GET | `/api/patrol/rc` | – | `wiki, ns (0\|2), who (all\|anon\|new\|registered), types (edit\|new), unpatrolled, hideMinor, tag, minSize, maxSize, exclude, user, limit, continue` | `{ items, canPatrol, continue }`; patrol flags only when logged in with the patrol right |
| POST | `/api/patrol/risk` | – | `{ wiki, revids }` | `{ supported, scores: { revid: 0–1 \| null } }` (Lift Wing revertrisk-language-agnostic, Wikipedias only) |
| GET | `/api/patrol/users` | – | `wiki, names (a\|b)` | `{ users: { name: { level, editcount } } }` |
| GET | `/api/patrol/diff` | – | `wiki, revid, oldid?` | `{ html, text (new page), latest }` |
| GET | `/api/patrol/config` | – | `wiki` | warning templates and revert reasons from the `patrol` key of `MediaWiki:<site>.json` |
| GET | `/api/patrol/talk` | – | `wiki, user` | user talk page, this month's heading and highest warning level in it |
| GET | `/api/patrol/revert-plan` | – | `wiki, title, user` | how many edits a revert removes and whose version comes back |
| GET | `/api/patrol/rights` | yes | `wiki` | `{ rollback, patrol, delete }` |
| POST | `/api/patrol/rollback` | yes | `{ wiki, title, user, latest, note }` | rollback, or a restoring edit when the user lacks the right |
| POST | `/api/patrol/undo` | yes | `{ wiki, title, user, revid, note }` | edit result |
| POST | `/api/patrol/patrolled` | yes | `{ wiki, rcid, revid }` | `{ ok }` |
| POST | `/api/patrol/thank` | yes | `{ wiki, revid }` | `{ ok }` |
| POST | `/api/patrol/warn` | yes | `{ wiki, user, page, revid, template, heading? }` | appends under this month's heading or starts it |
| GET | `/api/deletion/config` | – | `wiki, fresh?` | parsed `deletion` key and warnings |
| GET | `/api/deletion/page` | – | `wiki, title` | `{ title, ns, creator }` |
| POST | `/api/deletion/plan` | – | `{ wiki, title, kind (speedy\|prod\|discussion), criteria, venue, reason, notify, userLog }` | every planned edit with before/after and notes |
| POST | `/api/deletion/save` | yes | same + `expect: [{ title, revid }]` | rebuilds the plan, refuses if a page changed, saves in order |
| GET | `/api/deletion/open` | – | `wiki, kind (speedy\|prod\|venue id), days?` | tagged pages or open discussions |
| POST | `/api/deletion/close/plan` | – | `{ wiki, venue, discussion, page, result, rationale, untag }` or `{ wiki, action: 'untag', page }` | plan |
| POST | `/api/deletion/close/save` | yes | same + `expect` | results |
| POST | `/api/deletion/delete` | yes | `{ wiki, title, reason, confirm (= title), talk }` | `{ title, logid }` (admins only) |
| GET | `/api/copyvio/check` | – | `wiki, title \| oldid, url?, engine, links, nocache` | sources with confidence and verdict, highlighted page and source text |
| GET | `/api/copyvio/newpages` | – | `wiki, ns?` | latest 50 new pages |

## Per-wiki settings

`MediaWiki:<site>.json` gains two optional keys (core `SITE_CONFIG_EXTRA_KEYS`; their content is passed through as `extra` and parsed by `parsePatrolConfig` / `parseDeletionConfig`):

- `patrol`: `{ "warnings": ["uw-vandalism1", { "label": "…", "template": "{{subst:…|{page}}} ~~~~" }], "summaries": ["vandalism"] }`. Users can add their own warning list per wiki in the browser.
- `deletion`: `speedy` (tag, notify, notifyHeading, category, tagNames, criteria `[{ code, label, tag, notify, namespaces }]`), `prod`, `venues` (`id, label, namespaces, tag, discussion` with `{page}`, `repeat` with `{n}`, `text, log, logEntry, notify, closeTop, closeBottom, category, tagNames`), `logDate`, `monthNames`, `localDigits`. The Setup tab shows a full example. Placeholders: `{page} {reason} {criterion} {criteria} {discussion} {subpage} {creator} {user} {date} {year} {month} {monthName} {day} {logdate} {n} {result} {rationale}`.

## How it works

- Patrol reads EventStreams in the browser (live) or `list=recentchanges` through the API (polling, needed for unpatrolled and newcomer filters). Scores and user levels are fetched in small batches. Keys: J/K move, R rollback, U undo, W warn, T thank, M mark patrolled; every write is confirmed in a dialog except mark patrolled.
- Deletion builds a plan (tag, discussion page, log line, creator notice, personal log) and shows each edit; saving rebuilds the plan and stops if any page changed since the preview.
- Copyvio calls `copyvios.toolforge.org/api.json` from the server (cached 30 min). `checkCopyvio(site, { title | oldid, url? })` in core is ready for WikiEdit.
