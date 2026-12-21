# Translating Inkwell

The interface is written in English; every string goes through `t('English text')`. Translations live in `packages/shared/i18n/<lang>.json` as `{ "English text": "translation" }`. Bangla (`bn.json`) is kept by hand, built from `packages/shared/i18n/parts/*.bn.json` with `node scripts/merge-bn.cjs`.

Any `packages/shared/i18n/<lang>.json` is picked up by the web app at build time and shows in the language selector (Display menu); `/api/lang` accepts it too. Right-to-left languages get `dir="rtl"`.

## Files for translatewiki.net

translatewiki.net uses the [banana](https://github.com/wikimedia/banana-i18n) JSON format: one file per language, stable message keys, `$1`-style parameters, and `qqq.json` with documentation for translators.

| File | What it is |
|---|---|
| `i18n/banana/en.json` | Every English message, keyed `toolkit-<slug>-<hash>` (the slug is the first words of the English text, the hash its first six SHA-1 hex digits, so a key changes only when its English text changes). `{name}` placeholders become `$1`, `$2` in order of first use. |
| `i18n/banana/qqq.json` | For each key: the files that use it, whether it comes through a variable or from the server, and what each `$n` stands for. |
| `i18n/banana/<lang>.json` | Translations. `bn.json` is exported from our own Bangla; translatewiki.net writes the others. |
| `i18n/keys.json` | Key → English text, used to map translations back. |

Commands:

- `node scripts/export-banana.cjs` — after changing English strings (or `bn.json`). Collects every `t('…')` literal in `apps/web/src` plus every key of `bn.json`, writes `en.json`, `qqq.json`, `bn.json` and `keys.json`. Fails on a key clash.
- `node scripts/import-banana.cjs [lang …] [--keep-local]` — after translatewiki.net has committed. Writes `packages/shared/i18n/<lang>.json` for each banana file except `en` and `qqq`, turning `$n` back into `{name}`. Existing entries are overwritten unless `--keep-local`; keys no longer in `keys.json` are skipped.

Then rebuild the web app.

Limits: messages have no `{{PLURAL}}` or `{{GENDER}}` (the web translator only fills `{name}`); write English so it reads well for any number, as the rest of the interface does. Strings built at run time (`t(\`…${x}\`)`) are not exported.

## Registering the project (not done yet)

translatewiki.net only takes projects it has approved, and its bot needs to read and write the repository.

1. **Make the code public.** github.com/aishikrehman/Inkwell is private; translatewiki.net works only with public repositories under an OSI-approved licence. Add a `LICENSE` file if there is none.
2. **Commit the banana files** (`node scripts/export-banana.cjs`), with `@metadata.authors` filled in `en.json` and `qqq.json` if wanted.
3. **Ask for the project** on [translatewiki.net/wiki/Translating:New_project](https://translatewiki.net/wiki/Translating:New_project) (log in on translatewiki.net first). Give: project name (Inkwell), a short description and link to the tool, the repository URL, the branch (`main`), the format (banana JSON) and path (`i18n/banana/%CODE%.json`), source language `en`, documentation language `qqq`, a contact, and that existing Bangla translations are in `bn.json`.
4. **Give the bot access.** When the request is accepted, the translatewiki.net staff ask for push access for their GitHub account (or a deploy key) so they can commit translations, usually several times a week. Add it as a collaborator on the repository.
5. **Wait for the setup.** The staff add the project to their configuration and import the existing translations; the project then shows under [Special:Translate](https://translatewiki.net/wiki/Special:Translate).
6. **Keep it in step.** When English strings change, run `export-banana.cjs` and commit; translatewiki.net picks up new and changed messages (a changed English text gets a new key, so its old translations are retired). After their commits, run `import-banana.cjs` and commit the `packages/shared/i18n/<lang>.json` files, or let a CI job do both.

Until step 3 is accepted, translations can still be added by hand: put `i18n/banana/<lang>.json` with keys from `en.json` and run `import-banana.cjs <lang>`.
