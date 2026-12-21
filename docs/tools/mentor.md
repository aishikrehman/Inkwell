# Mentor inbox & thanks (`/tool/mentor`)

Inbox for a mentor on one wiki: the mentor's mentees (GrowthExperiments `list=growthmentormentee`) or, where the wiki has no mentorship or no mentees are found, new accounts (user creation log) or recent registered editors. Each person shows edit count, registration, last edit, blocked, talk page present and their recent edits (reverted edits via the `mw-reverted` tag). Questions are revisions on the mentor's talk page and on help pages the user lists (new topic or reply, from the edit comment / DiscussionTools tags), plus the logged-in mentor's Echo mentions.

Quick actions, each with a preview and a confirm step: welcome (core `postWelcome`, appends when the talk page exists), message (new section on the user talk page), reply inside a question's section (indented, signed, `appendtext` to that section index), thank an edit (`action=thank`, only if the Thanks extension is installed; not logged as an edit). Templates (with `$username`), mentor name and help pages are kept per wiki in the browser.

| Method | Path | Body | Answer |
|---|---|---|---|
| POST | `/api/mentor/inbox` | `wiki, mentor?, source ('mentees'\|'log'\|'recent'), days, limit, edits, pages[], mentions` | `{ mentor, source, menteeCount, features, newcomers[], questions[], notes[] }` |
| POST | `/api/mentor/preview` | `wiki, action ('welcome'\|'topic'\|'reply'), user, page?, heading?, section?, template, signature, indent?` | `{ title, text, heading, section, talkExists, html }` |
| POST | `/api/mentor/save` (login) | as preview + `summary?` | `{ title, revid, nochange, skipped?, summary }` |
| POST | `/api/mentor/thank` (login) | `wiki, revid` | `{ recipient }` |

`notes` codes: `noGrowth`, `menteesUnavailable`, `noMentor`, `noMentees`, `pageFailed`, `mentionsFailed`. A reply whose section heading is no longer on the page gives 409 `nosection`.
