#!/usr/bin/env bash
# The game served from this computer (the plan B, or the plan A): one command, and it stays up.
#
#   tools/comida/partida.sh [port]      (3002)      Ctrl+C twice stops it
#
# - starts the server again by itself if it falls: the game comes back paused where it was (Space goes on);
# - the computer doesn't go to sleep meanwhile;
# - a copy of the database first (respaldo/ in the data folder, the last 10);
# - the TV on this computer opens the first address it prints; the phones get in with the QR code on the TV.
# The phones have to be on the same Wi-Fi (one without "client isolation": guest networks often have it), or on
# this computer's own hotspot. With the server behind an https address instead, open the TV with ?join=https://…
set -uo pipefail
cd "$(dirname "$0")/../.."
PORT="${1:-3002}"
DATA="${DATA_DIR:-$HOME/.local/share/daerosquiz}"
export PORT BASE_PATH=/daerosquiz DATA_DIR="$DATA"

[ -f client/dist/index.html ] || { echo "Falta compilar: BASE_PATH=/daerosquiz npm run build"; exit 1; }
if [ -n "$(ss -ltnH "sport = :$PORT")" ]; then echo "El puerto $PORT ya está ocupado."; exit 1; fi
if [ -f "$DATA/quiz.db" ]; then
  mkdir -p "$DATA/respaldo"
  python3 -I - "$DATA" <<'P'
import sqlite3, sys, time, pathlib
d = pathlib.Path(sys.argv[1])
o, c = sqlite3.connect(d / 'quiz.db'), sqlite3.connect(d / f"respaldo/quiz-{time.strftime('%Y%m%d-%H%M%S')}.db")
o.backup(c)
for f in sorted((d / 'respaldo').glob('quiz-*.db'))[:-10]:
    f.unlink()
P
fi
[ -d "$DATA/avatars/txokoan2026.transmision" ] || echo "AVISO: no está la radio (avatars/txokoan2026.transmision): se jugaría sin Fabio y Luciana."

IP="$(ip -4 route get 1.1.1.1 2>/dev/null | grep -oP 'src \K\S+' || hostname -I | awk '{print $1}')"
echo
echo "  TELE (en este ordenador):  http://localhost:$PORT/daerosquiz/host?join=http://$IP:$PORT/daerosquiz/"
echo "  MÓVILES (misma wifi):      http://$IP:$PORT/daerosquiz/"
echo
[ "$IP" ] || echo "AVISO: este ordenador no está en ninguna red."

serve() {
  trap 'exit 0' INT TERM
  while true; do
    npx tsx server/src/index.ts
    echo "$(date +%T) el servidor se ha caído: vuelve en 1 s (la partida sigue donde estaba, en pausa)"
    sleep 1
  done
}
export -f serve
if command -v systemd-inhibit >/dev/null; then
  exec systemd-inhibit --what=sleep:idle:handle-lid-switch --who="Txokoan" --why="Partida en marcha" bash -c serve
fi
serve
