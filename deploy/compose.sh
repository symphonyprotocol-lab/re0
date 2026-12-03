#!/bin/sh
# Docker Compose for one deployment, with its own files, project name and
# settings file, on this machine's own Docker server:
#
#   deploy/compose.sh test <settings file> <compose command ...>
#   deploy/compose.sh production <settings file> <compose command ...>
#   deploy/compose.sh test <settings file> storage-setup
#
# storage-setup is the one-off in compose.storage.yaml, for the test
# deployment's own store. Production has none of its own: it uses the
# database and store that already exist (compose.production.yaml).
#
# These checks happen before Docker runs, and only here. Calling Docker
# directly skips them.
set -eu

refuse() {
  echo "refused: $1" >&2
  exit 1
}

which="${1:-}"
settings="${2:-}"
case "$which" in
  test | production) ;;
  *) refuse 'say which deployment: test or production' ;;
esac
[ -f "$settings" ] || refuse 'give the settings file after it (docs/self-hosting.md)'
shift 2
[ "$#" -gt 0 ] || refuse 'give a compose command, such as: config --quiet'
# An option before the command is one of Compose's own, such as --project-name,
# -f or --env-file: it would undo what is set below.
case "$1" in
  -*) refuse 'the command comes first; options before it would change the project, files or settings' ;;
esac

# Another Docker server would be another machine. These are refused rather
# than left out: whoever set one expects it to count.
for name in DOCKER_CONTEXT DOCKER_HOST DOCKER_TLS DOCKER_TLS_VERIFY DOCKER_CERT_PATH; do
  if env | grep -q "^$name="; then refuse "$name is set; this uses only this machine's own Docker server"; fi
done
# Over a context chosen earlier with `docker context use`, too.
server=unix:///var/run/docker.sock

# The settings file sets the deployment's values, never how Compose runs.
line() {
  printf '%s' "^[[:space:]]*(export[[:space:]]+)?$1[[:space:]]*[=:]"
}
if grep -Eq "$(line '(COMPOSE|DOCKER)_[A-Za-z_]*')" "$settings"; then
  refuse 'the settings file may not set COMPOSE_ or DOCKER_ variables'
fi

if [ "$which" = production ]; then
  # One plain line each, so that what is checked here is what Compose reads:
  # a local tag (the images are built on this machine) or a whole digest.
  for name in RE0_APP_IMAGE RE0_MIGRATE_IMAGE; do
    [ "$(grep -Ec "$(line "$name")" "$settings")" -eq 1 ] || refuse "set $name exactly once in the settings file"
    grep -Eq "^$name=[A-Za-z0-9][A-Za-z0-9._/:-]*(:[A-Za-z0-9._-]+|@sha256:[0-9a-f]{64})\$" "$settings" ||
      refuse "$name must be name:tag or name@sha256: and 64 hex characters, with no quotes or spaces"
  done
  for argument in "$@"; do
    case "$argument" in
      postgres | storage | storage-setup) refuse 'production uses the database and store that already exist; it has none of its own (docs/self-hosting.md)' ;;
    esac
  done
fi

here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)

# Only these reach Compose: anything else set in this shell would win over the
# settings file, and could mix the two deployments up without showing.
compose() {
  env -i PATH="$PATH" HOME="${HOME:-/}" DOCKER_HOST="$server" \
    ${DOCKER_CONFIG:+DOCKER_CONFIG="$DOCKER_CONFIG"} \
    docker compose --project-name "re0-$which" --env-file "$settings" \
    -f "$here/compose.yaml" -f "$here/compose.$which.yaml" \
    ${storage:+-f "$here/compose.storage.yaml" -f "$here/compose.storage.test.yaml"} "$@"
}

storage=
if [ "$1" = storage-setup ]; then
  [ "$#" -eq 1 ] || refuse 'storage-setup takes nothing after it'
  storage=yes
  set -- run --rm storage-setup
fi

echo "Docker server: $server" >&2
compose "$@"
