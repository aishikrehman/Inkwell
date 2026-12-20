# Reference filler (`reffill`)

Turns bare URL references into citation templates. Page: `/tool/reffill`. Core: `packages/core/src/reffill.ts`. Route: `apps/api/src/routes/reffill.ts`.

## Endpoints

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| GET | /api/reffill/templates?wiki=bnwiki | – | – | `{templates:{web,news,journal,book:{kind,name,found,params:{english:local}}}}` |
| POST | /api/reffill/scan | – | `{wiki, title, accessDate?, follow?}` | `{title, revid, oldText, refs:[{raw,url,kind,template,replacement\|null,title,error\|null}], templates}` |
| POST | /api/reffill/apply | – | `{wiki, title, picks:[{raw, replacement}]}` | `{title, revid, oldText, text, applied, diff}` |
| POST | /api/reffill/save | yes | `{wiki, title, text, baseRevid, n, note?}` | `{revid, nochange, title}` |

## How it works

- Bare references are `<ref>http…</ref>` and `<ref>[http… label]</ref>` (any `<ref name=…>` opening; comments and nowiki skipped). Up to 50 different ones per page.
- Each URL is looked up with the target wiki's Citoid REST API (`https://<host>/api/rest_v1/data/citation/mediawiki/<url>`, three at a time).
- Local templates: enwiki Cite web / Cite news / Cite journal / Cite book → Wikidata sitelinks → local titles (cached 1 h per wiki). Their TemplateData gives the parameter names: an English name (url, title, last/first, author, date, website/newspaper/journal, publisher, volume, issue, pages, doi, isbn, language, access-date …) is matched against parameter names and aliases; unmatched ones stay in English. A missing news/journal/book template falls back to the local web template.
- Values are cleaned (`|`, `[`, `]`, `{{`, `}}` escaped, tags dropped). The access date is optional, written as given (today in yyyy-mm-dd by default). Dead-link marking is left out.
- The user ticks refs, may edit each new ref, sees the full diff, then saves one edit. Summary (local helper until the lead adds a kind): `Filled {n} bare references with citation templates (Wikimedia ToolKIT)`.
