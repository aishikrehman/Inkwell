# Move to draft — `/tool/drafts`

Uses the shared target wiki chooser.

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| GET | /api/drafts/space?wiki= | – | – | `{space: {id, name, talk} \| null}` namespace with canonical name `Draft` (or id 118); `null` = tool not available on that wiki |
| GET | /api/drafts/rights?wiki= | yes | – | same as `/api/batchmove/rights` |
| POST | /api/drafts/check | – | `{wiki, titles: string[] (≤ 500)}` | `{rows: {title, draft, status: 'ok' \| 'missing' \| 'notarticle' \| 'redirect' \| 'draftexists' \| 'invalid', creator, created, protection}[]}`; 400 `nodraft` |
| POST | /api/drafts/move | yes | `{wiki, title, reason?, noredirect?, watch?, template?, notify?: {heading, text}}` | `{from, to, talkTo, redirect, templateRevid, notified: {title, revid, user} \| null, errors: string[]}`; the move error is thrown, template/notice errors are listed in `errors` |

## How it works

- Only main-namespace articles that are not redirects and whose draft title is free are ready. The creator is the user of the first revision (`rvdir=newer`, one request per page, 6 at a time); hidden users get no message.
- The move always takes the talk page along; "no redirect" is only sent when the user has `suppressredirect`.
- Optional template (typed by the user, kept per wiki) is put at the top of the draft after the move, with `baserevid`.
- Optional message: a new section on the creator's `User talk:` page; heading and text are the user's, `$1` = article title, `$2` = draft title, `{{subst:…}}` and `~~~~` work since it is normal wikitext. Kept per wiki in localStorage.
- Review table with an example of the template and message before running; Pause/Stop and delay (default 5 s). Move, template edit and message are each logged in My edits (tool `drafts`).
- Summaries (en/bn, else en): move reason "Moved to draft space", template "Added {{T}} to the draft", notice "Notice: [[A]] was moved to [[Draft:A]]", all with ` (Wikimedia ToolKIT)`.
