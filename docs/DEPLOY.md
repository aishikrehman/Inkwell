# Deploy checklist (Toolforge)

First-time setup and the commands themselves: [README.md](../README.md#deploying-on-toolforge). Tool name below: `toolkit`.

## Before

- [ ] `npm ci` (or `npm install`) is clean and `package-lock.json` is committed
- [ ] `npm run typecheck` passes (shared, db, core built; worker, api with tsc; web with vue-tsc)
- [ ] `npm test` passes (`packages/core`, needs internet: live wikis)
- [ ] `npm run build` passes locally
- [ ] `npm audit --omit=dev` shows nothing high or critical
- [ ] New migrations? List them (`packages/db/prisma/migrations`), check they only add, and take a DB backup first:
      ToolsDB credentials from `/data/project/toolkit/replica.my.cnf` (never printed), tunnel `ssh -N -L 3399:tools.db.svc.wikimedia.cloud:3306 login.toolforge.org`,
      `MYSQL_PWD=… mariadb-dump -h127.0.0.1 -P3399 -u<user> --single-transaction --quick --no-tablespaces --skip-lock-tables <user>__toolkit | gzip > backups/prod-predeploy-<date>.sql.gz`
- [ ] New environment variables are set with `toolforge envvars create …` (compare with `.env.example`)
- [ ] Commit pushed to `main` on the public repository

## Deploy

- [ ] `become toolkit`
- [ ] `toolforge build start <git url> --ref main`
- [ ] `toolforge build list` shows the new build `ok` with an end time (do not restart before)
- [ ] `toolforge webservice buildservice restart` (migrations run on start)
- [ ] `toolforge jobs restart worker`
- [ ] `redis` only when its script or settings changed (restarting drops queued runs)

## After

- [ ] https://toolkit.toolforge.org/ answers 200 with the wiki layout
- [ ] https://toolkit.toolforge.org/tool/linkfixer answers 200 (client route served by the API)
- [ ] https://toolkit.toolforge.org/api/boot answers JSON; logging in returns to the site
- [ ] `toolforge webservice logs`: "Wikimedia ToolKIT API on 0.0.0.0:…; login with OAuth 2.0", migrations applied, no 5xx
- [ ] `toolforge jobs list` shows `worker` (and `redis`) running; `toolforge jobs logs worker` shows no Redis or database errors
- [ ] The new web assets are served (a hashed file name under `/assets/` matches the local build)

## Rollback

- [ ] `toolforge build start <git url> --ref <previous commit>`, wait for `ok`, restart web and worker
- [ ] If a migration must be undone: restore the pre-deploy dump into `<user>__toolkit`, then deploy the matching old commit
