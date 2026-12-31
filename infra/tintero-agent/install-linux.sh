#!/usr/bin/env bash
# Instalador/actualizador local de Tintero Agent para Linux (systemd --user)
# Distribucion empaquetada local: copia los archivos del repo, sin descargas de red.
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PACKAGE_DIR="$SCRIPT_DIR"
if [[ $# -gt 0 ]]; then
  PACKAGE_DIR="$1"
fi

SOURCE_AGENT="$PACKAGE_DIR/tintero-agent.mjs"
SOURCE_UNIT="$PACKAGE_DIR/tintero-agent.service"
if [[ ! -s "$SOURCE_AGENT" ]]; then
  echo "No se encontro el paquete local tintero-agent.mjs en '$PACKAGE_DIR'." >&2
  exit 1
fi
if [[ ! -s "$SOURCE_UNIT" ]]; then
  echo "No se encontro la unidad local tintero-agent.service en '$PACKAGE_DIR'." >&2
  exit 1
fi

BIN_DIR="$HOME/bin"
AGENT_FILE="$BIN_DIR/tintero-agent.mjs"
UNIT_DIR="$HOME/.config/systemd/user"
UNIT_FILE="$UNIT_DIR/tintero-agent.service"
ENV_FILE="$HOME/.config/tintero-agent.env"

mkdir -p "$BIN_DIR" "$UNIT_DIR"
install -m 0755 "$SOURCE_AGENT" "$AGENT_FILE"
install -m 0644 "$SOURCE_UNIT" "$UNIT_FILE"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "Falta $ENV_FILE. Creala manualmente con TINTERO_AGENT_TOKEN antes de arrancar el agente." >&2
  echo "No se ha modificado ni creado ningun secreto. Despues ejecuta:" >&2
  echo "  systemctl --user daemon-reload && systemctl --user enable --now tintero-agent.service" >&2
  exit 1
fi

systemctl --user daemon-reload
systemctl --user enable tintero-agent.service
systemctl --user restart tintero-agent.service
echo "Tintero Agent actualizado desde el paquete local y reiniciado en :8086."
