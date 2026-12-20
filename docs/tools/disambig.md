# Disambiguation fixer — `/tool/disambig`

Fixes links to disambiguation pages, or removes repeated links. Core: `packages/core/src/disambig.ts`; route: `apps/api/src/routes/disambig.ts`; page: `apps/web/src/pages/tools/Disambig.vue` (+ `components/disambig/`).

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| POST | /api/disambig/analyze | – | `{wiki, title, mode: 'dab'|'dup', perSection?}` | `dab`: `{mode, title, revid, timestamp, text, links: LinkOccurrence[] /* with dab */, dabs: string[], hidden: string[] /* dab pages linked only through templates */}`; `dup`: `{mode, title, revid, timestamp, text, links /* repeats, with first */, firsts}`; 404 `{code:'missingtitle'}` |
| GET | /api/disambig/options?wiki=&title= | – | – | `{title, options: {target, description, missing, disambig, redirect}[]}` links of the disambiguation page, list entries first in page order |
| GET | /api/disambig/pages?wiki=&limit= | – | – | `{titles, pairs: {page, dab}[], truncated}` from Special:DisambiguationPageLinks; 400 `{code:'nodisambig'}` when the wiki has no such report |
| POST | /api/disambig/apply | – | `{wiki, text, choices: {start, end, raw, action: 'keep'|'unlink'|'retarget', to?}[]}` | `{text, applied, retargeted, unlinked, skipped}` (no edit) |
| POST | /api/disambig/save | yes | `{wiki, title, text, baseRevid?, mode, retargeted, unlinked, dabs?: string[], summary?, minor?}` | `{revid, nochange, title, summary}`; automatic summary in the wiki's language, ends with "(Wikimedia ToolKIT)" |

`LinkOccurrence` = `{id, start, end, raw, target, label, key, section, before, after, dab?, first?}`.

## How it works

- Disambiguation pages are found with `generator=links` + `prop=pageprops&ppprop=disambiguation` + `redirects` on the page itself, so it works on any wiki with the Disambiguator extension and catches links through redirects. Wikitext links (`[[X]]`, `[[X|y]]`, links inside file captions) outside comments, `<nowiki>` and code tags are matched by normalised title; File/Category links without a leading colon and interwiki links are ignored.
- Options come from the disambiguation page: the first link of every `*`/`#` line with the line text as description, then any other links; each is checked for missing / redirect / disambiguation.
- Retargeting keeps the shown text (`[[Dab]]` → `[[Target|Dab]]`, or `[[Target]]` when they match); unlinking leaves the shown text. Positions are checked against the original text, so stale choices are skipped instead of corrupting the page.
- Duplicate mode keeps the first link to each page (optionally per section) in the main text, ignoring links in templates and `<ref>`s, and proposes unlinking the rest.
- The page loads one page at a time, shows each link in context with a choice list (and "set all links to this page"), previews the diff (`/api/disambig/apply` + `/api/diff`) and saves one edit per page. Duplicate mode can auto-save with a confirmation over N pages. Pause/Stop and a delay between saves are available.
