#!/usr/bin/env bash
# Txokoan 2026: copies the PRIVATE files (avatar pack + radio takes: faces and voices of real people, never in git)
# from the organizer's laptop to the server, into the txokoan instance's DATA_DIR/avatars. Run it ON THE LAPTOP:
#
#   bash deploy/subir-privado.sh usuario@servidor [DATA_DIR del servidor]
#
# It sends the newest pack and takes from this laptop's ~/.local/share/daerosquiz/avatars (kept up to date by
# tools/comida/narrador/instalar.py and caras/para_juego.py). No restart needed: the server reads them on demand.
set -euo pipefail
DEST="${1:?uso: bash deploy/subir-privado.sh usuario@servidor [DATA_DIR]}"
REMOTE_DIR="${2:-.local/share/txokoan}"
SRC="${LOCAL_DATA_DIR:-$HOME/.local/share/daerosquiz}"
[ -f "$SRC/avatars/txokoan2026.json" ] || { echo "No está $SRC/avatars/txokoan2026.json" >&2; exit 1; }
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
tar -czf "$TMP/privado.tar.gz" -C "$SRC" avatars/txokoan2026.json avatars/txokoan2026.transmision
echo "==> Enviando $(du -h "$TMP/privado.tar.gz" | cut -f1) a $DEST:$REMOTE_DIR"
scp "$TMP/privado.tar.gz" "$DEST:/tmp/txokoan-privado.tar.gz"
ssh "$DEST" "mkdir -p '$REMOTE_DIR' && chmod 700 '$REMOTE_DIR' && tar -xzf /tmp/txokoan-privado.tar.gz -C '$REMOTE_DIR' && rm /tmp/txokoan-privado.tar.gz && echo tomas: \$(ls '$REMOTE_DIR/avatars/txokoan2026.transmision' | wc -l)"
echo "==> Listo. Sin reinicio: el servidor los lee al pedirlos."
