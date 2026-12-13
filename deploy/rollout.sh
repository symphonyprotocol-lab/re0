#!/bin/sh
# Puts the app image the settings file names now in place of the running one,
# with an app answering throughout (docs/self-hosting.md, "Updating the app"):
#
#   deploy/rollout.sh test <settings file>
#   deploy/rollout.sh production <settings file>
#
# 1. A new app container starts beside the running one. Caddy finds it within
#    a second (`dynamic a` in caddy/common.caddy); Compose waits until Docker
#    calls it healthy.
# 2. The scheduler is replaced too, since it runs the same image.
# 3. The old app gets SIGTERM. Its port closes at once, so Caddy and the
#    scheduler send everything new to the new one. Its open requests get the
#    container's stop_grace_period (17 minutes) to finish, and this waits for
#    them. Then it is removed, and one app is left.
#
# If the new app isn't healthy within 5 minutes, it is stopped and removed,
# the old one goes on as it was, and this ends with 1. Run one at a time.
# Docker goes through compose.sh, which checks the settings file first.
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
[ "$#" -eq 2 ] || refuse 'takes nothing after the settings file'

here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)

say() {
  echo "rollout $(date -u +%H:%M:%S): $1" >&2
}
compose() {
  "$here/compose.sh" "$which" "$settings" "$@"
}
# compose.sh has refused any other Docker server by the time this runs.
container() {
  env -i PATH="$PATH" HOME="${HOME:-/}" DOCKER_HOST=unix:///var/run/docker.sock \
    ${DOCKER_CONFIG:+DOCKER_CONFIG="$DOCKER_CONFIG"} docker "$@"
}
# Each id in $1 that is not in $2.
without() {
  for id in $1; do
    case " $2 " in
      *" $id "*) ;;
      *) printf '%s\n' "$id" ;;
    esac
  done
}
count() {
  set -- $1
  echo "$#"
}

# A stopped app container would be started again rather than a new one made.
compose rm --force app
old=$(compose ps --quiet --status running app | tr '\n' ' ')
running=$(count "$old")

if [ "$running" -eq 0 ]; then
  say 'no app is running: starting one'
  compose up --detach --no-deps --wait --wait-timeout 300 app
  compose up --detach --no-deps cron
  say 'done'
  exit 0
fi

say "starting a new app beside $running running"
if ! compose up --detach --no-deps --no-recreate --scale "app=$((running + 1))" --wait --wait-timeout 300 app; then
  say 'the new app is not healthy: removing it; the old one goes on'
  for id in $(without "$(compose ps --all --quiet app | tr '\n' ' ')" "$old"); do
    container stop "$id" >/dev/null
    container rm "$id" >/dev/null
  done
  exit 1
fi
new=$(without "$(compose ps --quiet --status running app | tr '\n' ' ')" "$old")
[ "$(count "$new")" -eq 1 ] || refuse "expected one new app container, found $(count "$new")"
say "new app $(printf '%.12s' "$new") is healthy"

# Caddy reads the addresses again each second; this leaves it a few.
sleep 5
compose up --detach --no-deps cron

for id in $old; do
  say "stopping the old app $(printf '%.12s' "$id"); its open requests may take up to 17 minutes"
  container stop "$id" >/dev/null
  container rm "$id" >/dev/null
done
say 'done: one app, on the new image'
