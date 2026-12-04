#!/bin/sh
# Starts RustFS 1.0.7 (compose.yaml), given its own entrypoint to run.
#
# By itself that entrypoint only warns about missing or default credentials,
# and starts anyway. This refuses first. It then starts RustFS with these
# settings and no others: the version also reads older names for its
# credentials, copies MINIO_* settings to its own, and sends reports when it
# finds settings for that. All names are from that version's source, so check
# them again before changing the image.
set -eu
LC_ALL=C
export LC_ALL

here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
secrets="${STORAGE_SECRETS_PATH:-/run/secrets/re0}"
. "$here/credentials.sh"

[ "$#" -gt 0 ] || refuse 'there is nothing to run'
credential ROOT_ACCESS_KEY 16
root_access_key=$value
credential ROOT_SECRET_KEY 32
[ "$value" != "$root_access_key" ] || refuse 'ROOT_ACCESS_KEY and ROOT_SECRET_KEY are the same'

# RustFS reads the two files itself, so neither value is in its environment.
# One volume, so it cannot grow in place. No console, update check, other
# protocol, key service, notifications, audit or telemetry. Logs go to
# standard output (an empty directory).
exec env -i \
  PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
  HOME=/tmp \
  RUSTFS_ACCESS_KEY_FILE="$secrets/ROOT_ACCESS_KEY" \
  RUSTFS_SECRET_KEY_FILE="$secrets/ROOT_SECRET_KEY" \
  RUSTFS_VOLUMES=/data \
  RUSTFS_ADDRESS=:9000 \
  RUSTFS_CONSOLE_ENABLE=false \
  RUSTFS_CHECK_UPDATE=false \
  RUSTFS_FTP_ENABLE=false \
  RUSTFS_FTPS_ENABLE=false \
  RUSTFS_SFTP_ENABLE=false \
  RUSTFS_WEBDAV_ENABLE=false \
  RUSTFS_KMS_ENABLE=false \
  RUSTFS_AUDIT_ENABLE=false \
  RUSTFS_NOTIFY_ENABLE=false \
  RUSTFS_VEEAM_SOSAPI_ENABLE=false \
  RUSTFS_TRUSTED_PROXY_ENABLED=false \
  RUSTFS_HEALTH_MINIMAL_RESPONSE_ENABLE=true \
  RUSTFS_OBS_TRACES_EXPORT_ENABLED=false \
  RUSTFS_OBS_METRICS_EXPORT_ENABLED=false \
  RUSTFS_OBS_LOGS_EXPORT_ENABLED=false \
  RUSTFS_OBS_PROFILING_EXPORT_ENABLED=false \
  RUSTFS_OBS_LOGGER_LEVEL=warn \
  RUSTFS_OBS_LOG_DIRECTORY= \
  "$@"
