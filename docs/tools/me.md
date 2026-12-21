# My dashboard, Inbox, User summary

## My dashboard (`/wiki/Special:Me`)

Heatmap of the last year's edits across the user's wikis (globaluserinfo `merged`, then `usercontribs` per wiki, eight busiest wikis unless chosen), a daily goal with streaks (goal kept in `MeSettings`), badges computed from real counts, a cross-wiki activity timeline (edits + log actions; edits saved through the site are marked with the tool), and the site's own `Edit` log. All reads; `tz` is minutes east of UTC so days follow the user's clock.

| Method | Path | Body / query | Answer |
|---|---|---|---|
| GET | `/api/me/summary` (login) | `tz` | `{ user, global, accounts[], goal, site: { total, tools[], wikis, days, recent[] } }` |
| GET | `/api/me/heatmap` (login) | `tz`, `wikis?` (comma dbnames, max 12), `refresh?` | `{ today, days, byWiki, wikis[], goal, streak, goalStreak }` |
| GET | `/api/me/achievements` (login) | `tz` | `{ home, facts, badges[] }` — badge `label` is an English key with `{n}` = `need` |
| GET | `/api/me/activity` (login) | `days` (1–14), `wikis?` | `{ wikis, items[], errors[] }` |
| POST | `/api/me/goal` (login) | `{ dailyGoal }` (1–500) | `{ goal }` |

## Inbox (`/wiki/Special:Inbox`)

Echo notifications from every wiki (`meta=notifications`, `notwikis=*`, `notcrosswikisummary`, foreign wikis expanded one by one) with the user's OAuth token, merged with the watchlists of chosen wikis (default: home wiki). Snoozes are stored per user (`InboxSnooze`); expired ones are dropped on read.

| Method | Path | Body / query | Answer |
|---|---|---|---|
| GET | `/api/inbox` (login) | `hours` (1–720), `filter?` (`all`/`unread`) | `{ home, hours, notes[], unread, watch[], watchWikis[], accounts[], snoozes, errors[] }` |
| POST | `/api/inbox/read` (login) | `{ wiki, ids[] }` or `{ wiki, all: true }` | `{ ok }` (`echomarkread` on that wiki) |
| POST | `/api/inbox/seen` (login) | `{ wiki, titles[] }` or `{ wiki, all: true }` | `{ ok }` (`setnotificationtimestamp`) |
| POST | `/api/inbox/snooze` (login) | `{ key, until }` (`until: null` wakes it) | `{ ok }` |
| POST | `/api/inbox/wikis` (login) | `{ wikis[] }` (max 15 dbnames) | `{ wikis }` |

## User summary (`/tool/usersummary`)

| Method | Path | Query | Answer |
|---|---|---|---|
| GET | `/api/usersummary` | `wiki`, `user` | `{ summary, nsNames, global }` |
| GET | `/api/usersummary/global` | `user` | `{ edits[] }` (latest 20 edits on the ten busiest wikis, merged) |

Namespace totals and live/deleted counts come from the XTools API (`user/namespace_totals`, `user/simple_editcount`; one request at a time, cached 10 min); when XTools does not answer, namespaces come from the latest 5,000 edits. Timecard (UTC), months and top pages always use those latest edits. Rights and block history come from the wiki's logs.
