# Developing re0 on your own machine

Develop and check a change locally, on the same kinds of database and file store the server runs ([self-hosting.md](self-hosting.md)), then release it ("Releasing", below).

## What runs where

| | Your machine (`docker-compose.yml`) | The server (`deploy/`) |
| --- | --- | --- |
| Database | `re0-dev-pg`: `pgvector/pgvector:pg18`, on `127.0.0.1:5432` | Postgres 18 with pgvector |
| Database driver | `DB_DRIVER=pg` | `DB_DRIVER=pg` |
| Files | `re0-dev-storage`: RustFS 1.0.7, the server's image, on `127.0.0.1:9000`, bucket `re0-files` | RustFS 1.0.7, bucket `re0-files` |
| File driver | `STORAGE_DRIVER=s3` | `STORAGE_DRIVER=s3` |
| Images on pages | `/media/…`, from the bucket through the app | the same |
| Migrations | `npm run db:deploy`, by hand | `npm run db:deploy` in the `migrate` container, by hand |
| Scheduled jobs | `npm run cron:local -- <job>`, by hand | the `cron` container, on `vercel.json`'s schedule |
| Node | 24 | 24.23 (the `Dockerfile`) |
| App | `next dev` | the standalone build, in the `app` container |

Not the same on purpose: locally the app and migrations both connect as `postgres`, where the server uses `re0_app` (rows only) and `re0_owner` (migrations); the local store has no TLS and no Caddy in front; and nothing is scheduled.

## Starting

Docker must be running. Then:

```bash
npm ci
npm run db:up
```

`db:up` makes the store's credentials the first time (random, in `~/.config/re0-dev/storage`, outside the repository; set `RE0_DEV_STORAGE_SECRETS_DIR` to keep them elsewhere), starts `re0-dev-pg` and `re0-dev-storage`, then makes the bucket and its three accounts with the server's own `deploy/storage/setup.sh`. It runs again safely: what exists is kept. `npm run db:down` stops both; the data stays in the `re0-dev-pg` and `re0-dev-storage` volumes. **Never run `docker compose down -v`**: it deletes both volumes.

Point the app at them in `.env.local`:

```bash
DB_DRIVER=pg
DATABASE_URL=postgres://postgres:pw@127.0.0.1:5432/re0
DATABASE_URL_UNPOOLED=postgres://postgres:pw@127.0.0.1:5432/re0
APP_BASE_URL=http://localhost:3000
# AUTH_SECRET, ADMIN_SECRET_KEY and CRON_SECRET: 32 or more random characters each, for this machine only
```

and add the store's settings, with the app account's key, straight into the file:

```bash
npm run storage:env >> .env.local
```

Then `npm run db:deploy` (below) and `npm run dev`. The README lists the other settings; leave out any you don't need, and never copy production's.

The store starts empty. Rows that name files uploaded elsewhere (avatars, covers, post images) then show a missing image; everything else works. Don't copy files from production or from Vercel Blob onto your machine: they include people's identity documents.

## Migrations

```bash
npm run db:deploy
```

This is the command the server's `migrate` container runs: the pending migrations in one transaction, then the search indexes. Back up first:

```bash
docker exec re0-dev-pg pg_dump -U postgres -d re0 | gzip > re0-$(date +%Y%m%d-%H%M%S).sql.gz
```

`npm run db:generate` makes a migration after a change to `db/schema.ts`.

## Scheduled jobs

Nothing calls them locally. Run one against the dev server with the `CRON_SECRET` from `.env.local`:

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

## Releasing

1. **Develop and check locally**, as above: the unit tests (`npm test`), the integration suite on both drivers (`TEST_DATABASE_URL` set to a throwaway database, `--config vitest.pg.config.mts` for `pg`), and the change itself in `next dev`.
2. **Open a pull request to `rebuild`**, the integration branch. CI runs the unit and integration tests. Merge when it passes.
3. **Open a release pull request from `rebuild` to `main`.** Nothing is live until it is merged.
4. **Deploy `main` on the server**, as [self-hosting.md](self-hosting.md) says: build both images at the merged commit; back up the database and the files; run the migrations (`deploy/compose.sh production SETTINGS run --rm migrate npm run db:deploy`); then `deploy/compose.sh production SETTINGS up -d` with the new image tags.
