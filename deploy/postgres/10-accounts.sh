#!/bin/bash
# Runs once, when the Postgres volume is empty (the image's own setup), as
# the superuser. Two accounts besides it:
#
#   re0_owner  owns the database and its tables; migrations only
#   re0_app    reads and writes rows; changes no table, and creates nothing
#
# The extensions are made here, so re0_owner need not be a superuser. Restored
# data comes with owners of its own: that is for the restore to settle.
#
# All of it happens or none of it, and the last step is the mark that the
# health check looks for (compose.yaml). If this fails, the image does not run
# it again on the next start: the database then starts without the mark and
# is never healthy (docs/self-hosting.md says what to do).
set -euo pipefail
export LC_ALL=C

secrets="${RE0_POSTGRES_SECRETS_PATH:-/run/secrets/re0}"

refuse() {
  echo "re0: the Postgres secret $1" >&2
  exit 1
}

# read_password NAME: the file's exact content in $password, or a refusal.
# Nothing is trimmed. Only printable ASCII reaches Postgres unchanged by every
# step on the way, so nothing else is taken: no line break, at the end either.
read_password() {
  local file="$secrets/$1"
  [[ -f "$file" && ! -L "$file" && -r "$file" ]] || refuse "$1 is missing, not a regular file, or unreadable"
  # The x keeps line breaks at the end, which $(...) would drop.
  password=$(cat -- "$file" && printf x) || refuse "$1 cannot be read"
  password=${password%x}
  [[ -n "$password" ]] || refuse "$1 is empty"
  # Bash drops NUL bytes: then the sizes differ.
  [[ "$(wc -c <"$file")" -eq "${#password}" ]] || refuse "$1 has a NUL"
  [[ "$password" != *[![:print:]]* ]] || refuse "$1 may hold only printable ASCII characters, with no line break, at the end either"
}

# All three before anything is changed. The image has already used the first
# one, without any line breaks at its end. This cannot undo that, but it stops
# a password that is not what its file says from going unnoticed.
read_password SUPERUSER_PASSWORD
read_password OWNER_PASSWORD
owner_password=$password
read_password APP_PASSWORD
app_password=$password
password=

# psql takes the passwords from its own environment, so they are in no command
# line, and the server does not log the statements that hold them. Were one
# not there, its statement would be an error rather than an empty password.
RE0_OWNER_PASSWORD="$owner_password" RE0_APP_PASSWORD="$app_password" \
  psql -v ON_ERROR_STOP=1 --no-psqlrc --quiet --single-transaction --username postgres --dbname re0 --file - <<'SQL'
\getenv owner_password RE0_OWNER_PASSWORD
\getenv app_password RE0_APP_PASSWORD
set log_statement = 'none';
set log_min_error_statement = 'panic';
set log_min_duration_statement = -1;
create role re0_owner login password :'owner_password';
create role re0_app login password :'app_password';
reset log_min_error_statement;

create extension if not exists vector;
create extension if not exists pg_trgm;

alter database re0 owner to re0_owner;
alter schema public owner to re0_owner;
revoke all on database re0 from public;
revoke all on schema public from public;
grant connect on database re0 to re0_app;
grant usage on schema public to re0_app;
alter default privileges for role re0_owner in schema public grant select, insert, update, delete on tables to re0_app;
alter default privileges for role re0_owner in schema public grant usage, select on sequences to re0_app;

-- The mark. Always last.
comment on database re0 is 're0 accounts ready, version 1';
SQL
