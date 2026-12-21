# Lexeme & Wiktionary lab — `/tool/lexemes`

Core in `packages/core/src/lexemes.ts`. Wikidata writes go through `wbeditentity` (new lexeme), `wbladdform`, `wbladdsense`, each after an on-page review card. The entry layout is kept per wiki in the browser (`wi-lexemes:pattern:<wiki>`) or loaded from any page of the wiki (e.g. a preload page). Placeholders: entry `{lemma} {language} {languageId} {category} {categoryId} {senses} {forms} {lexeme} {langcode}`, sense `{gloss} {n}`, form `{form} {features}`.

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| GET | /api/lexemes/search | – | `?q&lang&type=lexeme\|item` | `{hits: [{id, label, description}]}` |
| GET | /api/lexemes/get | – | `?id=L…&lang` | `{id, revid, lemmas, language, category, forms, senses, labels}` |
| POST | /api/lexemes/same | – | `{lemma, lemmaLang, language, category}` | `{hits}` lexemes with the same lemma |
| POST | /api/lexemes/create | yes | `{lemma, lemmaLang, language, category, uiLang?, note?}` | `{id, revid}` |
| POST | /api/lexemes/form | yes | `{id, lang, value, features: Q[], baserevid?}` | `{id, revid}` |
| POST | /api/lexemes/sense | yes | `{id, lang, value, baserevid?}` | `{id, revid}` |
| GET | /api/lexemes/pattern | – | `?wiki&title` | `{title, text}` |
| POST | /api/lexemes/entry | – | `{wiki, id, lang?, pattern?, title?}` | `{title, exists, revid, before, after, entry, diff, lexeme}` (new section appended to an existing page) |
| POST | /api/lexemes/save | yes | `{wiki, title, text, baseRevid?, lexeme, note?}` | `{title, revid, nochange}` (`createonly` when there was no page) |

All writes are logged in My edits (tool `lexemes`; Wikidata ones as `wikidatawiki`).
