#!/bin/sh
# One private bucket, and three accounts that can use only that bucket:
#
#   app     reads, writes and deletes files
#   copy    reads and writes, for moving files in; disable it afterwards
#   backup  only reads, and never identity images (kyc/)
#
# Run by hand (`deploy/compose.sh ... storage-setup`), as often as needed:
# what exists is kept, and the accounts' secrets and policies are set again.
# It turns on no versioning, Object Lock or lifecycle rule, so a deleted file
# is gone. Only this step and the server get the root account.
#
# It uses `rc`, the client in the RustFS image, as of rc 0.1.38's source. Not
# run against a server yet. It stops at the first error.
set -eu
umask 077
LC_ALL=C
export LC_ALL

here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
secrets="${STORAGE_SECRETS_PATH:-/run/secrets/re0}"
bucket=re0-files
. "$here/credentials.sh"

# Everything is checked before anything is changed.
used=' '
for name in ROOT APP COPY BACKUP; do
  credential "${name}_ACCESS_KEY" 16
  case "$used" in *" $value "*) refuse "${name}_ACCESS_KEY is another account's too" ;; esac
  used="$used$value "
  access_key=$value
  credential "${name}_SECRET_KEY" 32
  case "$used" in *" $value "*) refuse "${name}_SECRET_KEY is used somewhere else too" ;; esac
  used="$used$value "
  if [ "$name" = ROOT ]; then address="http://$access_key:$value@storage:9000"; fi
done

# rc takes the root account from here. The values need no escaping.
RC_HOST_re0=$address
RC_CONFIG_DIR=$(mktemp -d /tmp/rc.XXXXXX)
export RC_HOST_re0 RC_CONFIG_DIR
trap 'rm -rf "$RC_CONFIG_DIR"' EXIT

rc bucket create "re0/$bucket" --ignore-existing
rc bucket public-access-block set "re0/$bucket" "$here/public-access-block.json"

# account NAME POLICY
#
# `rc admin user add` takes a secret only on its command line. So a new
# account starts with a random one that is never kept, and no policy: it can
# do nothing. Its real secret then comes from the file, and its policy last.
account() {
  credential "$1_ACCESS_KEY" 16
  access_key=$value
  status=0
  rc admin user info re0 "$access_key" >/dev/null 2>&1 || status=$?
  case "$status" in
    0) ;;
    5)
      throwaway=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
      rc admin user add re0 "$access_key" "$throwaway" >/dev/null
      ;;
    *) refuse "the $1 account could not be looked up" ;;
  esac
  rc admin user passwd re0 "$access_key" --password-file "$secrets/$1_SECRET_KEY" >/dev/null
  rc admin policy create re0 "$2" "$here/policies/$2.json" >/dev/null
  rc admin policy attach re0 "$2" --user "$access_key" >/dev/null
}
account APP re0-app
account COPY re0-copy
account BACKUP re0-backup
echo 're0 storage: the bucket and its three accounts are ready'
