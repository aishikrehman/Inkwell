# Text blame & history — `/tool/blame`

Read-only. Uses the shared target wiki chooser. Query prefill: `?wiki=&title=&text=` (finder), `?tab=history&oldid=` (slider at a revision).

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| GET | /api/blame/source?wiki=&title= | – | – | `{title, revid, text, wikiwho}` current wikitext (redirects followed), to pick a piece from; `wikiwho` = WikiWho covers the wiki |
| POST | /api/blame/find | – | `{wiki, title, text (≤ 2000 chars), method?: 'auto' \| 'wikiwho' \| 'bisect', exact?, earliest? (default true), depth? (revisions, 50–50000, default 5000), maxRequests? (5–200, default 60)}` | `BlameResult` = `{method, title, found, inLatest, added: Rev \| null /* last insertion */, first: Rev \| null /* earlier insertion when the text was removed and re-added */, revertOf: Rev \| null, parts: {revid, user, timestamp, tokens}[] /* WikiWho */, requests, checked, revisions, truncated, exhausted, fallback: '' \| 'unsupported' \| 'notfound' \| 'failed'}` |
| GET | /api/blame/history?wiki=&title=&limit=500 | – | – | `{title, revs: Rev[] /* oldest first */, more, requests, wikiwho}`, limit 10–5000 |
| GET | /api/blame/compare?wiki=&from=&to= | – | – | `{from, to, html /* action=compare rows */, firstText}`; `from=0` (page creation) gives `firstText` = the revision's text and no html |

`Rev` = `{revid, parentid, timestamp, user, comment, size, delta /* bytes vs parent, null if unknown */, tags, minor, userhidden?, commenthidden?}`.

## How it works

- **Who added this text.** `auto`: on a Wikipedia that WikiWho covers (`wikiwho-api.wmcloud.org/<lang>/api/v1.0.0-beta/latest_rev_content/<title>/?o_rev_id=true&editor=true&token_id=false&out=true&in=true`), the text is matched against the current tokens (case and spaces ignored). The revision that gave most of the matched words is the addition; when a token's `in` list shows it was re-inserted later, that later revision is the *last* addition and the original is the *first*. Revision details come from `prop=revisions&revids=`. If the wiki is not covered, WikiWho fails, or the text is not in the current page, it falls back to the history search (the answer says why).
- **History search.** Loads up to `depth` revisions (`rvprop=ids|timestamp|user|comment|size|tags|flags|sha1`, 500 per request, oldest first). Each later request reads the content of up to 4 revisions at once. Revisions with the same sha1 share the answer. If the text is not in the latest revision, the history is sampled (16, 32, 64 points) to find the newest revision that has it. Then a 5-way search finds the last absent→present change, checks a few revisions after it for a later removal (re-added text) and repeats from there; then it samples the history before it to find an earlier first addition. It stops after `maxRequests` (`exhausted`). Hidden revisions count as "absent".
- **History slider.** Loads up to N revisions. A timeline shows one dot per edit (size by bytes changed, hollow for removals, year marks), with a range slider and prev/next buttons. "One edit" shows the edit against its parent; "Two revisions" has older/newer handles and shows edits, users and size change between them. ← → step (Shift moves the older handle). The diff is the wiki's own `action=compare`, cached in the browser; the first revision shows its text as added.
