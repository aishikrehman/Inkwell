# Talk page archiver — `/tool/archiver`

Uses the shared target wiki chooser. Core logic in `packages/core/src/talk.ts` (shared with the Discussion helper).

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| POST | /api/archiver/scan | – | `{wiki, page, options}` | `{title, revid, timestamp, bytes, threads: [{key, heading, level, bytes, comments /* signed */, firstTime, lastTime, authors, status: 'old' \| 'recent' \| 'undated' \| 'pinned' \| 'keep'}], archives: [{title, key, bytes}], defaults: {pattern, header, linksLabel}}` |
| POST | /api/archiver/plan | – | `{wiki, page, baseRevid, threads: string[] /* thread keys */, byAge?, options, summary?}` | `{title, revid, assignments: [{key, heading, target}], targets, skipped: [{key, reason}], edits: [{title, isNew, threads, bytes, diff /* compare HTML, existing pages */, text /* new pages */}], summary}`; 409 `editconflict` when the page changed or a thread is gone |
| POST | /api/archiver/save | yes | same as plan | `{saved: [{title, revid, isNew}], count, targets, summary}`; archive pages first (new ones `createonly`), the talk page last with `basetimestamp`; 409 `savefailed` / `talkfailed` names what was already saved |

`options`: `olderThanDays` (90), `keepAtLeast` (0), `minComments` (0), `pinTemplates[]`, `unsigned[]`, `pattern` (`{page}/` + `{n}` once, or `{year}` with optional `{month}` / `{monthname}`; default per wiki language), `localDigits` (true), `maxKB` (150, numbered only), `boxTemplate`, `boxNames[]`, `counterTemplates[]`, `header` (wikitext with `{page}`, `{prev}`), `linksLabel`.

## How it works

- The page is read fresh and parsed on the server. Signature timestamps use the wiki's own month names, UTC name, digits and time offset (`allmessages`, `siteinfo`, `{{formatnum:}}`, cached 6 h), plus English. Authors come from user, user talk and Special:Contributions links (local namespace names) or unsigned templates.
- A level-2 thread is old when its newest timestamp is older than the limit; pinned threads, undated ones and the newest threads needed to keep `keepAtLeast` stay.
- Numbered archives: existing ones are found by prefix; threads go to the newest archive until it reaches `maxKB`, then a new one starts with the header. Dated archives: each thread goes to the archive of its last comment's year/month.
- The talk page header gets the archive box template (if it exists and no listed archive template is there) or a line of archive links marked `<!-- archive-links -->`, which later runs update. Bot config counters (`counter=` / `current-index=`) of the listed templates are raised.
- Edit summary in the wiki's language (English fallback) ending with the site tail. Each saved page is logged in My edits (tool `archiver`).
