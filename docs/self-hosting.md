# Running re0 on your own server

The files in `deploy/` and the `Dockerfile` run re0 with Docker Compose on one amd64 machine: Caddy, the app and a small scheduler, with Postgres 18 (pgvector) and an S3-compatible store (RustFS) for files.

- **Production** uses a Postgres and an S3 store that **already exist and already hold the data**, in a Compose project of their own. It joins their networks and never makes, changes, empties or removes them or their volumes.
- **Test** has an empty Postgres and store of its own, for made-up data only.

## What isn't included

- **Backups.** Back up the database and the files on another machine, and test a restore, before going live.
- **Vercel's traffic numbers.** `/api/cron/crawler-traffic` reads Vercel's own logs, which no longer exist off Vercel, so it finds nothing.

## Production on existing data, step by step

The database holds every table the migrations make (`re0_owner` owns them), and the bucket holds the files. In this order:

1. **Build both images** on the server (see "Images"), tagged with the commit.
2. **Write the secrets** (see "Settings and secrets"): the `app`, `cron` and `migrate` directories, and the encryption key's own file.
3. **Give the site's account its rights**, once, and again whenever you like (it only grants): run `deploy/database/app-grants.sql` as the superuser in the site's database, in the existing Postgres container. It prints how many tables and sequences `re0_app` still lacks rights on; both must be 0.
4. **Check the encryption key**, without starting the site: `deploy/compose.sh production SETTINGS run --rm --no-deps app check-key`. It prints one line: `key: correct`, `key: wrong` or `key: no ciphertext`. Don't go on unless it says `correct`.
5. **Check the migrations:** `deploy/compose.sh production SETTINGS run --rm migrate npm run db:deploy`. On data that is already up to date, it applies nothing.
6. **Create Caddy's certificate volume** once: `docker volume create re0-production-caddy-data`.
7. **Start:** `deploy/compose.sh production SETTINGS up -d`. The app checks the key again before it starts (below), then Caddy and the scheduler start once the app is healthy.

Settings (the settings file, not secrets): `RE0_APP_IMAGE`, `RE0_MIGRATE_IMAGE`, `RE0_PRODUCTION_SECRETS_DIR`, `RE0_PRODUCTION_ENCRYPTION_KEY_FILE`, `RE0_PRODUCTION_HOST`, `RE0_PRODUCTION_DB_NETWORK`, `RE0_PRODUCTION_STORAGE_NETWORK`, `PADDLE_ENVIRONMENT`, and optionally `RE0_NOINDEX`, `INDEXNOW_KEY` and `RE0_WWW_REDIRECT` (see below), `RE0_S3_BUCKET` (default `re0-files`), `RE0_S3_REGION` (default `us-east-1`), `RE0_S3_ENDPOINT` (default `http://storage:9000`) and the app's own non-secret settings listed under `app` in `deploy/compose.yaml`.

Secrets, one file each:

