# Worklists

Shared page lists for edit-a-thons. The owner picks a wiki, a task, a suggested tool (or a WikiEdit recipe as `recipe:<id>`), optional dates and the pages (PageListPicker or pasted). Logged-in editors claim a page, open it in the suggested tool (`<tool path>?wiki=&title=&worklist=<id>`; default `/tool/wikiedit`) and mark it done or skipped. A claim runs out after 30 minutes. When any ToolKIT tool logs an edit (`logEdit`) on a page the editor holds a claim on, in an open list on the same wiki, the item becomes done with that revision. Anyone can read a list. The leaderboard counts ToolKIT edits (Edit table) by any user on the list's pages between the start date (or the list's creation) and the end date.

Tables: `Worklist`, `WorklistItem` (migration `worklists`). Item status: `open`, `claimed`, `done`, `skipped`; an expired claim shows as `open`.

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| GET | `/api/worklists` | no (`mine` needs it) | `scope=open\|mine\|all`, `wiki` | `{ lists: [{ id, wiki, name, task, tool, status, owner, mine, startsAt, endsAt, createdAt, total, done, skipped }] }` |
| GET | `/api/worklists/:id` | no | | `{ list, claimMinutes, items: [{ id, pos, title, status, claimedBy, claimExpires, doneBy, doneAt, revid, mine }], counts, people: [{ user, done, skipped, claimed }], leaderboard: [{ user, edits, pages }] }` |
| POST | `/api/worklists` | yes | `{ wiki, name, task, tool, startsAt, endsAt, titles }` (≤ 5000 titles; dates `YYYY-MM-DD`, end date is inclusive) | `{ id }` |
| POST | `/api/worklists/:id/update` | owner | any of `{ name, task, tool, startsAt, endsAt, status: open\|closed, add: titles, remove: itemIds }` | `{ ok }` |
| POST | `/api/worklists/:id/delete` | owner | | `{ ok }` |
| POST | `/api/worklists/:id/claim` | yes | `{ item }` or `{ next: true }` | `{ id, title, wiki }`; 409 `claimed`, `done`, `nothingleft`, `closed` |
| POST | `/api/worklists/:id/mark` | claimer or owner | `{ item, status: done\|skipped\|open }` (`open` releases or reopens; the one who finished an item may reopen it) | `{ ok }`; 403 `notclaimed` |

# Undo from My edits

| Method | Path | Login | Body | Answer |
|---|---|---|---|---|
| POST | `/api/myedits/undo` | yes | `{ id }` (an Edit row of the user with a revid) | `{ revid, nochange, title }`; 409 `undofailure` when later edits touched the same text, 404 when the page or revision is gone |

Uses MediaWiki `action=edit&undo=<revid>` (core `edit()` takes `undo`/`undoAfter`; with `undo` no text is sent and `nocreate` is set). The undo is logged with the original tool. One edit at a time; no grouping.

# Settings from the wiki

`MediaWiki:Inkwell.json` on a wiki, read by core `readSiteConfig(site)` (10 min cache, dropped when Inkwell saves that page):

```json
{ "stubTemplates": [], "redlinkTemplates": [], "welcomeTemplates": [], "disabledTools": ["importer"], "belowCategories": [] }
```

Each key is optional and a list of strings; other keys, non-strings and bad JSON give `warnings` and are ignored.

| Method | Path | Login | Query | Answer |
|---|---|---|---|---|
| GET | `/api/siteconfig` | no | `wiki`, `fresh=1` skips the cache | `{ wiki, page, exists, revid, config, warnings }` |

Web: `lib/siteconfig.ts` loads it per target wiki. Tools whose id is in `disabledTools` show a note (in `WikiChooser`). Link Fixer's red-link templates (`extraList`) and kitCat's "templates that stay below categories" (plus `stubTemplates`) merge the wiki's lists with the user's own.
