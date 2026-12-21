# Mass message — `/tool/massmessage`

Uses the shared target wiki chooser (the wiki the messages go to).

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| POST | /api/massmessage/capability | – | `{wiki}` | `{extension /* MassMessage installed */, right: boolean \| null /* massmessage right, null when logged out */, signedIn, optOut: string[] /* the wiki's MediaWiki:Massmessage-optout-category */}` |
| POST | /api/massmessage/targets | – | `{wiki, source: 'list' \| 'pasted', list? /* delivery list page */, titles?: string[] /* ≤ 1000 lines */, skipBlocked?, optOutCategories?: string[], optOutPage?}` | `{list: {title, model, description, revid} \| null, targets: MmTarget[], counts: Record<status, number>, optOutUsers}`; `MmTarget` = `{input, title /* page that gets the message */, user, status: 'ok' \| 'nouser' \| 'missing' \| 'blocked' \| 'optedout' \| 'notalk' \| 'invalid' \| 'otherwiki' \| 'duplicate', isNew /* user talk page will be created */, redirectFrom?, site?}` |
| POST | /api/massmessage/preview | – | `{wiki, title, user?, subject, body, sign?}` | `{title, text /* body with $user and signature */, html}` |
| POST | /api/massmessage/send | yes | `{wiki, title, subject, body, sign?, summary?, skipBlocked?, optOutCategories?, optOutPage?}` | `{title, revid, nochange, skipped, status, summary}`; the target is checked again (opt-out, block, user) right before the edit; `skipped: true` with the reason in `status` |
| POST | /api/massmessage/deliver | yes | `{wiki, list, subject, body, sign?, expectCount}` | `{list, count}`; `action=massmessage` with the list page as `spamlist`. 403 `noright` without the right, 409 `listchanged` when the list size moved more than 10 % since the check, 400 `userfield` when the body uses `$user` |

## How it works

- Recipients come from a MassMessage delivery list (`MassMessageListContent` JSON, or wikitext with `{{#target:Page|site}}`) or from a pasted list / PageListPicker. A bare name is a user; `User:X` becomes `User talk:X`; user talk, project and other talk pages are kept, other namespaces are marked "not a talk page". Targets on another wiki are listed but only the extension can reach them.
- Checks: talk-page redirects are followed (the redirect target gets the message), pages in the opt-out categories (on the talk page or the user page) and users linked or bulleted on the opt-out list page are skipped, missing accounts and (optionally) blocked users are skipped, duplicates are dropped. A missing user talk page is created.
- Sending page by page adds a new section (`section=new`) per page with a delay (default 5 s), pause and stop, after a confirm; every target is re-checked on the server just before its edit. Each edit is logged in My edits (tool `massmessage`).
- The extension option is offered only when the wiki has MassMessage, the user holds `massmessage`, the source is a checked delivery list and the body has no `$user`.
- Edit summary: the user's own, else `/* subject */`, always ending with the site tail.
