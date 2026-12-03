# re0 on its own server (docs/self-hosting.md). amd64 only:
#
#   docker build --platform linux/amd64 --target app -t <name> .
#   docker build --platform linux/amd64 --target migrate -t <name> .
#
# Takes no build arguments and no secrets: building needs only the npm
# registry and Google Fonts (next/font). Nothing here runs a migration.

# Node 24 for the npm 11 that wrote package-lock.json. glibc, not Alpine: the
# lockfile's native packages (sharp, SWC, lightningcss) are used as they are.
FROM node:24.23.0-trixie-slim@sha256:83079001d4ca6bf276035aa1c7b819b9542fc87a858a4fdc52ccc014bbf92143 AS base
RUN test "$(dpkg --print-architecture)" = amd64 || { echo 'build with --platform linux/amd64' >&2; exit 1; }
RUN groupadd --gid 10001 re0 && useradd --uid 10001 --gid 10001 --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin re0
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

FROM base AS dependencies
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM dependencies AS build
COPY . .
# next.config.mjs makes the standalone server only when asked. It leaves out
# the browser's files, which are copied next to it, and public/ if there is one.
RUN RE0_STANDALONE=1 npm run build \
  && cp -R .next/static .next/standalone/.next/static \
  && if [ -d public ]; then cp -R public .next/standalone/public; fi \
  && mkdir -p .next/standalone/.next/cache \
  && node -e "require.resolve('pg', { paths: ['.next/standalone'] })"

# Migrations and the commands that run them. No default command: the one for
# a plain Postgres is settled with DB_DRIVER=pg (docs/self-hosting.md).
FROM dependencies AS migrate
COPY tsconfig.json drizzle.config.ts ./
COPY db ./db
COPY lib ./lib
COPY scripts ./scripts
COPY deploy/docker ./deploy
ENV NODE_ENV=production
USER 10001:10001
ENTRYPOINT ["node", "/app/deploy/entrypoint.mjs", "migrate"]

# The site, and the default target. Its files belong to root and it runs as
# re0, so it can write only where a tmpfs is mounted (/tmp, .next/cache).
# The same image runs the scheduled jobs (`cron`) and the key check
# (`check-key`), which reads pg from the server's own node_modules; the jobs
# come from vercel.json, the one list of them.
FROM base AS app
COPY --from=build /app/.next/standalone ./
COPY deploy/docker ./deploy
COPY vercel.json ./deploy/vercel.json
# HOSTNAME, or Docker's own (the container id) would be the address to listen
# on. KEEP_ALIVE_TIMEOUT is longer than Caddy keeps an unused connection
# (deploy/caddy/common.caddy): the app must not be the one to close it, just
# as the next request arrives.
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 KEEP_ALIVE_TIMEOUT=75000
USER 10001:10001
EXPOSE 3000
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 CMD ["node", "/app/deploy/healthcheck.mjs"]
ENTRYPOINT ["node", "/app/deploy/entrypoint.mjs"]
CMD ["app"]
