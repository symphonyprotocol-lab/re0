# Developing re0 on your own machine

Develop and test a change on your own machine, on the same kinds of database and file store the server runs ([self-hosting.md](self-hosting.md)), then release it ("Releasing", below).

## What runs where

| | Your machine (`docker-compose.yml`) | The server (`deploy/`) |
| --- | --- | --- |
| Database | `re0-dev-pg`: `pgvector/pgvector:pg18`, on `127.0.0.1:5432` | Postgres 18 with pgvector |
| Database driver | `DB_DRIVER=pg` | `DB_DRIVER=pg` |
| Files | `re0-dev-storage`: RustFS 1.0.7, the server's image, on `127.0.0.1:9000`, bucket `re0-files` | RustFS 1.0.7, bucket `re0-files` |
| File driver | `STORAGE_DRIVER=s3` | `STORAGE_DRIVER=s3` |
| Images on pages | `/media/…`, from the bucket through the app | the same |
| Migrations | `npm run db:migrate` (a backup, then `db:deploy`'s code), by hand | `npm run db:deploy` in the `migrate` container, by hand |
| Scheduled jobs | `npm run cron:local -- <job>`, by hand | the `cron` container, on `vercel.json`'s schedule |
| Node | 24 | 24.23 (the `Dockerfile`) |
| App | `npm run dev` (`next dev`, with the network guard) | the standalone build, in the `app` container |

Not the same on purpose: locally the app and migrations both connect as `postgres`, where the server uses `re0_app` (rows only) and `re0_owner` (migrations); the local store has no TLS and no Caddy in front; and nothing is scheduled.

## Starting

Docker must be running. Then:

```bash
npm ci
npm run db:up
```

`db:up` makes the store's credentials the first time (random, in `~/.config/re0-dev/storage`, outside the repository; set `RE0_DEV_STORAGE_SECRETS_DIR` to keep them elsewhere), starts `re0-dev-pg` and `re0-dev-storage`, then makes the bucket and its three accounts with the server's own `deploy/storage/setup.sh`. It also makes a second bucket, `re0-test`, with an account that can reach only that one, for the tests (below). It runs again safely: what exists is kept. `npm run db:down` stops both; the data stays in the `re0-dev-pg` and `re0-dev-storage` volumes. **Never run `docker compose down -v`**: it deletes both volumes.

Then:

```bash
npm run db:migrate
npm run dev
```

`npm run dev` needs no `.env.local`: it gives the app `DB_DRIVER=pg`, the local database, `STORAGE_DRIVER=s3` and the store's settings (what `npm run storage:env` prints, with the app account's key read from its file), its own local secrets, and nothing that reaches a service outside this computer. It reads no `.env*` file, also when one is there. The README ("Running it") says what it checks and keeps out. Never copy production's settings onto your machine.

The store starts empty. Rows that name files uploaded elsewhere (avatars, covers, post images) then show a missing image; everything else works. Don't copy files from production or from Vercel Blob onto your machine: they include people's identity documents.

## Migrations

```bash
npm run db:migrate
```

It backs up the local database first (in `~/.re0-dev/backups`), checks the backup, then runs `npm run db:deploy`'s own code, the command the server's `migrate` container runs: the pending migrations in one transaction, then the search indexes. It stops before the backup if `db:deploy` would do anything else, and says so. The README ("Local migrations") has the details. Don't run `npm run db:deploy` itself here: it reads `.env*` files and makes no backup.

`npm run db:generate` makes a migration after a change to `db/schema.ts`.

## Scheduled jobs

Nothing calls them locally, and `npm run dev` sets no `CRON_SECRET`, so the routes stay shut there. Against a server started another way, with its own `CRON_SECRET`:

```bash
npm run cron:local -- posts
```

The name is the last part of the path in `vercel.json`'s `crons` (`/api/cron/<name>`). `BASE=http://localhost:3060 npm run cron:local -- rank` calls a server on another port.

## The Neon driver

Production no longer uses it, but the app keeps it (`DB_DRIVER` unset), and CI runs the whole suite on it as well as on `pg`. It reaches a plain Postgres only through `tests/fixtures/wsproxy.mjs`, which you start yourself when you need it:

```bash
WSPROXY_PORT=5433 WSPROXY_TARGET=127.0.0.1:5432 node tests/fixtures/wsproxy.mjs
```

with `DATABASE_WS_PROXY=127.0.0.1:5433/v2` and no `DB_DRIVER`.

## Tests

A change is ready to release when all of these pass on your machine:

1. `npm run typecheck`
2. the unit tests: `npm test`
3. the whole integration suite on the `pg` driver, against `re0-dev`, in a database made for the run and dropped after it: `./scripts/test-integration.sh` (the README says how it works). It uses `vitest.pg.config.mts`; `RE0_TEST_DRIVER=neon ./scripts/test-integration.sh` runs the suite on Neon's driver, through a proxy it starts for the run. Never point `TEST_DATABASE_URL` at `re0`: the tests write, and they accept only the databases the script makes.

The integration suite includes `tests/integration/storage-s3.test.ts`, which runs the `s3` driver, the upload route and `/media` against `re0-dev-storage`. It uses only the `re0-test` bucket and its account, never `re0-files`, and deletes what it wrote. `./scripts/test-integration.sh` sets these for it, from the tests' account (`scripts/dev-storage.sh`). Run otherwise, it runs when they are set, and skips otherwise:

```bash
TEST_S3_ENDPOINT=http://127.0.0.1:9000
TEST_S3_BUCKET=re0-test
TEST_S3_ACCESS_KEY_ID=      # from ~/.config/re0-dev/storage/TEST_ACCESS_KEY
TEST_S3_SECRET_ACCESS_KEY=  # from ~/.config/re0-dev/storage/TEST_SECRET_KEY
```

Read the two keys from their files into the environment (`export TEST_S3_ACCESS_KEY_ID="$(cat …)"`), not onto a command line. CI starts the same store and runs the suite on both drivers, so the S3 tests run there too.

## Releasing

1. **Develop on your machine**, against `re0-dev` (above).
2. **Pass the tests on your machine** (above): typecheck, unit, and the whole integration suite on `pg`, the S3 tests included.
3. **Open a pull request to `rebuild`**, the integration branch. CI runs the same tests. Merge when they pass.
4. **Open a release pull request from `rebuild` to `main`.** Nothing is live until it is merged.
5. **Deploy `main` on the server**, as [self-hosting.md](self-hosting.md) says: build both images at the merged commit; back up the database and the files; run the migrations (`deploy/compose.sh production SETTINGS run --rm migrate npm run db:deploy`); then `deploy/compose.sh production SETTINGS up -d` with the new image tags.
