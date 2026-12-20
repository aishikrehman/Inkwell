# Sitelink manager (`sitelinks`)

Connects pages of one wiki to Wikidata, moves sitelinks between items, creates items, removes old interlanguage links, and checks the sitelinks of an item.

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| POST | /api/sitelinks/status | – | `{wiki, titles: string[] (≤ 50), search? = true}` | `{pages: PageLinkStatus[]}`: `{title, input, exists, redirect, disambig, qid, label, description, langlinks: {lang, title, site}[], candidates: {qid, label, description, via: ('langlinks'\|'search')[], langlinks, linkedTitle}[]}` |
| POST | /api/sitelinks/connect | yes | `{wiki, title, qid, note?}` | `{qid, title, revid, labelAdded}`; 400 `alreadylinked` if the page has another item |
| POST | /api/sitelinks/move | yes | `{wiki, title, from, to, note?}` | `{from, to, title, removedRevid, revid}` |
| POST | /api/sitelinks/create | yes | `{wiki, title, label?, description?, note?}` | `{title, qid, revid}` |
| POST | /api/sitelinks/strip | – | `{wiki, title, loose?}` | `{title, revid, qid, oldText, text, removed: Removable[], kept: Removable[], html}` (no edit); `Removable` = `{prefix, title, site, itemTitle, covered, differs}` |
| POST | /api/sitelinks/strip/save | yes | `{wiki, title, text, baseRevid, removed: number, qid, note?}` | `{revid, nochange, title}` |
| POST | /api/sitelinks/check | – | `{qid, lang}` | `{qid, redirectTo, label, description, isDisambig, links: {site, title, url, state, target?, pageQid?, message?}[]}`; `state` = `ok`\|`missing`\|`redirect`\|`disambig`\|`notdisambig`\|`otheritem`\|`unknownwiki`\|`error` |

## How it works

- Status reads `pageprops` (Wikidata item, disambiguation) and `langlinks` of each page. For pages without an item, the interlanguage links still in the wikitext are mapped to wikis (the wiki's language interwiki prefixes matched to the sitematrix by host) and looked up with `wbgetentities sites=…&titles=…`; the title is also searched with `wbsearchentities`. Candidates show whether they already have a page on this wiki (then Connect is disabled).
- Connect = `wbsetsitelink` (+ a label in the wiki's language when the item has none). Move = remove the sitelink from the old item, add it to the new one, put it back if adding fails; it first checks that the old item really holds that page. Create = `wbeditentity new=item` with label, optional description and the sitelink.
- Strip removes `[[xx:Title]]` links whose prefix is a language interwiki of the wiki and whose wiki the item already covers (same title, or any title with `loose`); empty lines left behind go too. The page shows the diff before saving. Summary is built locally (en/bn) until a `sitelinkstrip` kind exists.
- Check opens every sitelink of the item on its own wiki (8 at a time): missing page, redirect, page connected to another item, and disambiguation mismatch (page has the `disambiguation` page prop but the item is not P31 Q4167410, or the reverse on article wikis).
- Wikidata edits are logged with tool `sitelinks`, wiki `wikidatawiki`, title = Q-id; wikitext edits with the wiki's dbname.
