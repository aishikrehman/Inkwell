# Brief for the ten new tools

Shared rules for the agents building the new tools of Wikimedia ToolKIT. Read `CLAUDE.md`, `docs/API.md` and `docs/SCRIPT-CANDIDATES.md` first.

## Files you own (per tool, with `<id>` = the tool id below)

- `packages/core/src/<id>.ts` — logic, wiki-agnostic. Use `call` (http.ts, reads, no maxlag), `authedCall(api, params, token, post)` / `csrfToken(api, token)` / `edit(api, token, input)` (auth.ts), `siteInfo`, `splitTitle`, `fullTitle`, `NS` (sites.ts), `readPage`, `diff`, `renderPreview` (pages.ts), `fetchList` (lists.ts), `translateTexts` (translate.ts). Wikidata API: `https://www.wikidata.org/w/api.php`.
- `packages/core/src/<id>.test.ts` — offline tests with the fake fetch in `src/test/fake.ts` (extend by adding your own handlers inside your test file, do not edit fake.ts).
- `apps/api/src/routes/<id>.ts` — Fastify plugin `export default async function (app: FastifyInstance)`. Paths under `/api/<id>/...`. Validators from `apps/api/src/http.ts` (`body`, `bad`, `site`, `title`, `titles`, `text`, `names`, `revid`, `tokenOf`). Writes need `{ config: { login: true } }` and `tokenOf(req)`. Log every successful edit with `logEdit(req, {...})` from `apps/api/src/edits.ts` (tool = `<id>`).
- `apps/web/src/pages/tools/<Name>.vue` (+ components under `apps/web/src/components/<id>/`).
- `packages/shared/i18n/parts/<id>.bn.json` — Bangla strings for your English `t()` keys (bnwiki's own terms). Do not edit `bn.json`; the lead merges the parts.
- `docs/tools/<id>.md` — the endpoints you added (same table format as docs/API.md) and a short how-it-works.

## Files you must NOT edit

`router.ts`, `lib/tools.ts`, `App.vue`, `apps/api/src/app.ts`, `packages/core/src/index.ts`, `bn.json`, `docs/API.md`, and anything another tool owns. Instead, put at the end of your report:
- the core exports (`export * from './<id>';` lines),
- the route registration (`import x from './routes/<id>'` + `await app.register(x)`),
- the router entry (`{ path: '/tool/<id>', name: '<id>', component: () => import('./pages/tools/<Name>.vue'), meta: { title: '<Title>', kind: 'tool' } }`),
- the registry entry for `lib/tools.ts` (`Tool` interface: id, name, short, description, path, icon (a Tabler `ti` icon name), category (`links` | `import` | `categories` | `lists` | `maintenance`, or say if a new category is needed), projects (`any` or a list of `wikipedia`, `commons`, `wikidata`, `lexemes`, `wikisource`, `wiktionary`, …), tags, added `2026-12-21`, status `new`, needsLogin, features).
- new `summary` kinds you need (text in English and Bangla); the lead adds them to `packages/shared/src/summaries.ts`. Until then build summaries inside your route with a local helper that ends with ` · Wikimedia ToolKIT`.

## UI rules

- Easy to understand: one clear purpose per card, plain words, the main action obvious (one primary button per step), little text (help behind ZField's ⓘ, no intro paragraphs).
- Easy to tell apart: each section a separate white card with a heading and icon; tool/category colour via `data-wm`; status shown with colour + icon + word, never colour alone; related controls grouped, unrelated ones spaced.
- Easy on the eyes: soft tints (`wm-tint`, `*-lt` badges) rather than saturated fills, generous spacing (1rem+ between cards), body text ≥ 14px with line-height ≥ 1.5, WCAG AA contrast in light and dark themes, no flashing, respects `prefers-reduced-motion`.
- Responsive: one layout for phone and PC; works from 360px to wide screens (and the Wide option), touch targets ≥ 40px, no sideways scroll, long rows scroll inside their own container.
- Zury look (see `apps/web/src/pages/AllTools.vue`, `pages/special/*`, `apps/web/src/styles/zury.css`): `card`, `card-header`, `card-body`, `btn`, `btn-primary`, `form-control`, `form-select`, `form-check`, `form-label`, `alert`, `badge`, `table card-table`, `list-group`, `nav-tabs`, `progress`, Tabler icons `<i class="ti ti-…">`. No `@wikimedia/codex`.
- Multi-column at ≥1200px (`row` / `col-xl-*`): inputs and options left, results / review / log right. One column on phones, no sideways scroll at 375px.
- Reuse: `PageListPicker` (`components/PageListPicker.vue`, props `wiki`, emits `add`/`replace` with titles) for page lists, `WikiChooser` is already shown by App.vue above tool pages (current target/source in `lib/wikis.ts`: `target`, `source`, `targetWiki`, `sourceWiki`), `DiffTable.vue` for diffs, `LoginCard.vue` when not logged in, `lib/settings.ts` (`useToolSettings`) for remembered options, `api.ts` (`get`, `post`) for calls, `t()` from `lib/i18n.ts`.
- Review before saving: every write shows what will change (diff or a clear before/after table) and needs a click; batch runs have Pause/Stop and a delay between edits (setting, default 5 s).
- No hard-coded wiki or language. Per-wiki settings (template names, rule packs) come from user input kept in localStorage, or from an on-wiki JSON/config page whose title the user gives.

## Checks

- `npx tsc -p packages/core` (build), `npm test -w @wi/core`, `npx tsc -p apps/api --noEmit`, `cd apps/web && npx vue-tsc --noEmit`. Other agents work in parallel; if a failure is only in their files, say so.
- Your sandbox has no internet and cannot reach the dev servers. Do not start servers. Live testing is done by the lead.
- No code comments, no commits, describe things in your own words (no code copied from the original user scripts; they inspire features only).
