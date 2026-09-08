#!/bin/sh
# Railway mounts the volume over /data as root at runtime, which overrides the chown done at
# image-build time — the non-root app user then cannot open the SQLite file (SQLITE_CANTOPEN,
# observed on the first deploy). Start as root only long enough to fix ownership, then drop
# privileges for the actual process.
set -eu
DATA_DIR="${EGM_DATA_DIR:-/data}"
if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA_DIR/cache"
  chown -R egm:egm "$DATA_DIR"
  exec setpriv --reuid=egm --regid=egm --init-groups "$@"
fi
exec "$@"
