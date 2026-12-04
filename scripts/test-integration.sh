#!/usr/bin/env bash
#
# Run the full test suite -- integration included -- on the local servers,
# in a temporary database that is dropped afterwards:
#
#   npm run db:up                            # once; this script never starts them
#   ./scripts/test-integration.sh            # full suite, on the pg driver
#   ./scripts/test-integration.sh tests/integration/posts.test.ts
#   RE0_TEST_DRIVER=neon ./scripts/test-integration.sh   # on Neon's driver
#
# The Neon driver's tests reach Postgres through tests/fixtures/wsproxy.mjs,
# which this starts on 127.0.0.1 for the run and stops after it. With
# tests/integration/storage-s3.test.ts here, the run also uses
# re0-dev-storage, with the tests' own bucket and account.
#
# Arguments go to `vitest run` as they are, and the exit status is vitest's.
# Other ones: 2 refused before running, 75 another run is active, 1 a
# migration failed or the clean-up did, 129/130/143 stopped by a signal.
#
# It makes no container, uses docker on this computer only, never connects to
# the `re0` database, and gives the tests none of your keys. One run at a
# time, from any checkout. How, and what it will drop, is in
# scripts/test-database.mts.
#
# CI has servers of its own and runs the same steps on them
# (.github/workflows/test.yml): the migrations in order, one statement at a
# time, the proxy, then vitest on each driver. Keep those in lockstep.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ ! -d node_modules/tsx ]]; then
  echo "test-integration: install the dependencies first (npm ci)." >&2
  exit 2
fi
exec node --import tsx scripts/test-database.mts "$@"
