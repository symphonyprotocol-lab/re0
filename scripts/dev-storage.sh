#!/usr/bin/env bash
#
# The local RustFS in docker-compose.yml (re0-dev-storage), set up as the
# server's is (deploy/storage/, docs/self-hosting.md):
#
#   scripts/dev-storage.sh secrets   make its credential files, once
#   scripts/dev-storage.sh setup     make the bucket re0-files and its three
#                                    accounts in the running container, and
#                                    the tests' bucket re0-test and account
#   scripts/dev-storage.sh env       the app's S3_* settings, for .env.local
#
# `npm run db:up` runs `secrets`, starts the containers, then runs `setup`.
#
# The credentials are random, made on this machine for this machine, and kept
# in RE0_DEV_STORAGE_SECRETS_DIR (default ~/.config/re0-dev/storage), one file
# per value, readable only by you. They are never printed, except by `env`,
# and that only into a file or a pipe: `npm run storage:env >> .env.local`.
#
# The integration tests use only re0-test, with an account that can reach
# nothing else (tests/integration/storage-s3.test.ts): never re0-files.
set -euo pipefail
cd "$(dirname "$0")/.."

dir="${RE0_DEV_STORAGE_SECRETS_DIR:-$HOME/.config/re0-dev/storage}"
container=re0-dev-storage

die() {
  echo "dev-storage: $*" >&2
  exit 1
}

# What deploy/storage/credentials.sh accepts: letters and digits, no line
# break, an access key of at least 16 characters and a secret of at least 32.
make_secrets() {
  local name kind file
  (umask 077 && mkdir -p "$dir")
  chmod 700 "$dir"
  for name in ROOT APP COPY BACKUP TEST; do
    for kind in ACCESS SECRET; do
      file="$dir/${name}_${kind}_KEY"
      [ -s "$file" ] && continue
      (
        umask 077
        if [ "$kind" = ACCESS ]; then openssl rand -hex 12; else openssl rand -hex 32; fi | tr -d '\n' > "$file.part"
        mv "$file.part" "$file"
      )
    done
  done
  echo "dev-storage: credentials in $dir"
}

setup() {
  [ -s "$dir/ROOT_ACCESS_KEY" ] || die "no credentials in $dir yet: run \`scripts/dev-storage.sh secrets\` first"
  [ "$(docker inspect -f '{{.State.Health.Status}}' "$container" 2>/dev/null || true)" = healthy ] \
    || die "$container is not running and healthy: run \`npm run db:up\`"
  docker exec "$container" /bin/sh /storage/setup.sh
  setup_tests
}

# The tests' bucket and account, made as setup.sh makes the app's, by a script
# that runs in the container and reads every credential from its file there.
# Not on the server: it is for this machine and CI only.
setup_tests() {
  [ -s "$dir/TEST_ACCESS_KEY" ] || die "no TEST credentials in $dir yet: run \`scripts/dev-storage.sh secrets\`"
  docker exec -i "$container" /bin/sh -s <<'SCRIPT'
set -eu
umask 077
secrets=/run/secrets/re0
bucket=re0-test
. /storage/credentials.sh
credential ROOT_ACCESS_KEY 16
root_access_key=$value
credential ROOT_SECRET_KEY 32
RC_HOST_re0="http://$root_access_key:$value@127.0.0.1:9000"
RC_CONFIG_DIR=$(mktemp -d /tmp/rc.XXXXXX)
export RC_HOST_re0 RC_CONFIG_DIR
trap 'rm -rf "$RC_CONFIG_DIR"' EXIT

rc bucket create "re0/$bucket" --ignore-existing >/dev/null
rc bucket public-access-block set "re0/$bucket" /storage/public-access-block.json >/dev/null
# re0-app's policy, for this bucket only.
policy="$RC_CONFIG_DIR/re0-test.json"
cat >"$policy" <<EOF
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": ["s3:ListBucket", "s3:ListBucketMultipartUploads"], "Resource": ["arn:aws:s3:::$bucket"] },
    { "Effect": "Allow", "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts"], "Resource": ["arn:aws:s3:::$bucket/*"] },
    { "Effect": "Deny", "Action": ["sts:AssumeRole"] }
  ]
}
EOF
credential TEST_ACCESS_KEY 16
access_key=$value
status=0
rc admin user info re0 "$access_key" >/dev/null 2>&1 || status=$?
case "$status" in
  0) ;;
  5) rc admin user add re0 "$access_key" "$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')" >/dev/null ;;
  *) refuse 'the TEST account could not be looked up' ;;
esac
rc admin user passwd re0 "$access_key" --password-file "$secrets/TEST_SECRET_KEY" >/dev/null
rc admin policy create re0 re0-test "$policy" >/dev/null
rc admin policy attach re0 re0-test --user "$access_key" >/dev/null
echo 're0 storage: the tests'"'"' bucket re0-test and its account are ready'
SCRIPT
}

print_env() {
  [ ! -t 1 ] || die 'this prints the app account'"'"'s secret: send it to a file, as in `npm run storage:env >> .env.local`'
  local id secret
  id="$(cat "$dir/APP_ACCESS_KEY" 2>/dev/null)" || die "no credentials in $dir yet: run \`npm run db:up\` first"
  secret="$(cat "$dir/APP_SECRET_KEY")"
  cat <<EOF
# Files in the local RustFS (docker-compose.yml), as on the server.
STORAGE_DRIVER=s3
S3_ENDPOINT=http://127.0.0.1:9000
S3_ALLOW_HTTP=true
S3_REGION=us-east-1
S3_BUCKET=re0-files
S3_FORCE_PATH_STYLE=true
S3_ACCESS_KEY_ID=$id
S3_SECRET_ACCESS_KEY=$secret
EOF
}

case "${1:-}" in
  secrets) make_secrets ;;
  setup) setup ;;
  env) print_env ;;
  *) sed -n '3,20p' "$0" >&2; exit 2 ;;
esac
