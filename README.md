# RE0

Create a Ree, give it some knowledge, and it answers only from that knowledge.

This is the rebuild (`rebuild` branch). The plan is [`rebuild-proposal.md`](rebuild-proposal.md); the interaction spec is the browser prototype in [`rebuild-prototype/`](rebuild-prototype/README.md) (`node rebuild-prototype/serve.mjs`). Delivery is in seven steps (proposal 8.4). Step 1 built the skeleton and the core loop: sign in → create a Ree in the four-step wizard → add knowledge → ask it in the Chat tab and get a streamed answer with numbered citations; administrators sign in to `/admin` and configure the three kinds of model. Step 2 opened all six kinds of knowledge -- documents, pasted text, audio (transcribed with timestamps), GitHub repositories (public by URL, private through the owner's GitHub connection), single pages and whole websites (after a DNS TXT or well-known domain check) -- and the full library: folders, the "use in answers" switch, batch actions, a trash purged after 30 days, and a standalone preview page. Step 3 brought money in: the public site (`/`, `/pricing`, `/checkout`, `/legal/*`), the Plan (USD 10 a month, 100,000 credits per billing period that expire with it) and Packs (USD 10 each, 1–10 per checkout, never expire, only while a Plan is active) through Paddle, the billing tab with the ledger and renewal on / off, refunds that take credits back without a negative balance, and the sidebar's Plan meter. Step 4 opened conversations and discovery: conversations with up to five Rees (`/talk`, `/chats`, `/chats/[id]`) where each asked Ree answers in its own bubble at the same time, `@name` or "only this Ree" narrowing who answers, unanswered questions free and followed by public Rees that might know; `/explore`, which finds Rees by matching a question against their knowledge (a profile per public Ree, then their passages); the public page `/r/[slug]` with "add to a chat"; and query fees, which go to the Ree's owner as earned credits. Step 5 added roles and the console: users apply for the verified role from `/settings?tab=role` once they meet the threshold, administrators review it, make accounts official or revoke them; in-app notices with a sidebar dot; per-Ree usage statistics (`/rees/[id]/statistics`, UTC+8, day / week / month / custom), the dashboard's panels and `/workspace/sources|answers`; and the console's overview, users, verification requests, purchases, Rees (takedown / restore), audit log with CSV exports, administrators by invitation link, and the full re-embed job that switches the embedding model. Hand-over notes per step are in [`docs/handover/`](docs/handover/).

## Layout (proposal 8.3)

| Path | What |
| --- | --- |
| `app/` | App Router pages and API routes; `app/admin` is the console |
| `lib/constants.ts` | every price, fee, limit and threshold |
| `lib/domain/` | pure rules: ledger arithmetic, Ree fields, chunking, retrieval ranking, answers, audit codes |
| `lib/infra/` | Neon (drizzle), Vercel Blob, AI SDK (`modelFor`), document connectors, crypto, OAuth |
| `lib/services/` | use cases that touch the database (auth, credits, Rees, knowledge, chat, answer, console) |
| `db/` | drizzle schema and migrations (from `0001`) |
| `i18n/` | zh / en dictionaries, one file per page |
| `components/` | UI |
| `tests/` | unit tests and database integration tests |

## Running it

```bash
npm ci
npm run db:up       # Postgres 18 + pgvector and RustFS in Docker, as on the server
npm run db:migrate  # backs the local database up, then runs db:deploy's migrations on it
npm run dev         # http://localhost:3000, and test sign-in at http://localhost:3001
```

`npm run dev` is the one command for trying everything: real Google and GitHub sign-in, models, Firecrawl and Paddle's sandbox work once their keys are in `.env.local` (below). **Calls to models are paid.** Without `.env.local`, or with keys missing, it still starts, with those features off; each start lists what is on and off. It uses the same database driver (`DB_DRIVER=pg`) and file store (`STORAGE_DRIVER=s3`, RustFS) as the server, with fixed local settings. [docs/development.md](docs/development.md) says how a change goes from here to the server.

`npm run dev` (`scripts/dev`) keeps the database, files and address on this computer, whatever the shell and `.env*` files say. Ctrl+C stops everything it started. If it is killed instead (SIGKILL), Next keeps running; the next start finds port 3000 in use and stops without touching it, so end that process yourself.

- **Database and files:** always `re0` in the local container `re0-dev-pg` on `127.0.0.1:5432`, reached straight over TCP (`DB_DRIVER=pg`), and the bucket `re0-files` in `re0-dev-storage` (RustFS) on `127.0.0.1:9000` (`docker-compose.yml`; the data is in the `re0-dev-pg` and `re0-dev-storage` volumes). The store's settings are what `npm run storage:env` gives; its account's keys are read from the files `npm run db:up` made in `~/.config/re0-dev/storage`, which must be readable only by you, and reach the app only in its environment. Each start checks that Docker and both containers are on this computer, that each publishes only its own local port, and that the database on 127.0.0.1:5432 is the one in `re0-dev-pg`. It only reads, and ignores Docker settings in the shell. The last check is just before Next starts: something that takes over a port between it and Next's first connection would not be noticed. If a check fails, or migrations are missing, the start stops and says what to do. It never starts a container or migrates by itself.
- **Keys:** read from this checkout's `.env.local`, by name, and only these: `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET`, `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_SLUG`, `GITHUB_READ_TOKEN`, `AI_GATEWAY_API_KEY`, `FIRECRAWL_API_KEY`, `PADDLE_ENVIRONMENT`, `PADDLE_API_KEY`, `PADDLE_CLIENT_TOKEN`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_PLAN_PRICE_ID`, `PADDLE_PACK_PRICE_ID`, `PADDLE_CHECKOUT_BASE_URL` and `ADMIN_CREATE_ACCOUNTS`. Nothing else in the file is used, so the database, file store, site address and local key stay as above. Values are never printed. Without `AI_GATEWAY_API_KEY`, model endpoints point at a closed local port, so AI features show their errors; models never fall back to a saved Vercel sign-in.
- **It stops** if `APP_BASE_URL` in `.env.local` is anything but `http://localhost:3000`, if any Paddle key is set but `PADDLE_ENVIRONMENT` is not `sandbox`, `PADDLE_API_KEY` does not start with `pdl_sdbx_` or `PADDLE_CLIENT_TOKEN` with `test_`, and if a listed value has a `$` in it.
- **Settings:** the app gets a fixed set of variables, the keys above, and only terminal settings (such as `PATH` and `LANG`) from the shell. `.env*` files are otherwise never read, also when they change while Next runs, and never changed. This is done by hiding the files from every Node process.
- **Network:** every Node process loads `scripts/dev/guard.cjs`. For Next, it opens port 443 of `fonts.googleapis.com` and `fonts.gstatic.com` (Next's fonts), `oauth2.googleapis.com` and `www.googleapis.com` (Google's token and keys), `github.com`, `api.github.com` and `raw.githubusercontent.com`, `ai-gateway.vercel.sh`, `sandbox-api.paddle.com` and `api.firecrawl.dev`. Web page and website sources, and model endpoints saved in the console, fetch through the app's own address checks; for those, any public address on port 443 is open too, so `http://` pages fail. Private and local network addresses, other ports, Paddle's live API and everything else stay refused and are listed in `.re0-dev/guard.log` (Next's check for a new version, `registry.npmjs.org`, is normal). Other tools' saved sign-ins (such as the Vercel CLI's) look missing, and `vercel` cannot be started. `CRON_SECRET` is not set, so the cron routes stay shut and `npm run cron:local` does not work with it. Each start first checks that the guard works with the installed Node and Next, and stops if it does not. Browsers and programs other than Node are not covered.
- **Tests stay closed:** the guard opens those hosts only when `npm run dev` itself starts Next. Tests, CI, `npm run db:migrate`, the start checks, the test sign-in page and anything else that loads the guard reach nothing outside this computer and never read `.env.local`, and in a test or CI process the guard stays closed even if the variable that opens it is set.
- **Address:** only this computer can open the site. The host and port are fixed, and a port that is in use stops the start. `npm run dev -- --help` lists the options; Turbopack is refused because the guard does not cover it.
- **Data:** this is the real local database, not a copy. Opening pages can do the app's normal housekeeping. Without a model, AI actions fail; those failures may be recorded, and affected models briefly skipped.
- **Unfinished sources:** opening a Ree's knowledge list can start a source again that is waiting or was interrupted. Without models it fails, which deletes its saved progress and settles its credits, so without `AI_GATEWAY_API_KEY` in `.env.local` the start stops when any source is `pending` or `processing`, or when that cannot be checked, and asks for the key. With the key it starts; if `FIRECRAWL_API_KEY` is not in `.env.local` either, it notes that a scanned PDF among them also needs Firecrawl (from `.env.local` or the console). There is no option to start without models anyway.
- **Test sign-in:** type any name at `http://localhost:3001`. A new name makes a new, empty test account in the local database. Other programs and users on this computer can use this page too while it runs. It signs in to test accounts only, never to real ones.

Outside the code:

- Register `http://localhost:3000/api/auth/google/callback` with the Google OAuth client, and `http://localhost:3000/api/auth/github/callback` with the GitHub OAuth app (and `http://localhost:3000/api/auth/github/callback/connect` with the GitHub App, if set), or use local-only OAuth apps.
- Paddle's checkout page does not take `localhost`: set `PADDLE_CHECKOUT_BASE_URL` to an `https://` tunnel to this site and allow that domain in the sandbox's checkout settings. Credits arrive only through Paddle's webhook, so point the sandbox's notification destination at `<tunnel>/api/billing/paddle`. Without one, checkout opens but no credits come.

### The local key

`AUTH_SECRET`, `ADMIN_SECRET_KEY` and `E2E_LOGIN_SECRET` for local development are in `~/.re0-dev/secrets.json`, which only you can read. Every checkout uses this one file, as every checkout uses the same database. It is made at the first start if the database has no data made with a key yet. **Keep a copy somewhere safe: it is not in the database backups**, and what is encrypted with it opens only with it. The file is never replaced. A damaged one stops the start: restore it, and keep the damaged file.

If the file is missing and the database has data made with a key, or that cannot be checked, the start stops. (It only counts those values, and never reads or changes them.) Put the right file back. If you cannot, `npm run dev -- --new-local-key` makes a new one; it is refused when there is a file. The option itself changes no data, but the earlier values will not open with the new key, and **saving a replacement loses the earlier value for good**:

- Saved model keys count as missing, so their calls fail. Firecrawl keys are skipped for a while.
- Administrators' authenticator codes do not match. Do not use `/admin/login` then: too many tries lock the account for 15 minutes (nothing is reset).
- Redeem codes cannot be shown or exported.
- GitHub connections cannot be used. Each stays as it is unless you disconnect or reconnect it yourself.

With a new `AUTH_SECRET`, earlier sign-ins end. A checkout that has its own `.re0-dev/secrets.json` from before, when there is no shared file, also stops the start, which explains how to choose. That file is never used, copied or changed.

All of this is for `npm run dev`. A local production build (`npm run build` and `npm start`) behaves like production and does not load the guard. Never use it with the database you keep your data in.

### Local migrations

`npm run db:migrate` runs `npm run db:deploy`'s own code (the command the server's `migrate` container runs: the pending migrations in one transaction, then the search indexes) on the same fixed database, after the same checks of Docker and the server, and after a backup. Stop `npm run dev` first: it stops if port 3000 or 3001 is in use, before the backup and again before migrating. Only one can run at a time (an advisory lock, held from the first check of the database to the last). Other programs can still write to the database in between.

1. It works out exactly what `db:deploy` would run. It stops before the backup if a migration that is already applied would run again, if one would be skipped, if the list of applied migrations does not fit this checkout, or if `db:deploy` would do anything to the schema itself (such as moving the old app's tables out of `public`). There is no option to go on anyway. Only a migration that has never run on any database may get a later `when`.
2. It makes a backup in `~/.re0-dev/backups` that only you can read, after checking for enough free disk space (which cannot guarantee it). It checks that the backup has every table and reads all of it back, but **does not restore it anywhere**. Without a good backup it does not migrate. It never replaces or removes another backup, and lists unfinished ones (`.part`) that earlier runs left. `pg_restore --list <file>` shows what is in one.
3. It checks everything again, runs `db:deploy`, and then checks that the list of applied migrations is exactly what it should be. If not, or if it was interrupted, it says that the result is unknown and where the backup is. Check the database before you use it.

Ctrl+C during the backup ends its own `pg_dump` and removes only its own unfinished file. If it cannot tell that nothing still writes to the file, it leaves it and says where it is.

`npm run db:studio` is off, because Drizzle Studio's page comes from the internet and would read the database; use `npm run db:psql`. **Locally, migrate only with `npm run db:migrate`.** `npm run db:deploy` and drizzle-kit (`npx drizzle-kit migrate`) read `.env` and `.env.local`, make none of these checks and no backup.

Environment for deployments, and for the scripts that load `.env.local` (not for `npm run dev`):

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL`, `DATABASE_URL_UNPOOLED` | Neon in production; locally the Docker Postgres above. Migrations use the unpooled one |
| `APP_BASE_URL` | the origin OAuth callbacks and same-origin checks use |
| `GOOGLE_SITE_VERIFICATION`, `BING_SITE_VERIFICATION` | optional: the token Google Search Console / Bing Webmaster Tools gives for the HTML-tag ownership check, rendered as `google-site-verification` / `msvalidate.01` on every page. Not needed when the site is verified by DNS |
| `AUTH_SECRET` (or the older `SESSION_SIGNING_SECRET`) | session digests and sealed cookies, ≥ 32 chars |
| `ADMIN_SECRET_KEY` (or the older `CREDENTIAL_ENCRYPTION_KEY`) | encrypts model API keys and TOTP secrets, ≥ 32 chars |
| `GOOGLE_OAUTH_CLIENT_ID/SECRET`, `GITHUB_OAUTH_CLIENT_ID/SECRET` | sign-in |
| `BLOB_READ_WRITE_TOKEN` | Vercel Blob (private store) |
| `STORAGE_DRIVER`, `STORAGE_READ_ONLY`, `S3_*` | optional: keep files in an S3-compatible store instead, or refuse every change to files ([docs/storage.md](docs/storage.md)) |
| `AI_GATEWAY_API_KEY` | AI Gateway (on Vercel the OIDC token works without it; required anywhere else) |
| `GENERATION_MODEL`, `EMBEDDING_MODEL`, `TRANSCRIPTION_MODEL` | fallback models when the console has none (`provider/model` for the gateway) |
| `GENERATION_BASE_URL` / `_API_KEY` (and `EMBEDDING_*`, `TRANSCRIPTION_*`), or `LLM_BASE_URL` / `LLM_API_KEY` for all kinds | point a kind at an OpenAI-compatible endpoint instead of the gateway |
| `FIRECRAWL_API_KEY` | optional single-key fallback when `/admin/firecrawl` has no saved keys; PDFs that need Firecrawl normally use the console's encrypted key pool |
| `FIRECRAWL_BASE_URL` | optional Firecrawl server origin (no `/v2/parse` suffix); self-hosted servers must support Parse and per-page PDF output, and may omit the key if authentication is disabled |
| `GITHUB_APP_CLIENT_ID/SECRET` | optional: a GitHub App (Contents: read-only) for "连接 GitHub"; without it the sign-in OAuth app is used with the `repo` scope. Either way the callback is `/api/auth/github/callback/connect` |
| `GITHUB_APP_SLUG` | the name in the GitHub App's public URL, used to open its installation page for personal accounts and organizations |
| `GITHUB_READ_TOKEN` | optional: a GitHub token (a fine-grained token with public-repository read-only access is enough) for importing public repositories when the owner has no GitHub connection, or their connection cannot see the repository. Unset, those reads go to GitHub unauthenticated: four API calls per import or refresh (one when it is added, three when it is processed) against 60 an hour per server IP, shared with every other tenant on that IP, and file bodies from raw.githubusercontent.com, which throttles anonymous clients too (a throttled import fails as `rate_limited` and can be reprocessed). Set it before bulk-importing public repositories. It is only ever used for repositories GitHub reports as public |
| `VERCEL_OBSERVABILITY_TOKEN` | optional: a Vercel access token of a team member (scope: the team; Owner, Member, Developer, Billing or Viewer role) for the console's 「流量」 → 「爬虫 / 基础设施」. The daily `/api/cron/crawler-traffic` reads each finished day's requests, function invocations and Fast Origin Transfer by crawler and route from Vercel Observability (`POST /v2/observability/query`, kept about 30 days) and the project's billing charges (`GET /v1/billing/charges`); nothing is counted on the request path. Unset, the cron reads nothing and the console says so. `VERCEL_OBSERVABILITY_TEAM_ID` / `VERCEL_OBSERVABILITY_PROJECT_ID` override re0's own team and project |
| `CLAIM_DNS_RESOLVERS` | optional: comma-separated resolvers for the domain check's TXT lookup |
| `CRON_SECRET` | protects `/api/cron/*` -- `purge-trash`, `expire-plan`, `rank`, `reembed`, `knowledge`, `posts`, `traffic`, `crawler-traffic` and the others (Vercel Cron sends it); unset, the routes stay shut. Locally nothing schedules them: `npm run cron:local -- posts` runs one against `localhost:3000` (it retries a post whose review failed, starts posts never answered, settles dead runs) |
| `PADDLE_API_KEY`, `PADDLE_CLIENT_TOKEN`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_ENVIRONMENT` (`sandbox` or `production`) | Paddle Billing: server API key, the public token Paddle.js uses, the notification destination's secret. All of these plus the two price ids, or checkout stays off |
| `PADDLE_PLAN_PRICE_ID`, `PADDLE_PACK_PRICE_ID` | the catalogue prices: Plan USD 10 monthly (quantity 1), Pack USD 10 (quantity 1–10) |
| `PADDLE_CHECKOUT_BASE_URL` | optional: the origin a transaction's checkout link points at, when it is not `APP_BASE_URL` (Paddle will not take `localhost`) |
| `ADMIN_CREATE_ACCOUNTS` | optional, off by default: `1` (or `true`) turns on the console's 「新建用户」 (`/admin/users`) and 「新建 Ree」 (a user's page, `/admin/users/<id>?tab=rees`). A new user is either bound to a GitHub username (looked up and confirmed first; that GitHub account's owner signs in with GitHub as usual) or a console-only account nobody can sign in to, and gets the sign-up reward a sign-up gets. A Ree made for a user costs no credits, as on the site. Every one is in the audit log. Unset or anything else, both are hidden and their API routes answer 404 |
| `E2E_LOGIN_SECRET` | `next dev` only: enables `POST /api/auth/e2e` for test sign-in; ignored in builds |
| `DB_DRIVER` | `pg` (node-postgres) here and on the server; unset is Neon's driver ([docs/database-drivers.md](docs/database-drivers.md)) |
| `DATABASE_WS_PROXY` | only with the Neon driver, not in production builds: a WebSocket proxy in front of a plain Postgres (`tests/fixtures/wsproxy.mjs`, [docs/development.md](docs/development.md)); `next dev` and `drizzle-kit` both honour it |

The first visitor of `/admin/login` on an empty database registers the owner (password + TOTP); after that the page only signs in.

Documents are parsed locally where possible (`lib/infra/connectors`). Word (DOCX) always is: `mammoth` turns it into HTML and `turndown` (with the GFM plugin) into Markdown; a file that inflates past 200 MB is refused as too large. A PDF's text layer is read with `unpdf` (pdf.js) and rebuilt into per-page Markdown, keeping physical page numbers for citations; pdf.js's CMaps and standard fonts come from the `pdfjs-dist` package (pinned to the version unpdf bundles) and are traced into the document routes by `next.config.mjs`. When any page of a PDF is a scan (images cover most of it and almost no text sits between its header and footer), uses a font pdf.js cannot load, or the text is garbled, when pdf.js cannot open the file, or when local reading passes its 60 s or 1,000-page budget, the whole file goes to [Firecrawl Parse](https://docs.firecrawl.dev/features/parse) instead: its bytes are sent directly from the server to `/v2/parse`, with `pages: true` preserving page numbers, and gets whatever is left of the document's 120 s. The thresholds are named constants in `lib/infra/connectors/pdf.ts`. Markdown and TXT are read as they are. Local parsing costs no Firecrawl credits; a source then pays only for embedding. For Firecrawl, missing configuration, invalid responses, missing PDF page data, or explicitly truncated output fail processing and release the reserved credits. The upload limit remains 20 MB. The former `OCR_PROVIDER*` settings are no longer used.

Manage document-parsing credentials in **Console → Firecrawl** (`/admin/firecrawl`), after applying migrations `0011_firecrawl_keys` and `0014_firecrawl_fallback`. Add, rename, replace, enable, disable or delete keys without redeploying. Keys use the same `ADMIN_SECRET_KEY` encryption as model credentials; only names and final four characters are returned to the browser or audit log. Duplicate keys are refused. Enabled ordinary keys rotate by least recent allocation in a short database transaction, shared across server instances, with no lock held during the provider request. Set one key as **Main account (fallback only)**: it receives traffic only when all ordinary keys are disabled, cooling down, unreadable, or already failed in the current parse. Once an ordinary key recovers, it takes priority again. The main key still respects its own enabled state and cooldown. Migration `0014_firecrawl_fallback` marks the existing key named `主账号` as the main account; later renaming does not change its role. Selecting a new main account moves the previous one back into ordinary rotation, and both changes are audited. The console shows allocation counts, last HTTP results and cooldowns. Set the default parsing cost on the same Firecrawl page, and optional account-specific costs in each key editor. Embedding and transcription costs are edited with the corresponding model in **Console → Models**. Saving a service configuration and its cost is atomic; existing rates and historical receipt snapshots are preserved. **Pricing & promotions** is reserved for customer-facing Plan / Pack pricing and welcome credits.

HTTP 401/402/403 cools a key for five minutes; HTTP 429 honors `Retry-After` (one second to 24 hours, default one minute). Parsing immediately tries the next available console key, attempting each at most once within a shared 120-second deadline. Network failures are not retried because the original request may already have been billed; they cool the key for five minutes. Other errors, including document validation failures and HTTP 5xx, fail normally. Replacing a key or re-enabling it clears its cooldown. If any console records exist, disabled/cooling keys never fall back to the environment. Only an empty key list uses `FIRECRAWL_API_KEY` (or an unauthenticated self-hosted `FIRECRAWL_BASE_URL`).

## Database

```bash
npm run db:generate   # after editing db/schema.ts
npm run db:migrate    # here: back up the local database, then run db:deploy's migrations on it (never on another one)
npm run db:deploy     # on the server: apply to DATABASE_URL_UNPOOLED, in its migrate container
npm run db:psql       # psql into the local database
npm run db:down       # stop the containers; the volumes keep the data
```

`npm run db:reset-dev -- --confirm=<endpoint id>` starts over a non-production Neon branch, should one be used again (guarded, see the script).

Preview deployments are retired: `vercel.json` builds without touching a database except in production (`db:deploy`). `db:prepare-preview` still exists for a Preview build that sets `ALLOW_PREVIEW_DATABASE_RESET=1` on purpose, and refuses otherwise.

## Own server

`DB_DRIVER=pg` reaches a plain Postgres ([docs/database-drivers.md](docs/database-drivers.md)), and `STORAGE_DRIVER=s3` an S3-compatible store ([docs/storage.md](docs/storage.md)). The `Dockerfile` and `deploy/` run the site, its scheduled jobs and Caddy with Docker Compose: [docs/self-hosting.md](docs/self-hosting.md).

## Site traffic

The console's 流量 page (`/admin/traffic`) shows first-party figures: page views, visitors and inbound visits, by source and landing page. The root layout mounts a beacon (`components/shell/page-view.tsx` → `POST /api/track/view`) that reports each page open and each client-side move to a new route; the rules are in `lib/domain/traffic.ts`, the storage and the report in `lib/services/traffic.ts`.

- A visitor is the `re0_visitor` cookie the share page already uses. No IP and no user agent is stored, and of the referrer only its host. Crawlers and link-preview fetchers (by user agent), `/admin/**` and API paths are not counted.
- A visit is a visitor's activity with no gap longer than half an hour. Its source is decided on its first page: `utm_source` first, then the referrer's host (`t.co` / `twitter.com` / `x.com` → `twitter`), no referrer → `direct`. Apps that strip the referrer make a link look `direct`, so links posted by hand should carry `?utm_source=twitter`.
- Raw views (`site_view`) are kept 90 days. `/api/cron/traffic` (daily, 00:20 UTC+8) rolls each finished UTC+8 day up into `site_traffic_day` / `site_traffic_landing`; the page reads days not rolled up yet from raw views.
- What it cannot count: how often a tweet or a search result was shown (that happens on the other platform), and the static `re0-landing/index.html`, which this app does not serve.

## Security headers

`next.config.mjs` sends HSTS, `nosniff`, a same-origin referrer, `X-Frame-Options: DENY` and a Permissions-Policy on every route. The one exception to `DENY` is a knowledge source's uploaded file (`/api/rees/[id]/knowledge/[kid]/file`), which sets its own: a PDF shown inline may be framed by this site (`SAMEORIGIN`, `frame-ancestors 'self'`) so the source preview can show it; any other file, a download and every error still get `DENY`. The Content-Security-Policy is enforced:

- Pages get theirs from `middleware.ts`, built per request by `lib/http/csp.ts` around a fresh nonce. Next reads the nonce from the request's policy header and stamps it on its own script tags; `'strict-dynamic'` then trusts what those scripts load (Paddle.js through `next/script`, Paddle's loader). Scripts never run inline. The policy allows exactly: Paddle (`cdn.paddle.com` for the script, its environment's CDN for the stylesheet, `*.paddle.com` for the checkout frame and its calls), frames from this origin (a source's original PDF in the knowledge preview), WebAssembly and `blob:` workers (added for the retired in-browser MP4 export, kept until checked against Paddle's scripts), `blob:`/`data:` media and previews, the GitHub / Google avatar hosts and Vercel Blob for images, `blob:` (the draft preview in a Ree's settings) and Vercel Blob's client upload under `connect-src`, and GitHub / Google as sign-in form targets. Fonts come from this origin (`next/font` self-hosts them).
- API routes, `/media`, Next's static files and `public/` are never documents and get `default-src 'none'` (the knowledge file route sends the same policy itself, with `frame-ancestors 'self'` for an inline PDF).
- Every page was already rendered per request (the root layout reads the session and language cookies), so the nonce costs no static rendering or CDN caching.

Kill switch: set `CSP_REPORT_ONLY=1` in the project's environment and redeploy. The same policy is then sent as `Content-Security-Policy-Report-Only`: nothing is blocked, and violations show up in the browser console as `[Report Only] Refused to ...`. Remove the variable (and redeploy) to enforce again. Middleware reads the variable per request; the non-document policy comes from `next.config.mjs` and so follows it at build time, which a redeploy is. There is no report endpoint, so the policy has no `report-uri` / `report-to`.

A new external origin (a script, an iframe, an analytics tag) has to be added to `lib/http/csp.ts` and `tests/unit/security-headers.test.ts`, or the browser refuses it.

## Checks

```bash
npm run typecheck
./scripts/test-integration.sh
```

The second runs the whole suite (unit and integration) on the local servers ([docs/development.md](docs/development.md)); start them first with `npm run db:up`. It uses the `pg` driver, as production does; `RE0_TEST_DRIVER=neon ./scripts/test-integration.sh` runs it on Neon's. Model calls go to a local fake endpoint, Blob is mocked, and Firecrawl, GitHub, websites and DNS are stubbed.

How `./scripts/test-integration.sh` uses the server (`scripts/test-database.mts`):

- It makes, starts and removes no containers. It only uses Docker through a socket on this computer, and only if `re0-dev-pg` publishes exactly `127.0.0.1:5432` (and, for the S3 tests, `re0-dev-storage` exactly `127.0.0.1:9000`). For the Neon driver's tests it starts `tests/fixtures/wsproxy.mjs` on `127.0.0.1`, on a free port, and stops it when the run ends. Each run creates a temporary database, migrates it, runs the tests (arguments and exit status are vitest's) and drops it, along with any the tests left behind. It names any it cannot drop, or cannot tell are its own, and fails.
- Everything runs as the role `re0_test`, which may create databases and has been given no access to the tables in `re0`. The first run creates it. If the role has been given any other rights, the script stops and changes nothing. Rights granted to `PUBLIC` still apply to it, as to every role, and it is no protection against code that means harm.
- The migrations install `vector`, so the first run also adds `trusted = true` to the extension's control file in `re0-dev-pg`. That lets `re0_test` install it in its own databases. The line is in the container, not the volume, so if the container is recreated, the next run adds it again.
- One run at a time, from any checkout: the others stop with status 75. The lock is a Postgres advisory lock, which the server releases when the run ends, even after a crash. Names starting with `dev_` are for databases you make yourself as `re0_test`, and are never touched.
- With `tests/integration/storage-s3.test.ts` in the checkout, the run also needs `re0-dev-storage` healthy and the tests' account (`scripts/dev-storage.sh`). The tests get only the bucket `re0-test` and that account; its keys are read from their files, and never printed or put on a command line.
- The tests get none of your environment apart from a few settings such as `PATH` and `NODE_OPTIONS`, and an empty `HOME`. They read no `.env` files. If you pass your own `--config`, it replaces the script's: make it with Vitest's `mergeConfig`, from `scripts/test-database.vitest.mts`. `PG_CONTAINER`, `PG_PORT` and `WS_PORT` are no longer used, and the script stops if any is set.
- The tests use only their own database address and proxy (`tests/fixtures/first.ts`, and `first-database.ts` for the database tests), and only accept the databases made for them (`tests/fixtures/test-address.ts`). If `TEST_DATABASE_URL` is set to anything else, or without its own `TEST_WS_PROXY`, they fail before connecting. If it is unset, the tests that need a database are skipped, and `TEST_WS_PROXY` is ignored. A database test imports `tests/integration/setup.ts` before any of the app.

A run that was killed (`kill -9`) leaves its databases, and later runs leave them alone. To drop one, first make sure no test run is active, and do not start one until you have finished. This prints `0` when there is none:

```bash
docker exec re0-dev-pg psql -X -At -U re0_test -d postgres -c "select count(*) from pg_locks where locktype = 'advisory' and classid = 7230 and objid = 1 and granted"
```

Then drop the run's own database by its exact name, which the run printed before making it (`test_run_` and 8 characters). If you don't have the exact name the run printed, leave it and ask. Don't guess from a list. Leave any `own_*`, `m*`, `cutover_*` or `fresh_*` databases alone too. This is an example:

```bash
docker exec re0-dev-pg psql -X -U re0_test -d postgres -c 'drop database "test_run_0a1b2c3d"'
```

`./scripts/smoke-real-model.sh` (the tests on real models) is disabled until it is reworked to use this server.

To walk the app through by hand without real models, run the same fake endpoint on a fixed port and point `LLM_BASE_URL` at it:

```bash
npx tsx tests/fixtures/serve-fake-openai.ts 5443 [delay ms]   # then LLM_BASE_URL=http://127.0.0.1:5443/v1; a delay shows parallel answers interleaving
```

Paddle cannot reach `localhost`. After paying in the sandbox overlay locally, replay what Paddle recorded into the local webhook, signed with `PADDLE_WEBHOOK_SECRET` (sandbox and loopback targets only; idempotent):

```bash
npm run paddle:replay -- --since=2026-11-02T06:00:00Z --target=http://localhost:3300
```

A file name or title containing 「失败」 takes the processing failure path (refunded) under `next dev` and in tests; a production build has no such switch.
