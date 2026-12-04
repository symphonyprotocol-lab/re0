# Database drivers

`DB_DRIVER` chooses how the app and the database commands reach Postgres. The rules are in `lib/infra/db-driver.ts`.

| `DB_DRIVER` | Driver | For |
| --- | --- | --- |
| unset, or `neon` | `@neondatabase/serverless`, over a WebSocket | Neon; locally, a plain Postgres behind `DATABASE_WS_PROXY` |
| `pg` | `pg` (node-postgres), over TCP | any Postgres that can be reached directly |

Anything else, an empty value too, is an error when the database is first used, and before a command connects. Nothing changes unless `DB_DRIVER=pg` is set.

It applies to the app, `drizzle.config.ts` (every drizzle-kit command), `db:deploy`, `db:cutover` and `admin:recovery`. `db:reset-dev` and `db:prepare-preview` (`scripts/reset-dev-database.mts`) work only with Neon. Unless `DB_DRIVER` is unset or `neon`, in the environment and in the `.env*` files Next reads, they stop before connecting to or clearing anything. The migration `db:reset-dev` starts uses the driver that was checked.

One limit: drizzle-kit's check that the other drivers are hidden (below) runs with the migration, after the database has been cleared. If it fails, for example after a drizzle-kit upgrade, the migration stops and the database stays empty.

## With `pg`

- `DATABASE_WS_PROXY` is never used.
- **The connection string must be complete**: `postgres://user:password@host:port/database`, with special characters percent-encoded (the port defaults to 5432). `PGHOST`, `PGPASSWORD`, `PGSSLMODE` and the like don't fill anything in or change it. Port 0 is refused, because `pg` would use `PGPORT` instead. `sslmode` is the only parameter allowed; any other is refused, and the error doesn't repeat it.
- **`PGOPTIONS`, `PGREPLICATION`, `PGAPPNAME`, `PGSSLNEGOTIATION` and `NODE_PG_FORCE_NATIVE` must be unset or empty.** `pg` reads them itself, and they can change the session or how it is opened. The error names the variable, never its value. This is checked when a pool or client is created, not for each connection a pool opens later, so don't set them while the process runs.
- **TLS** is either on and checked, or off because the string says so:

  | `sslmode` | |
  | --- | --- |
  | `verify-full`, `verify-ca`, `require` | TLS. All three check the certificate and its host name. For a private CA, set `NODE_EXTRA_CA_CERTS`; there is no way to skip the checks |
  | `disable` | no TLS: only for a private network, such as containers on one host. A Docker host name needs it written out: `postgres://user:password@postgres:5432/database?sslmode=disable` |
  | none | no TLS, and only to `localhost`, `127.0.0.1` or `::1`; refused for any other host |
  | `prefer`, `allow`, `no-verify` | refused |

- **Pool**: each pool opens at most 10 connections. This isn't a limit for the app, a process, a machine or the database server. In production, each loaded copy of `lib/infra/db.ts` has its own pool for `db()`; in development, one pool is shared by the whole process (below). Pools made directly with `createPool()` add to those, and so do other processes. A query waits at most 15 seconds, whether for a new connection or for a free one, then fails. Idle connections close after 10 seconds. Migrations, backups, admin tools and anything else that connects add to this; allow for them all in the server's `max_connections`. The total on a deployed server has not been measured.
- **A dropped connection** doesn't stop the process. If it was idle, it is logged and replaced. If it was in use, that query and its transaction fail, and the pool discards the connection.
- **Migrations and index builds need a direct connection** (session locks and settings don't survive a transaction pooler). They use `DATABASE_URL_UNPOOLED`, or `DATABASE_URL` when that isn't set. Host names whose first part ends in `-pooler`, in any case, are refused. Other poolers can't be recognised, so set `DATABASE_URL_UNPOOLED` whenever `DATABASE_URL` goes through one.
- `admin:recovery` still accepts only a Neon endpoint or a database on this computer.

## In development

With `NODE_ENV=development` (`next dev`), `db()` has one pool for the whole process. Next loads the module again after most compilations, and a new pool each time could open too many connections.

**Changing the driver, the address or the proxy needs a restart.** The first `db()` call that can make a pool decides all three. Every call reads each of them once. Every later call checks them, and if one is different or no longer valid it throws an error that asks for a restart. It never switches to another pool. If they change back, `db()` works again. For the proxy, unset and empty are the same. With `pg`, changing only the proxy has no effect.

Neon's driver reads its proxy for each new connection of every pool. So the first proxy used in a process is also the only one, including for pools made with `createPool()`. Such a pool can have another address, and is neither checked nor shared by `db()`.

Pools, queries and transactions already in use aren't checked again. Their new connections go to the same address, through the same proxy.

In every other mode, each loaded copy of the module keeps the first pool it made, as before, even if the settings change while the process runs.

## drizzle-kit

drizzle-kit has no driver setting: it uses the first driver package it can import, and tries `pg` before Neon's. `scripts/drizzle-kit-driver.ts` hides every driver except the one `DB_DRIVER` names, checks that this worked, and stops drizzle-kit before it connects if it didn't. It needs Node 22.15 or later.

**drizzle-kit can use different settings from the app.** It reads `.env` first, before `drizzle.config.ts` runs, and the files Next's loader reads after that don't replace what is already set. So for drizzle-kit `.env` wins over `.env.local`; for the app and `db:deploy`, `.env.local` wins. If both files are used, give `DB_DRIVER` and the addresses the same values in both, or set them in the environment, which always wins.

When you upgrade drizzle-kit, check the driver list in that file. `tests/unit/drizzle-kit-driver.test.ts` runs the real command and checks which driver it reports.

## Tests

`tests/integration/database-drivers.test.ts` runs the same checks on both drivers, and migrates new databases with each. Run database tests only with `scripts/test-integration.sh`, which gives each run its own database; don't run Vitest on a database yourself. It runs the whole suite on `pg` by default; on Neon's driver, use:

```bash
RE0_TEST_DRIVER=neon ./scripts/test-integration.sh
```

Either way, some tests use Neon's driver directly, through a WebSocket proxy the script starts on 127.0.0.1 for the run.