| Directory | Required | Optional |
| --- | --- | --- |
| `app` | `DATABASE_URL` (as `re0_app`), `SESSION_SIGNING_SECRET`, `CRON_SECRET`, `AI_GATEWAY_API_KEY`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | `GOOGLE_OAUTH_CLIENT_SECRET`, `GITHUB_OAUTH_CLIENT_SECRET`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_READ_TOKEN`, `FIRECRAWL_API_KEY`, `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET`, and the other model keys in `deploy/docker/entrypoint.mjs` |
| `cron` | `CRON_SECRET` (the same value as the app's) | |
| `migrate` | `DATABASE_URL_UNPOOLED` (as `re0_owner`) | |
| the key's own file | `CREDENTIAL_ENCRYPTION_KEY`: the key the existing data was sealed with | |

The entrypoint requires only `DATABASE_URL` and `SESSION_SIGNING_SECRET` in `app`; the others in the first column are what production needs to work fully: without `CRON_SECRET` no scheduled job runs, without `AI_GATEWAY_API_KEY` no AI call works (there is no Vercel sign-in off Vercel), and without the S3 keys no file can be read.

## Scheduled jobs

The `cron` service runs the app image's `cron` command. It reads the jobs from `vercel.json` (copied into the image, so that file stays the one list) and calls each `/api/cron/*` path on its schedule, in UTC, as Vercel did: `GET` with `Authorization: Bearer $CRON_SECRET`, straight to the app, not through Caddy. A job whose last call hasn't answered yet is skipped for that minute. Minutes when the scheduler isn't running aren't made up for. Its log has one line per call: the path, the status and how long it took.

## Images

Build from a clean copy of one exact commit, not from a working folder. `.dockerignore` lists what a build may use, then leaves out common kinds of environment files, keys, notes and data exports. It can't recognise every one, so files that aren't in the commit must not be there at all. From a clone of the repository, with the full commit ID and a new folder:

```bash
mkdir /path/to/new-folder
```

```bash
git archive --format=tar FULL_COMMIT_ID | tar -x -C /path/to/new-folder
```

In that folder, build both images, on an amd64 machine or with `--platform linux/amd64`:

```bash
docker build --platform linux/amd64 --target app -t re0-app:COMMIT .
```

```bash
docker build --platform linux/amd64 --target migrate -t re0-migrate:COMMIT .
```

- A build takes no secrets or build arguments. It needs the npm registry and Google Fonts, but no database.
- `RE0_STANDALONE=1`, set only in the `Dockerfile`, makes `next.config.mjs` produce the standalone server. Response headers from `next.config.mjs` are fixed at build time, so changing `CSP_REPORT_ONLY` for them needs a new build. Pages read it when they're requested, but Compose doesn't pass it on.
- `APP_BASE_URL` and `RE0_ENV` are read when the app runs, so test and production can use the same image.
- Each build contains keys that Next generates for itself, so keep the images private. Production takes a tag (a new one for each build) or a digest.
- The app image also runs `cron` and `check-key`, and carries a copy of `vercel.json` for the jobs.

The app runs as user 10001 on a read-only file system. Only `/tmp` and Next's cache folder can be written, and both are lost on restart. Refreshed pages are kept in memory. No page uses `next/image`, so the image's `/_next/image` is a 404.

## Settings and secrets

Copy `deploy/test.env.example` or `deploy/production.env.example` to a place outside the repository. These files hold settings, never secrets.

Secrets are files: **one value per file, with the file named after the variable**. Each container gets only its own directory:

| Directory | Owner | Files |
| --- | --- | --- |
| `app` | 10001 | Required: `DATABASE_URL`, `SESSION_SIGNING_SECRET`. The optional ones are listed in `deploy/docker/entrypoint.mjs`, among them `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` (the store's `APP` account) |
| `cron` | 10001 | `CRON_SECRET` |
| `migrate` | 10001 | `DATABASE_URL_UNPOOLED` |
| `postgres` (test only) | 999 | `SUPERUSER_PASSWORD`, `OWNER_PASSWORD`, `APP_PASSWORD` |
| `storage` (test only) | 10001 | `ROOT_ACCESS_KEY`, `ROOT_SECRET_KEY` |
| `caddy` (test only) | 0 | `SIGN_IN`: one `name bcrypt-hash` per line, from `caddy hash-password` |
| `storage-setup` (its own setting, only for that step) | 10001 | The two `storage` files, and `ACCESS_KEY` and `SECRET_KEY` files that start with `APP_`, `COPY_` and `BACKUP_` |

The encryption key isn't in any of these directories. It's a file of its own, owned by 10001 and named by a separate setting.

Docker keeps the owner and mode of these files. Make the directory above them `root:root 0700`. Give each directory below it to the numeric user in the table with mode 0500, and its files mode 0400.

**Write every file without a line break at the end** (for example with `printf %s`). The app, migration and storage containers trim nothing: they refuse what they can't pass on exactly. Apart from the two keys below, the app and migration secrets can't have a line break anywhere or a space at either end. Storage credentials may contain only letters, digits, `_` and `-`.

Postgres passwords may contain only printable ASCII characters, with no line break. The Postgres image reads `SUPERUSER_PASSWORD` itself, before anything here runs, and removes line breaks at its end. The setup script can't prevent that. It refuses the file afterwards, so the database never becomes healthy with a password that differs from its file.

Database addresses, with the password percent-encoded:

```text
DATABASE_URL           postgres://re0_app:fake-password@postgres:5432/re0?sslmode=disable
DATABASE_URL_UNPOOLED  postgres://re0_owner:fake-password@postgres:5432/re0?sslmode=disable
```

There's no TLS on that connection because it stays on a private Docker network. The entrypoint refuses any host except `postgres`. The address must include the user, password and database. `sslmode` is the only query setting allowed, and only once, because some database drivers let settings such as `host` replace the host in the address.

### The encryption key

`CREDENTIAL_ENCRYPTION_KEY` must be the key the existing data was encrypted with. With another key the app treats what it can't open as missing, and **removes GitHub connections it can't open**.

- **The app checks it before it starts** (`deploy/docker/key-check.mjs`): it opens one stored value of each kind that has one (model and Firecrawl keys, redeem codes, administrators' TOTP secrets, GitHub tokens), with the key the app would use. The server starts only if every one opens, or if there is nothing sealed yet. Otherwise the container stops with `key: wrong`, or because the database couldn't be read.
- **The same check on its own:** `deploy/compose.sh production SETTINGS run --rm --no-deps app check-key`. It prints only `key: correct` (exit 0), `key: wrong` (1) or `key: no ciphertext` (2); 3 means it couldn't read the database. It never prints a key or a value, and never starts the site.
- **You supply the file.** Set `RE0_PRODUCTION_ENCRYPTION_KEY_FILE` or `RE0_TEST_ENCRYPTION_KEY_FILE` to it. Compose refuses to start without the setting, Docker is told not to create a missing file, and the entrypoint refuses a missing file or a key under 32 characters. Nothing here generates or replaces a key, or falls back to another one.
- **It's passed on byte for byte,** including spaces and newlines. The entrypoint sets the variable itself, because a shell would drop newlines at the end, then checks that the value matches the file. It refuses a file it can't pass on exactly (a NUL, or bytes that aren't UTF-8), and one that contains only spaces or line breaks. A line break that an editor adds at the end would become part of the key.
- **There is only one name.** The app also knows this key as `ADMIN_SECRET_KEY`, and that name wins. The entrypoint refuses `ADMIN_SECRET_KEY` even when it's empty or holds the same value, so two keys can never be set.

`SESSION_SIGNING_SECRET` follows the same rules for exact bytes and length. Keep today's value for existing data, or everyone is signed out. Its other name, `AUTH_SECRET`, is refused in the same way. It's in the `app` directory.

A test deployment uses made-up values of its own for both, and both must start with `fake-test-only-`. The entrypoint refuses any other values in test, and refuses these in production.

The container doesn't start if a required secret is missing, a file has an unexpected name, a secret is passed as an environment variable, or any `VERCEL*` variable is set. `PADDLE_ENVIRONMENT` must be exactly `production` or `sandbox`. Error messages never include values.

**AI Gateway:** without `AI_GATEWAY_API_KEY` (or another provider's address and key), the Gateway would look for a Vercel sign-in. The entrypoint refuses Vercel tokens and linked Vercel projects, and gives the app no home directory where the Vercel CLI could have saved a sign-in. So calls to the Gateway without a key fail.

## Starting

Always use `deploy/compose.sh`. It picks the right files and project name, ignores conflicting settings in your shell, and uses only this machine's own Docker server (`unix:///var/run/docker.sock`), which it names before each command. **It checks these before Docker runs, and calling Docker directly skips them all:**
- The command must come first. Options before it, such as `-p`, `-f`, `--env-file` or `--profile`, are refused.
- `DOCKER_HOST`, `DOCKER_CONTEXT` and Docker's TLS settings are refused, not just ignored. The settings file can't set anything that starts with `COMPOSE_` or `DOCKER_`.
- In production, `RE0_APP_IMAGE` and `RE0_MIGRATE_IMAGE` must each be set once, as `name:tag` or `name@sha256:` and 64 hex characters. Compose can't check that itself.
- In production, commands that name `postgres`, `storage` or `storage-setup` are refused: production has none of its own.

```bash
deploy/compose.sh test /path/to/test.env config --quiet
```

```bash
deploy/compose.sh test /path/to/test.env up -d postgres
```

Check that Postgres is healthy, then run the migrations (below). Only then start the rest:

```bash
deploy/compose.sh test /path/to/test.env up -d
```

| | Test | Production |
| --- | --- | --- |
| Project and volumes | `re0-test…` | `re0-production…` |
| Secrets settings | `RE0_TEST_SECRETS_DIR`, `RE0_TEST_ENCRYPTION_KEY_FILE` | `RE0_PRODUCTION_SECRETS_DIR`, `RE0_PRODUCTION_ENCRYPTION_KEY_FILE` |
| Listens on | `127.0.0.1` only | ports 80 and 443, IPv4 |
| Certificate | made by Caddy itself | requested for `RE0_PRODUCTION_HOST` as soon as Caddy starts |
| Sign-in, `noindex` | always | no |
| HSTS | removed, because for `localhost` it would affect every other site on this computer | sent by the app |
| Paddle | always the sandbox | `PADDLE_ENVIRONMENT`: exactly `production` or `sandbox` |
| Search engines | kept out (`noindex` header, `robots.txt`) | allowed; `RE0_NOINDEX=1` keeps them out, for a host that isn't the real site |
| `www.` name | none | none; `RE0_WWW_REDIRECT=1` sends it on to the host with a 308 |
| Database and files | its own, empty, in this project | the existing ones, on `RE0_PRODUCTION_DB_NETWORK` and `RE0_PRODUCTION_STORAGE_NETWORK` |
| `storage-setup` secrets | `RE0_TEST_STORAGE_SETUP_SECRETS_DIR` | none: the existing store's bucket and accounts are already made |

**Create production's volume for Caddy's certificates by hand, once.** Compose can't create or delete it, not even with `down -v`:

```bash
docker volume create re0-production-caddy-data
```

**Never run `docker volume rm` or `docker volume prune` on this server**: they would also delete the existing database's and store's volumes when nothing is using them. The test volumes are ordinary ones, so `down -v` deletes them, including Caddy's certificates.

Test and production share no database, secrets directory or network. Don't point test's settings at production's files. The entrypoint refuses keys without the test prefix, but it can't recognise every other secret. The test site's sign-in uses the `Authorization` header, so API keys, including those for MCP, can't be used through it.

### Migrations

Nothing runs migrations automatically. The `migrate` service has its own profile and no default command, so without a command it stops. Back up first, then run the command chosen for that release by hand:

```bash
deploy/compose.sh test /path/to/test.env run --rm migrate COMMAND
```

Postgres being healthy, or `/api/readyz` returning 200, doesn't mean the migrations have run.

### Postgres's first start

On an empty volume, the setup script `deploy/postgres/10-accounts.sh` checks the three password files. In one transaction, it then creates `re0_owner` (for migrations) and `re0_app` (which can only read and write rows), adds the extensions and sets the permissions. Last, it adds a marker: a comment on the database. The health check needs that exact marker, so checking that the accounts exist isn't enough.

**The Postgres image runs the script only on an empty volume. If the script fails, it isn't run again when the container restarts, even though the server starts.** Without the marker, the database never becomes healthy and the app doesn't start. Never delete or empty a volume automatically. To recover:
1. Stop Postgres, and don't start anything else. Read its log to find out what failed, then fix that.
2. **If the volume has ever held data, or you aren't sure, keep it** and don't reuse or empty it. Back it up and restore it somewhere separate to check it. With someone else, review each change needed to finish the setup by hand. Check the accounts and permissions, then add the marker last.
3. Only a new volume that has never held data may be replaced, by someone who has checked its exact name and that it's empty. Use a volume with a new name if you can.

The default permissions cover tables that `re0_owner` creates in `public`. After a restore, check the permissions on existing tables and in other schemas, who owns them, and each account's access to other databases.

### Restoring data

Real data needs its own approval first (see "The encryption key"). Then:
1. Stop Caddy, then the app, and check that both have stopped.
2. Start only Postgres, and restore the data. If the restore keeps the marker, check it and the permissions anyway. If not, set the marker only after you've checked the restored accounts, owners and permissions.
3. Check the encryption key offline against the restored data, **without starting the app**.
4. Get separate approval before starting the app.

### Storage

The app keeps files in the store with `STORAGE_DRIVER=s3` (`docs/storage.md`): it reads, writes and deletes there with the `APP` account. Browsers upload through the app (`/api/storage/upload`, with a ticket for one file), and administrators' links to identity images go through the app too (`/api/storage/file`), so the store itself is never reachable from outside.

The test deployment's store: the files are pinned to RustFS 1.0.7 (Apache-2.0) for now, by its linux/amd64 digest. It's one server with one volume, running as user 10001. **You can't expand the volume in place:** to grow, copy the files to a new one. Docker gives a new, empty volume the image's owner for `/data`. A restored or copied volume must belong to 10001:10001.

`deploy/storage/start.sh` checks the credentials before RustFS starts, because RustFS itself only warns about missing or default ones. It refuses:
- a missing, empty or linked file
- a value that contains a default such as `rustfsadmin`
- an access key under 16 characters or a secret key under 32
- either value over 128 characters, or the same value for both

RustFS then starts with only the settings in that file, and nothing else from the container's environment. They were checked against the 1.0.7 source, so **check them again before changing the version**:
- **Off:** the console, update check, FTP, FTPS, SFTP, WebDAV, key service, notifications, audit and telemetry exports.
- **Outside connections:** the update check is the only one found in the source that starts without further settings. Its diagnostic reports need settings that aren't there. This hasn't been checked while running, but the storage network has no route out.
- **Listens on:** port 9000 only, for the S3 API. RustFS's admin API uses that port too and needs the root account or an account with admin rights. Nothing is published.
- **Health check:** `/health/ready`.

**Object names:** RustFS 1.0.7 refuses a name with an empty, `.` or `..` part, or with most control characters. It also refuses a name over 1,024 bytes, or one with a part over 255 bytes (slightly less for a folder), and reserves names that end in `__XLDIR__`. Check existing names before moving any files, and don't rename files just to make them fit.

`deploy/compose.sh test /path/to/test.env storage-setup` starts the test store if needed. It creates a private bucket, `re0-files`, and three accounts that can use only that bucket. Their policies also stop them from creating temporary logins, so no session can outlast its account:

| Account | Can |
| --- | --- |
| `APP` | list, read, write and delete |
| `COPY` | list, read and write, for moving files in; disable it afterwards. **Writing can replace a file**, and there are no older versions, so the copy tool must refuse to overwrite a file whose content is different |
| `BACKUP` | list and read, except identity images under `kyc/`: reading them is refused (403), so a file backup leaves them out. They're still listed, so tell the backup tool to skip `kyc/` too, or it reports an error for each one |

- **Running it again is safe:** it keeps the bucket, and sets each account's secret and policy again. If you change an access key, the old account stays, so remove it yourself.
- **Deleted files are gone:** it doesn't turn on versioning, Object Lock or lifecycle rules.
- **The client:** it uses `rc`, which comes in the same image. The script follows the rc 0.1.38 source. The image build takes the newest `rc` unless told otherwise, so check `rc --version` in the image first. **The script hasn't been run against a server.**
- **Secrets:** `rc` can only create an account with the secret on its command line. The script uses a random one that it doesn't keep, and gives the account no permissions yet. It then sets the real secret from its file, and attaches the policy last.
- **Afterwards:** delete the `storage-setup` secrets directory, but keep a safe copy of the secrets you still need.

## Networks and Caddy

- **Ports:** only Caddy publishes any. **Docker's published ports can bypass ufw**, so check which ports are open from another machine. The app, Postgres and RustFS publish none. The database and storage networks have no route out. The app can reach the internet through the network it shares with Caddy.
- **Hosts:** only the configured host is served. If a CDN or another proxy goes in front of Caddy, list it as a trusted proxy first. Otherwise every visitor seems to come from the proxy's address, and shares its rate limits.
- **Visitor address:** Caddy replaces `X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Host` and `X-Forwarded-Proto` with values from the real connection, and drops similar headers. Don't add an IPv6 DNS record until you've checked what address IPv6 visitors get.
- **Requests and streams:** request bodies can be up to 5 MB, except uploads to `/api/storage/upload` (110 MB), whose real limit is each ticket's. Streams aren't buffered. Caddy waits up to 15 minutes 30 seconds for the first byte, so a request can take up to 900 seconds. Between two bytes it waits up to 17 minutes. On a reused connection, idle time can count towards those 17 minutes, so that limit must be longer than the first by more than the 60 seconds Caddy keeps an idle connection. If it were shorter, a request that's safe to repeat could reach the app twice.
- **Logs:** they contain no headers or query strings. Share links and file names are removed, and an address is cut at its first percent-encoded character. So addresses with Chinese names, for example, are cut short. Visitors' IP addresses stay in them. Each container keeps at most 50 MB of logs.
- **Security headers:** they still come from the app. The test site adds `X-Robots-Tag` and removes HSTS.

## Health checks

| Path | Checks | Result |
| --- | --- | --- |
| `/api/livez` | that the app answers, and nothing else | 200 |
| `/api/readyz` | a database connection and one `select 1`, for up to 2 seconds. It doesn't check the migrations | 200, or 503 without a reason |

Without `RE0_ENV`, on Vercel or during local development, both return 404 straight away.

`/api/readyz` uses the app's own database connections. It reuses each result for 5 seconds and never runs two checks at once, so calling it often doesn't put more load on the database. It doesn't join the pool's queue: if no connection or place in the pool is free within the 2 seconds, the answer is 503. If a query takes too long, its connection is closed. No new check starts until the old one has ended, so checks never use more than one connection at a time. If a connection never opens, only the database driver's own timeout can end the check, so that timeout must be set. Neither path writes anything, calls another service or can be cached. Their answers don't include addresses, versions, settings or errors. They're safe for anyone to call, and Caddy answers 404 for both anyway. An unhealthy container isn't restarted, because that wouldn't fix the database.

## Stopping

To stop the site for planned maintenance, stop the services in this order. Wait for each one to finish before you stop the next:
1. **Caddy** stops taking new requests, and gives open ones up to 16 minutes. Docker waits 17 minutes before killing it. That's enough for one 900-second request.
2. **The app** gets up to 17 minutes to finish its requests and background work. **Nothing limits how long background work can run,** so some can still be cut off.
3. **Postgres** gets 5 minutes.

`compose.sh … stop` and `down` follow this order. **If Docker or the whole server shuts down, the order and times may not apply:** systemd may allow much less time. Stop the services yourself first.

## Updating the app

Never replace the app with `compose.sh … up -d app` or `restart app`: they stop the running app before the new one starts, and every visitor gets an error until it does. Use `deploy/rollout.sh production SETTINGS` instead, after setting the new image in the settings file. It also replaces the scheduler, which runs the same image:

1. A new app container starts beside the old one. Caddy looks up `app` in Docker's DNS every second, so it sends requests to both.
2. Once Docker reports the new app healthy, the scheduler is replaced.
3. The old app gets SIGTERM and closes its port. Caddy and the scheduler retry a refused connection on the other app (Caddy for up to 30 seconds), so nobody notices. From then on, each answer the old app sends closes its connection (`deploy/docker/drain.mjs`). Its open requests get up to 17 minutes to finish. The script waits for them, then removes the old app.

If the new app isn't healthy within 5 minutes, the script removes it and exits with 1; the old app goes on serving. Run one rollout at a time. For a short while, the two apps together use up to twice the app's memory and CPU limit.

Caddy has no admin API. To load changed Caddy files without dropping connections, run `deploy/compose.sh production SETTINGS kill -s SIGUSR1 caddy`. If the new files are invalid, Caddy logs the error and keeps its old configuration.

In production, Postgres assumes 7 GB of memory for caching (`effective_cache_size`). This is only a starting point, so measure it before relying on it.

## `RE0_ENV`

The only values are `production` and `test`, exactly as written. Compose sets one, and the entrypoint refuses to start without it. The rules are in `lib/environment.ts`:

| `RE0_ENV` | Crawlers (`robots.txt`) | Console label |
| --- | --- | --- |
| unset (Vercel, local development) | as before, from `VERCEL_ENV` | as before, from `VERCEL_ENV` and `NODE_ENV` |
| `production` | allowed, unless `VERCEL_ENV` says something else | production, unless `VERCEL_ENV` or `NODE_ENV` says something else |
| `test` | kept out | preview, or development when `NODE_ENV` isn't `production` |
| anything else, even empty | kept out | the same as `test` |

If `VERCEL_ENV` is also set, neither one wins: if either says it isn't production, crawlers are kept out. An empty `VERCEL_ENV` counts as unset, as before. The test site also keeps its sign-in and `noindex` header.

### `RE0_NOINDEX`

For a production server that isn't the real site, such as a test host that uses `production.Caddyfile`, set `RE0_NOINDEX=1` in the settings file. Then:

- Caddy sends `X-Robots-Tag: noindex, nofollow, noarchive` on every response, as the test site does;
- `robots.txt` disallows everything, and the console calls itself preview.

It is off by default: Compose passes `0` when it is unset or empty. Never set it for the real site. Any other value but `0` counts as on, so a typo keeps crawlers out rather than letting them in. Changing it means restarting Caddy and the app (`up -d`).

### `INDEXNOW_KEY`

For the real site, to tell the search engines that take [IndexNow](https://www.indexnow.org/documentation) (Bing and others; one submission is shared among them) about new, changed and removed public pages without waiting for a crawl. Set `INDEXNOW_KEY` in the settings file to a key of your own making: 8 to 128 letters, digits and dashes, for example the output of `openssl rand -hex 16`. It is not a secret. Then:

- the site serves the key at `https://<host>/<key>.txt`, which is how an engine checks that a submission comes from the site;
- when a public post gets its first answers, is hidden, trashed or restored, or a public Ree is published, renamed, described anew, unpublished, taken down or deleted, the page's canonical address is submitted a few seconds later, several changes in one request.
- a public Ree's page is submitted only once it shows an answered question: until then the page says `noindex` and the sitemap leaves it out. Its first answered question submits it.

Unset or empty (the default), or not a valid key, there is no key file and nothing is submitted. Nothing is submitted either while `RE0_NOINDEX` or `RE0_ENV` keeps crawlers out. A submission that fails is one log line starting `indexnow:`; it is not retried, and the sitemap still lists the page. Changing the key means restarting the app (`up -d`); engines read the new key file at the next submission.

**The pages that were there already** are not submitted by setting the key; only what changes afterwards is. To submit them once, after the app has restarted with the key and `https://<host>/<key>.txt` answers from outside:

```sh
# Counts only: how many addresses of each kind the sitemap lists, and the first few. Sends nothing.
deploy/compose.sh production SETTINGS exec cron node /app/deploy/indexnow-backfill.mjs
# Submits them.
deploy/compose.sh production SETTINGS exec cron node /app/deploy/indexnow-backfill.mjs --send
```

It runs in the scheduler's container, which already has the way to the app and `CRON_SECRET`; the app does the work and makes the requests. The addresses are the sitemap's own, read through the same code, in requests of at most 10,000 with five seconds between two. It stops, saying why, at the first refusal: `403` means the engine could not read the key file, `422` that the addresses or the key do not fit the host. "Too many requests" (`429`), a server error or no answer is waited out (30, 60, then 120 seconds) and tried three more times before it stops. It exits 0 only when everything was accepted, and refuses to send without a valid `INDEXNOW_KEY`. It keeps no record: run again, it submits everything again, so run it once, or once more after a stop.

### `RE0_WWW_REDIRECT`

For the real site, when `www.` and the host name must both work (as on Vercel, where `www.` is sent on to the bare name), set `RE0_WWW_REDIRECT=1` in the settings file. Then Caddy:

- asks for a certificate for `www.RE0_PRODUCTION_HOST` too, as soon as it starts, so that name must point here first;
- answers every request to it with a 308 to the same path and query on `https://RE0_PRODUCTION_HOST`.

It is off by default (Compose passes `0` when it is unset or empty), and a test host doesn't need it. The value must be exactly `0` or `1`: `production.Caddyfile` imports `www-0.caddy` or `www-1.caddy` by it, so with any other value Caddy doesn't start. Changing it means restarting Caddy (`up -d`).
