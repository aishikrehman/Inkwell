# Wikimedia ToolKIT

A companion site for any Wikimedia wiki, laid out like a wiki itself (Vector 2022 look, `/wiki/…` pages, tools under `/tool/…`). Log in with your Wikimedia account and the edits are made under your name.

- **Link Fixer** (`/tool/linkfixer`): rewrites links, categories and templates on a target wiki to the local pages found through a source wiki and Wikidata sitelinks. Single pages in the browser, or long lists as background runs.
- **Importer** (`/tool/importer`): copies a page from a source wiki, optionally machine-translates templates (MinT or Google) with the wikicode protected, saves it and sets the Wikidata sitelink.
- **kitCat**: finds and adds the categories a page should have on the target wiki from the source wiki's categories and Wikidata, creates missing categories and links them to Wikidata.
- **Automatic page lists**: builds page lists of every kind (category members, links, transclusions, prefixes, special pages and more, like Pywikibot's page generators) to feed the tools.
- **On-wiki gadget**: a small script for the wiki that opens the tools for the page being read.

Stack: Vue 3 + Vite (`apps/web`), Fastify API (`apps/api`), BullMQ worker (`apps/worker`), Prisma on MariaDB (`packages/db`), wiki logic in `packages/core`, types and i18n in `packages/shared`. HTTP contract: [docs/API.md](docs/API.md). Deploy checklist: [docs/DEPLOY.md](docs/DEPLOY.md).

## Local development

Needs Node 22 or newer and MariaDB. Run these from your own terminal.

1. `npm install`, then `cp .env.example .env` and fill in `SESSION_SECRET` and an OAuth consumer (see below).
2. Start the database (port 3308, data in `.mariadb/data`, root without password, 127.0.0.1 only):
   `"/c/Program Files/MariaDB 13.1/bin/mariadbd.exe" --defaults-file="D:/@Claude/WikiImporter/.mariadb/my.ini" --console`
3. Build the packages and apply migrations: `npm run build -w @wi/shared -w @wi/db -w @wi/core` and `node packages/db/dist/deploy.js`.
4. Two dev servers:
   - API: `cd apps/api && npx tsx watch src/index.ts` (127.0.0.1:5100)
   - Web: `cd apps/web && npx vite` (127.0.0.1:5000, proxies `/api`, `/login`, `/auth`, `/logout` to the API)
5. Open http://127.0.0.1:5000 (the OAuth consumer calls back there).

Background runs need Redis (`WI_REDIS_URL`) and the worker (`cd apps/worker && npx tsx watch src/index.ts`); without Redis, batches run in the browser.

Scripts at the root: `npm run build` (shared → db → core, then worker, api, web), `npm start` (migrations, then the API serving `apps/web/dist`), `npm run typecheck` (all workspaces, web with vue-tsc), `npm test` (`packages/core` tests, they call live wikis), `npm run db:status`.

## Environment variables

All are listed in [.env.example](.env.example) with their Toolforge values.

| Variable | Use |
|---|---|
| `NODE_ENV` | `production` on Toolforge: listen on 0.0.0.0, serve the built web, secure cookies |
| `PORT` | API port (Toolforge sets it) |
| `DATABASE_URL` | MariaDB URL (local) |
| `WI_DB` | `toolsdb`: build the URL from `TOOL_TOOLSDB_USER` / `TOOL_TOOLSDB_PASSWORD`, database `<user>__toolkit` |
| `SESSION_SECRET` | 32+ random characters; signs sessions and seals stored OAuth tokens |
| `WIKIMEDIA_OAUTH2_CLIENT_ID`, `WIKIMEDIA_OAUTH2_CLIENT_SECRET`, `WIKIMEDIA_OAUTH2_CALLBACK_URL` | OAuth 2 consumer (preferred) |
| `WIKIMEDIA_CONSUMER_KEY`, `WIKIMEDIA_CONSUMER_SECRET`, `WIKIMEDIA_CALLBACK_URL` | OAuth 1.0a consumer (alternative) |
| `WIKIMEDIA_OAUTH_BASE_URL` | OAuth endpoint (default Meta) |
| `WI_REDIS_URL`, `WI_REDIS_PASS`, `WI_REDIS_PREFIX`, `WI_REDIS_MAXMEMORY` | Background runs |
| `WI_CONTACT` | Contact in the User-Agent sent to Wikimedia APIs |
| `WI_API` | Dev only: API address for the Vite proxy |

### OAuth consumer

Propose an OAuth 2 consumer at [Special:OAuthConsumerRegistration/propose/oauth2](https://meta.wikimedia.org/wiki/Special:OAuthConsumerRegistration/propose/oauth2) on Meta:

- Callback URL: `https://<tool>.toolforge.org/auth/callback` (a separate consumer with `http://127.0.0.1:5000/auth/callback` for local work; owner-only consumers are approved at once).
- Not "identity only". Grants: **Basic rights**, **Edit existing pages**, **Create, edit, and move pages**, and the Wikidata sitelink edit (covered by the page edit grants on wikidata.org); optional **High-volume editing** for long Link Fixer runs.
- Put the client id and secret in `WIKIMEDIA_OAUTH2_CLIENT_ID` / `WIKIMEDIA_OAUTH2_CLIENT_SECRET`.

## Deploying on Toolforge

Uses the [build service](https://wikitech.wikimedia.org/wiki/Help:Toolforge/Building_container_images): the Node buildpack runs `npm run build`, `Procfile` defines `web` (`npm start`), `worker` and `redis`, and `project.toml` installs `redis-server`. Examples use the tool name `toolkit`; use yours throughout.

1. **Create the tool** at [toolsadmin.wikimedia.org](https://toolsadmin.wikimedia.org/) (Tools → Create new tool), then `ssh login.toolforge.org` and `become toolkit`.
2. **Database**: ToolsDB credentials are in `~/replica.my.cnf` and are given to containers as `TOOL_TOOLSDB_USER` / `TOOL_TOOLSDB_PASSWORD`. Create the database:
   open `sql tools` and run ``CREATE DATABASE `s12345__toolkit`;`` with the user name from `~/replica.my.cnf` in place of `s12345`. Migrations run on every web start.
3. **OAuth consumer** for `https://toolkit.toolforge.org/auth/callback` (see above), wait for approval.
4. **Environment variables** (secrets are typed in, never committed):
   ```sh
   toolforge envvars create NODE_ENV production
   toolforge envvars create WI_DB toolsdb
   toolforge envvars create SESSION_SECRET            # paste 48+ random characters
   toolforge envvars create WIKIMEDIA_OAUTH2_CLIENT_ID
   toolforge envvars create WIKIMEDIA_OAUTH2_CLIENT_SECRET
   toolforge envvars create WIKIMEDIA_OAUTH2_CALLBACK_URL https://toolkit.toolforge.org/auth/callback
   toolforge envvars create WI_CONTACT https://toolkit.toolforge.org
   toolforge envvars create WI_REDIS_PASS "$(openssl rand -hex 24)"
   toolforge envvars create WI_REDIS_URL redis://redis:6379
   ```
5. **Build the image** from the public repository: `toolforge build start <git url> --ref main`, then wait until `toolforge build list` shows the build `ok` with an end time (the log stream of `build start` can end early).
6. **Redis** (own instance: the shared Toolforge Redis evicts keys, BullMQ needs `noeviction`):
   `toolforge jobs run redis --image tool-toolkit/tool-toolkit:latest --command redis --continuous --port 6379 --mem 512Mi`
   `scripts/redis.sh` reads the password from `WI_REDIS_PASS`, sets `maxmemory-policy noeviction` and keeps no data on disk (queued runs are lost on restart).
7. **Web service**: `toolforge webservice buildservice start --mount=none`
8. **Worker**: `toolforge jobs run worker --image tool-toolkit/tool-toolkit:latest --command worker --continuous`
9. Check: https://toolkit.toolforge.org/, `/tool/linkfixer`, `/api/boot`, `toolforge webservice logs`, `toolforge jobs logs worker` (see [docs/DEPLOY.md](docs/DEPLOY.md)).

### Updating

```sh
toolforge build start <git url> --ref main
toolforge build list                      # wait for the new build: ok, with an end time
toolforge webservice buildservice restart
toolforge jobs restart worker
```

Restarting before the build is `ok` brings the pods back on the old image; restart again once it is. For about a minute after a restart the old web pod may still answer beside the new one. Restart `redis` only when needed: it drops queued and running background runs.

Changed envvars take effect after a restart of the web service and jobs.

### Rollback

- Code: `toolforge build start <git url> --ref <previous commit or tag>`, wait for `ok`, restart web and worker.
- Database: migrations only add; when one must be undone, restore the dump taken before the deploy (see docs/DEPLOY.md) and roll the code back with it.
- Background runs off: `toolforge envvars delete WI_REDIS_URL`, restart web and worker (batches then run in the browser); `toolforge jobs delete worker redis`.

## Licence

No licence file has been chosen yet; that decision is the maintainer's.

- The project's own code is the maintainer's to license (`package.json` currently says MIT).
- `apps/web/src/vector.css` contains rules ported from the Vector skin for MediaWiki, licensed **GPL-2.0-or-later** (details in [apps/web/src/VECTOR-NOTICE.md](apps/web/src/VECTOR-NOTICE.md)). Those parts stay under the GPL whatever the rest uses.
- Recommendation: license the whole project as **GPL-2.0-or-later**, which matches the ported Vector code (and MediaWiki), and keeps the built web bundle under one licence (Toolforge needs an OSI-approved licence either way). If MIT is kept for the rest, keep the GPL notice with `vector.css` and its bundled output.

## Credits

By Aishik Rehman. Replaces the user scripts [WikiImporter.js](https://bn.wikipedia.org/wiki/ব্যবহারকারী:Aishik_Rehman/scripts/WikiImporter.js) on the Bengali Wikipedia and catSyncer.js on Meta-Wiki. Page chrome follows MediaWiki's Vector skin; UI components from Wikimedia Codex. Data from Wikidata and the Wikimedia wikis; machine translation by MinT.
