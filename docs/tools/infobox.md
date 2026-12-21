# Infobox filler (`infobox`)

Fills empty or missing infobox parameters from the page's Wikidata item, using a per-wiki mapping: infobox template → { parameter → Wikidata property + format }. Filled parameters are never changed.

## Endpoints

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| GET | `/api/infobox/template` | no | `wiki`, `template`, `suggest=1` (optional) | `{ title, missing, source: 'templatedata'\|'wikitext'\|'none', params: [{ name, label, description, type, aliases, suggestion: { property, format, label, from: 'maps'\|'search' } \| null }] }` |
| GET | `/api/infobox/mapping` | no | `wiki`, `title` (on-wiki JSON page) | `{ title, revid, mapping }` |
| POST | `/api/infobox/propose` | no | `{ wiki, title, mapping }` | `{ title, revid, oldText, status: 'ok'\|'nothing'\|'noinfobox'\|'noitem', qid, template, mapped, changes: [{ param, from, to, property, template, note? }], skipped: [{ param, property, reason, note? }], text }` |
| POST | `/api/infobox/diff` | no | `{ wiki, title, changes: [{ param, to, template? }] }` | `{ title, revid, text, html }` |
| POST | `/api/infobox/save` | yes | `{ wiki, title, baseRevid, qid, changes, note? }` | `{ title, revid, nochange, changes }` |

## Mapping

```json
{
  "Infobox person": {
    "image": "P18:image",
    "birth_date": { "property": "P569", "format": "date", "style": "long" },
    "occupation": { "property": "P106", "format": "item", "max": 3 },
    "height": { "property": "P2048", "format": "quantity" },
    "coordinates": { "property": "P625", "format": "coord", "template": "Coord" }
  }
}
```

A top-level `templates` key around this object is also accepted (for on-wiki JSON pages). A plain string is `P123` or `P123:format`. Formats: `auto` (by the value type), `plain`, `date` (`style`: `long` in the wiki's language, `iso`, `year`), `item` (label in the wiki's language, linked to the local article when there is a sitelink; `link: false` to skip the link), `quantity` (amount + unit label; `unit: false` for the amount only), `image` (file name), `coord` (`{{template|lat|lon}}` or `lat, lon`). `max` takes up to that many best-rank values, joined with commas.

## How it works

1. Top-level templates are read (comments, `<ref>`, `<nowiki>`, `<pre>`, `<math>` are skipped). The first one whose name, or redirect target, matches a mapped template is used.
2. The item comes from `pageprops.wikibase_item`. TemplateData aliases are used so that a parameter already filled under an alias is left alone, and an empty alias is filled in place.
3. Values use best-rank statements; item and unit labels come from Wikidata in the wiki's content language (or the local sitelink). Missing labels are skipped, not guessed.
4. New parameters follow the infobox's own spacing (`| key = value`, aligned `=` columns) and go before the closing `}}`. Top-level pipes in values become `{{!}}`.
5. Saving re-reads the page, refuses if it changed since the check (`baseRevid`), applies only the chosen values (never overwriting) and logs the edit (tool `infobox`). The summary ends with the site tail.

Suggestions: TemplateData `maps` entries whose name contains "wikidata" (either `param → P` or `P → param`), else a Wikidata property search by the parameter's label (or name) in the wiki's language; the format follows the property's datatype.

## Transform

`proposeInfobox(site, title, text, mapping, opts?)` and the pure `fillInfobox(text, proposals)` in `packages/core/src/infobox.ts`.
