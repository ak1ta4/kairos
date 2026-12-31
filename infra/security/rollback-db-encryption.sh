#!/usr/bin/env bash
# Homelab only. The previous binary must exist before starting the migration.
# Do not run the entire script as root.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
[[ "$(id -un)" == orca && "$PWD" == /home/orca/orca/workspaces/recordatorios-suscripciones/main ]]
[[ "${1:-}" == --restore-current ]] || { echo "Use --restore-current to convert the latest data to plaintext SQLite."; exit 2; }
old="$PWD/apps/api/dist-pre-82b18e3/index.js"
db=/srv/datos/kairos/kairos.sqlite
override=/etc/systemd/system/kairos.service.d/rollback.conf
test -s "$old"
sudo test ! -e "$override"
/usr/local/bin/node --check "$old"
run_db() {
  sudo systemd-run --quiet --wait --collect --pipe -p User=orca \
    -p LoadCredentialEncrypted=kairos-db-key --working-directory="$PWD" \
    /usr/local/bin/node infra/security/migrate-db-encryption.mjs "$1" "$db"
}
run_db verify
# Stop background writes. If conversion fails before replacement, resume the encrypted service.
sudo systemctl stop kairos-backup.timer kairos-backup.service
sudo systemctl stop kairos.service
if ! run_db decrypt; then
  if run_db verify; then
    sudo systemctl start kairos.service kairos-backup.timer
  fi
  exit 1
fi
sudo install -d -m 755 "$(dirname "$override")"
printf '%s\n' '[Service]' 'ExecStart=' "ExecStart=/usr/local/bin/node --env-file=%d/kairos-env $old" \
  'NoNewPrivileges=false' | sudo tee "$override" >/dev/null
sudo systemctl disable kairos-backup.timer
sudo systemctl daemon-reload
sudo systemctl start kairos.service
curl --retry 30 --retry-connrefused --retry-delay 1 -fsS http://127.0.0.1:3080/api/health
echo 'Rollback activo. SQLite está en claro. Reaplicar protección cuanto antes.'
