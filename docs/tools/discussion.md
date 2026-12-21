# Discussion helper — `/tool/discussion`

Uses the shared target wiki chooser. Core logic in `packages/core/src/talk.ts`.

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| POST | /api/discussion/load | – | `{wiki, page, votes? /* "Label: word, word" lines */, unsigned?: string[]}` | `{title, exists, revid, timestamp, threads: [{key, heading, occurrence, level, bytes, firstTime, lastTime, authors, comments: [{prefix, depth, author, time, timeText, text}], votes: {groups: [{label, count, users}], unsigned, voters} \| null}]}` |
| POST | /api/discussion/preview | – | `{wiki, page, baseRevid, text, sign?, newTopic? \| anchor: {heading, occurrence, commentIndex /* -1 = end of thread */, author, timeText}, summary?, unsigned?}` | `{title, revid, inserted, html, diff, summary, changed /* page moved on; reply placed in the newest version */}` |
| POST | /api/discussion/save | yes | same as preview | `{title, revid, nochange, inserted, changed}`; saved on the freshly read text with `basetimestamp`; 409 `editconflict` when the comment is gone |

## How it works

- The page is parsed into level-1/2 threads and comments (one comment ends at a line with a signature timestamp), with author, time and indentation.
- A reply goes after the chosen comment and all its replies, indented one level deeper (`#` lists become `*`), every line prefixed; `~~~~` is added unless the text ends with one. A thread-level reply goes at the end with `:`. A new topic is added as `== heading ==` at the end.
- The server always re-reads the page and finds the comment again by heading, index, author and timestamp, so an edit made since loading does not misplace the reply.
- Votes: a comment counts for the first group whose word appears as a template (`{{Support}}`) or inside bold text (`'''Strong support'''`); the last vote of each user counts; unsigned votes are counted separately. Words are per wiki (browser).
- Summary `/* section */ Reply` (or `new section`) in the wiki's language, ending with the site tail. Saves are logged in My edits (tool `discussion`).
