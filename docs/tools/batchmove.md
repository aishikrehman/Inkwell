# Batch move — `/tool/batchmove`

Uses the shared target wiki chooser (the wiki the pages are moved on).

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| GET | /api/batchmove/rights?wiki= | yes | – | `{name, rights: string[], canMove, canSuppress /* suppressredirect */, canMoveSubpages /* move-subpages */}` from `meta=userinfo&uiprop=rights` (OAuth grants already applied) |
| POST | /api/batchmove/check | – | `{wiki, text}` (pasted lines `Old\|New` or tab-separated) or `{wiki, pairs: {from, to}[]}`; ≤ 500 pairs | `{rows: MoveCheck[], bad: number[] /* skipped line numbers */}`; `MoveCheck` = `{from, to /* normalised */, status: 'ok' \| 'overredirect' \| 'missing' \| 'exists' \| 'same' \| 'invalid' \| 'duplicate', ns, sourceRedirect, protection: string[] /* 'move=sysop' */, targetProtection: string[] /* 'create=…' */, talk /* talk page exists */}` |
| POST | /api/batchmove/move | yes | `{wiki, from, to, reason?, noredirect?, movetalk?, movesubpages?, watch?}` | `{from, to, talkFrom, talkTo, subpages: {from, to}[], redirect /* redirect created */, errors: string[] /* talk/subpage failures */}`; MediaWiki errors (`articleexists`, `protectedpage`, `cantmove`, …) come back with their code |

## How it works

- Pairs come from a pasted list (`Old title|New title` or two tab-separated columns, one per line) or from a rename rule applied in the browser to a PageListPicker list: replace the beginning of the title, or a regular expression with `$1`… groups (optional ignore case). The new titles are previewed before checking.
- Check reads all titles with `prop=info&inprop=protection|talkid` (50 per request); target redirects are followed once to see whether they point back to the source (MediaWiki moves over such a redirect). Rows that cannot be moved are unticked; protection is shown as badges.
- "Leave a redirect" can only be turned off when the user has `suppressredirect`; "Move subpages" needs `move-subpages`.
- Moves run one by one with Pause/Stop and a delay (default 5 s). Reason: the user's text, or "Batch move", plus ` (Wikimedia ToolKIT)`. Each move is logged in My edits (tool `batchmove`, title `Old → New`).
