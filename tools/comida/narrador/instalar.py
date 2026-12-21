#!/usr/bin/env python3
"""Puts the broadcast where the game serves it from: next to the avatar pack, in the data folder.

  python3 -I instalar.py [pack-dir]   (default ~/.local/share/daerosquiz/avatars/txokoan2026.transmision)

Copies audio/transmision/*.mp3 + _turnos.json and the booth's sounds (audio/sonidos/x.mp3 → son-x.mp3).
It names the guests: it stays in the data folder, never in git. On the server: copy that folder into
its DATA_DIR/avatars by hand, like the pack.
"""
import json, shutil, sys
from pathlib import Path

HERE = Path(__file__).parent
DST = Path(sys.argv[1]) if len(sys.argv) > 1 else Path.home() / '.local/share/daerosquiz/avatars/txokoan2026.transmision'
DST.mkdir(parents=True, exist_ok=True)
src = HERE / 'audio/transmision'
turnos = json.load(open(src / '_turnos.json'))
n = 0
for f in turnos:
    if (src / f).exists():
        shutil.copy2(src / f, DST / f)
        n += 1
json.dump({f: t for f, t in turnos.items() if (DST / f).exists()}, open(DST / '_turnos.json', 'w'))
for s in (HERE / 'audio/sonidos').glob('*.mp3'):
    shutil.copy2(s, DST / f'son-{s.stem}.mp3')
print(f'{n} takes + sounds -> {DST}')
