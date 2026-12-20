# Welcome new users — `/tool/welcome`

Finds new accounts and posts a welcome message on their user talk pages. Core: `packages/core/src/welcome.ts`; route: `apps/api/src/routes/welcome.ts`; page: `apps/web/src/pages/tools/Welcome.vue`.

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| POST | /api/welcome/users | – | `{wiki, source: 'log'\|'recent', limit? = 100 (≤ 500), days? (0–90, 0 = no limit), minEdits?, includeAuto? = false, skipBlocked? = true, skipTalk? = true, badWords?: string[]}` | `{users: Candidate[]}` |
| POST | /api/welcome/preview | – | `{wiki, user, template, heading?, signature?}` | `{title, text, html}` (rendered with pre-save transform, so `{{subst:…}}` and `~~~~` show as saved) |
| POST | /api/welcome/save | yes | `{wiki, user, template, heading?, signature?, summary?, mode: 'create'\|'append'}` | `{title, revid, skipped, nochange, summary}`; 400 `{code:'nouser'}` |

`Candidate` = `{name, registration, editcount, blocked, missing, talkExists, talkTitle, timestamp, action, skip: null|'missing'|'badword'|'blocked'|'talk'|'edits'|'old', word?}`.

## How it works

- `log` reads `list=logevents&letype=newusers` (autocreated accounts only when asked); `recent` collects non-bot registered editors from recent changes and leaves out accounts registered before the day limit.
- For every name: `list=users` (edit count, block, registration) and `prop=info` on the user talk page. The first matching reason marks a user as left out; bad words are case-insensitive substrings, or `/regex/flags`.
- The message is the user's wikitext with `$username` replaced; `~~~~` is added when asked and missing. With a heading the page gets `== heading ==`.
- `create` mode never touches an existing talk page: the server checks again and saves with `createonly`. `append` adds a new section (with heading) or appends the text.
- Message, heading, summary and bad words are kept per wiki in localStorage (`wi-welcome:wiki:<dbname>`); other options in `wi-welcome:settings`. Review list with checkboxes, preview per user, confirmation, Pause/Stop and a delay between edits.
- Edit summary defaults to "Welcome!" (bn "স্বাগতম!") + " (Wikimedia ToolKIT)".
