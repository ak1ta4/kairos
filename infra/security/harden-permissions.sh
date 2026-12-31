#!/usr/bin/env bash
# Endurece permisos locales de Kairos (ejecutar como orca, sin sudo).
# No modifica datos ni reinicia servicios.
set -euo pipefail

DATA_DIR="${1:-/srv/datos/kairos}"
REPO_DIR="${2:-/home/orca/orca/workspaces/recordatorios-suscripciones/main}"

chmod 700 "$DATA_DIR"
for f in "$DATA_DIR"/kairos.sqlite "$DATA_DIR"/kairos.sqlite-wal "$DATA_DIR"/kairos.sqlite-shm "$DATA_DIR"/ssh_ed25519; do
  if [[ -e "$f" ]]; then chmod 600 "$f"; fi
done
if [[ -e "$DATA_DIR/ssh_ed25519.pub" ]]; then chmod 644 "$DATA_DIR/ssh_ed25519.pub"; fi
if [[ -e "$REPO_DIR/.env" ]]; then chmod 600 "$REPO_DIR/.env"; fi

stat -c '%a %U:%G %n' "$DATA_DIR" "$DATA_DIR"/kairos.sqlite* "$REPO_DIR/.env" 2>/dev/null || true
