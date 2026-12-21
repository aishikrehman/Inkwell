# Spelling & typos (`/tool/typos`)

| Method | Path | Body / query | Answer |
|---|---|---|---|
| GET | `/api/typos/list` | `wiki`, `page?`, `refresh=1?` | `{ wiki, page, revid, rules, skipped[] }` (page `null`: the wiki has no `Project:AutoWikiBrowser/Typos`) |
| GET | `/api/typos/rules` | | `{ localize: [{ id, label, hint }] }` |
| POST | `/api/typos/check` | `{ wiki, title \| text, lists?: [{ wiki, page? }], rules?: "find => replace" lines, ignore?: ["from\u0000to"], fold?: { nukta, aggressive }, localize?: 'all' \| 'none' \| ids }` | `{ title, revid, text, lang, hits[], groups[], localize: { rules[] } \| null, lists[] }` |
| POST | `/api/typos/preview` | `{ wiki, title?, text, plan }` | `{ text, typos, spelling, localized, skipped, counts, diff, summary }` |
| POST | `/api/typos/save` (login) | `{ wiki, title, baseRevid, plan, note? }` | `{ title, revid, nochange, typos, spelling, localized, skipped }` |

`plan = { typos: [{ start, end, from, to }], spelling: [{ forms: [..], to }], localize: [ruleId] }`.

Transform `POST /api/v1/transform/typos`, options: `lists`, `rules`, `ignore` (fix every hit), or `typos` (exact picks), `spelling`, `localize`.

## How it works

- Typo lists are RegExTypoFix pages (`<Typo word find replace/>`); the wiki's own list is found under its project namespace. .NET patterns become JS (Unicode-aware `\b`); rules JS can't run are counted as skipped. Up to 5 lists, plus the user's own rules (kept per wiki in the browser).
- Matches skip templates, link targets, file/category links, URLs, tags, comments and code. Overlapping hits: the first list wins.
- Spelling consistency folds each prose word to a key (Bangla: ী/ি, ূ/ু, ঙ্গ/ংগ, ৎ/ত্‌, joiners, optional য়/য ড়/র and ণ/ন শ/ষ/স জ/য; other scripts: diacritics and hyphens). Words with the same key and different spellings form a group; the user picks a form.
- Bangla localisation (on by default on Bangla wikis) runs the maintainer's rules on prose only: digits, months, AM/PM, units, ordinals, দাঁড়ি, spaces, zero-width junk, NFC, wrong characters. Each rule can be switched off.
- Save re-reads the page, refuses if it changed, applies typos by position (stale ones skipped), then spelling, then localisation, in one edit.
