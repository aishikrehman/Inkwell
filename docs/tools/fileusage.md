# File usage replacer (`fileusage`)

Replaces one file with another on every page, on every wiki, that uses it.

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| POST | /api/fileusage/files | – | `{wiki, old, new}` | `{old: FileRef, new: FileRef}`; `FileRef` = `{title, name, exists, shared, thumb, url, mime}` (looked up on `wiki`, so Commons files show as `shared`) |
| POST | /api/fileusage/usage | – | `{wiki, file}` | `{file: FileRef, wikis: {wiki, host, editable, pages: {title, ns}[]}[], total, truncated}` (max 5,000 uses); 4xx `missingfile` |
| POST | /api/fileusage/plan | – | `{wiki, titles (≤50), old, new}` | `{plans: {title, revid, text, count, error?}[]}`; `error: 'missing'` for a missing page |
| POST | /api/fileusage/save | yes | `{wiki, title, old, new, baseRevid?, note?}` | `{title, revid, nochange, count, changedSince}`; the replacement is made again on the newest revision; logged with tool `fileusage` |

How it works:
- Usage: `list=imageusage` on the chosen wiki, plus `prop=globalusage` on Commons when the file is on Commons (the chosen wiki is Commons, or the file comes from the shared repository). Global usage hosts are mapped to database names with the site matrix. Wikidata pages are listed but not editable (not wikitext).
- Replacement (`replaceFile`, per wiki with that wiki's siteinfo): the old name with spaces or underscores and either case of the first letter, after any File namespace name or alias of that wiki (`File`, `Image`, local names) and also without a namespace in `<gallery>`/`<imagemap>` lines and template values (`|image=Old.jpg`, `|Old.jpg|`). The name must end at `|`, `]`, `}`, `<`, `#`, a line end or the end of the text. Underscored names get an underscored new name.
- Review: per-page diff through `/api/diff` on that page's wiki; pages where the name is not found in the wikitext (used through a template that builds the name) are shown for manual work.
- Saving uses the user's own token on each wiki's API, one page at a time with a delay (default 5 s), Pause/Stop, and a confirmation box when more than one wiki or more than 25 pages are edited.
