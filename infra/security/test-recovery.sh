#!/usr/bin/env bash
# Homelab. Non-destructive recovery drill. Only reads restic, never the active DB.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
[[ "$(stat -f -c %T /dev/shm)" == tmpfs ]]
work=$(mktemp -d /dev/shm/kairos-recovery.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
repo=/srv/datos/copias/restic
if [[ ${1:-} == --external ]]; then
  mountpoint -q /mnt/hdd-copias
  repo=/mnt/hdd-copias/restic/sistema
  shift
fi
repository=(sudo restic -p /etc/homelab/copias/clave -r "$repo")
db="$work/kairos.sqlite"
"${repository[@]}" dump --tag kairos-db "${1:-latest}" /run/kairos-backup/kairos.sqlite > "$db"
check() {
  "${repository[@]}" dump --tag kairos-recovery "${2:-latest}" /kairos-recovery.tar |
    tar -xOf - kairos-db-key |
    env -u CREDENTIALS_DIRECTORY KAIROS_DB_KEY_FILE=/dev/stdin \
      /usr/local/bin/node infra/security/migrate-db-encryption.mjs "$1" "$db"
}
check verify "${2:-latest}"
check decrypt "${2:-latest}"
/usr/local/bin/node --input-type=module -e '
  import { createApp } from "./apps/api/dist-pre-82b18e3/app.js";
  const { db, app } = createApp({ dbPath: process.argv[1], seedAdmin: false });
  try {
    if (!(await app.request("/api/health")).ok) throw Error("Fallo en health");
    if (db.prepare("PRAGMA integrity_check").get().integrity_check !== "ok") throw Error("Integridad");
    db.prepare("SELECT count(*) FROM reminders").get();
    console.log("Restauración aislada con la versión anterior OK");
  } finally { db.close(); }
' "$db"
