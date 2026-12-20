# Redirect fixer — `/tool/redirects`

Uses the shared target wiki chooser.

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| GET | /api/redirects/report?wiki=&kind=double\|broken&limit=500 | – | – | `{titles: string[], cached, cachedAt}` from `list=querypage` (`DoubleRedirects` / `BrokenRedirects`, ≤ 5000); 400 `noreport` when the wiki lacks it |
| POST | /api/redirects/resolve | – | `{wiki, titles: string[] (≤ 500)}` | `{rows: RedirectRow[]}`; `RedirectRow` = `{title, revid, status: 'fix' \| 'single' \| 'loop' \| 'broken' \| 'interwiki' \| 'notredirect' \| 'missing', current /* link in the page */, chain: string[] /* hops */, final, target /* proposed new target with #section, for 'fix' */}` |
| GET | /api/redirects/exists?wiki=&title= | – | – | `{title, exists, redirect}` |
| GET | /api/redirects/links?wiki=&title=&limit=5000 | – | – | `{title, redirects: {redirect, fragment, links: string[]}[], total, truncated}` pages (not redirects) linking to the page through each of its redirects |
| POST | /api/redirects/save | yes | `{wiki, title, baseRevid, action: 'retarget', to, kind: 'double' \| 'broken', note?}` or `{wiki, title, baseRevid, action: 'tag', tag, where: 'top' \| 'bottom', note?}` | `{title, revid, nochange, kind, before, after}`; 400 `notredirect` if the page stopped being a redirect, `editconflict` if it changed since the check |

## How it works

- Double redirects: titles from Special:DoubleRedirects (cache date shown) or any page list. Resolve reads each page's text and follows the chain with `redirects=1` (gives every hop and its `tofragment`). The new target is the final page, keeping the redirect's own `#section`, else the section of the last hop that has one. Loops and broken chains are shown, not fixed. The new target can be edited before saving.
- Broken redirects: Special:BrokenRedirects or a list; per row choose leave / point to another page (existence checked when typed) / tag for deletion with a template the user types (kept per wiki in localStorage, no built-in name), above or below the redirect line.
- Saving re-reads the page, replaces only the link inside the `#…[[…]]` line (any language's magic word; categories and rcat templates stay), and saves with `baserevid`. Pause/Stop and delay (default 5 s).
- Links through redirects: `prop=redirects` of the page, then `prop=linkshere` (no redirects) of those redirects; report only, copyable as `page<TAB>redirect`.
- Summaries (en/bn, else en): "Fixed double redirect to [[X]]", "Fixed broken redirect to [[X]]", "Tagged broken redirect with {{T}}", plus the note and ` (Wikimedia ToolKIT)`.
