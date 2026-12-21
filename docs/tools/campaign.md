# Campaign kit — `/tool/campaign`

Sets up an edit-a-thon in five steps: event page from a template, sign-up page, a worklist (links to `/tool/worklists`), tracking of participants' edits in a date range, and a daily digest posted as a new section. Core: `packages/core/src/campaign.ts`; route: `apps/api/src/routes/campaign.ts`; page: `apps/web/src/pages/tools/Campaign.vue` (+ `components/campaign/CampaignWrite.vue`). No tables: the campaign (name, dates, page titles, template, worklist number, namespaces, participants) is kept in the browser per wiki (`wi-campaign:wiki:<dbname>`).

| Method | Path | Login | Body | Answer |
|---|---|---|---|---|
| POST | /api/campaign/build | – | `{wiki, kind: 'event', template, vars: {name, start, end, signup, worklist}}` or `{wiki, kind: 'signup', heading?, intro?}` | `{text}`; `$name $start $end $signup $worklist` filled in; the sign-up text is a heading, a note and an empty numbered list |
| POST | /api/campaign/preview | – | `{wiki, title, text, heading?}` | `{html}` (parsed with pre-save transform; `heading` adds `== heading ==`) |
| POST | /api/campaign/participants | – | `{wiki, title}` (sign-up page, redirects followed) or `{wiki, text}` (pasted names) | `{title, users: [{name, missing, editcount, registration, blocked}]}`; ≤ 300 users; 400 `{code:'missingtitle'}` |
| POST | /api/campaign/track | – | `{wiki, users, start, end (YYYY-MM-DD, inclusive), namespaces?: number[]}` | `{rows: [{user, edits, pages, created, added, net, last}], totals: {edits, pages, created, added, net, active, participants}, created: [{title, user, timestamp, size}], days: [{day, edits, created, added, active}], truncated}` |
| POST | /api/campaign/digest | – | same as track | `{digest, heading, text, truncated}`; `text` is wikitext in the wiki's language (English fallback) |
| POST | /api/campaign/save | yes | `{wiki, kind: 'event'\|'signup'\|'digest', title, text, mode: 'create'\|'section', heading?, summary?}` | `{title, revid, nochange, exists, summary}`; `create` never overwrites (`exists: true`); `section` adds a new section. Logged in My edits as tool `campaign`. |

Participants are read from the sign-up page one per line: the first user / user talk link (or `Special:Contributions/…`) on a line; subpage links and commented-out lines are ignored. Edits come from `list=usercontribs` (25 users per call, newest first, at most 20 000 edits); bytes added = sum of positive size differences; new articles = contributions flagged `new`.
