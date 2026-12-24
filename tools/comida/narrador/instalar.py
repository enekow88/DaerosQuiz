#!/usr/bin/env python3
"""Puts the broadcast where the game serves it from: next to the avatar pack, in the data folder.

  python3 -I instalar.py [pack-dir]   (default ~/.local/share/daerosquiz/avatars/txokoan2026.transmision)

audio/transmision/*.mp3 + _turnos.json, the voices through the radio's sound (VOZ: studio radio; the originals
stay clean), the booth's sounds (audio/sonidos/x.mp3 → son-x.mp3) and the music and effects from sonidos.py
(audio/maqueta/{mus,fx,amb}-x.mp3 → son-musx / son-x, at even levels, loops with their seam crossfaded).
Only what changed is made again. The takes name the guests: they stay in the data folder, never in git. On the
server: copy that folder into its DATA_DIR/avatars by hand, like the pack.
"""
import json, os, shutil, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).parent
DST = Path(sys.argv[1]) if len(sys.argv) > 1 else Path.home() / '.local/share/daerosquiz/avatars/txokoan2026.transmision'
# Studio radio: the lows and highs trimmed, presence, tight compression. The volume brings it back to the takes' own level.
VOZ = ('highpass=f=140,lowpass=f=7500,equalizer=f=2800:t=q:w=1.2:g=3,'
       'acompressor=threshold=-20dB:ratio=4:attack=5:release=80:makeup=2,volume=@VOL@dB,alimiter=limit=0.9:level=0').replace('@VOL@', '2.5')
SEAM = 2  # s of crossfade between a loop's end and its start
LUFS = {'mus': -20, 'amb': -24, 'fx': -16}


def ff(src, dst, *args):
    tmp = dst.with_suffix('.tmp.mp3')
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', str(src), *args, '-ar', '44100', '-b:a', '128k', str(tmp)], check=True)
    tmp.replace(dst)


def level(src, lufs):
    """The plain gain (dB) that brings it to this loudness, short of clipping (loudnorm itself pumps short sounds)."""
    r = subprocess.run(['ffmpeg', '-hide_banner', '-i', str(src), '-af', 'apad=pad_dur=1,loudnorm=print_format=json', '-f', 'null', '-'], capture_output=True, text=True).stderr
    m = json.loads(r[r.rindex('{'):r.rindex('}') + 1])
    return lufs - float(m['input_i'])


def sound(src):
    kind, name = src.stem.split('-', 1)
    dst = DST / f"son-{'mus' if kind == 'mus' else ''}{name.replace('-', '')}.mp3"
    if kind == 'fx' and name in ('sintonia', 'dial', 'lava'):
        return  # sintonia + dial are one file (below); the lava's bubbles go under its music
    g = f'volume={level(src, LUFS[kind]):.1f}dB,alimiter=limit=0.9:level=0'
    if kind == 'fx':
        ff(src, dst, '-af', g)
    else:
        ff(src, dst, '-filter_complex', f'[0]{g},asplit[a][b];[a]atrim=start={SEAM},asetpts=PTS-STARTPTS[body];[b]atrim=0:{SEAM}[head];[body][head]acrossfade=d={SEAM}:c1=qsin:c2=qsin')


DST.mkdir(parents=True, exist_ok=True)
src = HERE / 'audio/transmision'
turnos = json.load(open(src / '_turnos.json'))
mark = DST / '_voz.txt'
same = mark.exists() and mark.read_text() == VOZ
takes = [f for f in turnos if (src / f).exists()]
todo = [f for f in takes if not same or not (DST / f).exists() or (DST / f).stat().st_mtime < (src / f).stat().st_mtime]
mark.unlink(missing_ok=True)  # a run cut short starts over
with ThreadPoolExecutor(max(1, (os.cpu_count() or 4) // 2)) as ex:
    list(ex.map(lambda f: ff(src / f, DST / f, '-af', VOZ), todo))
    list(ex.map(sound, sorted((HERE / 'audio/maqueta').glob('*.mp3'))))
mark.write_text(VOZ)
listos = {f: t for f, t in turnos.items() if (DST / f).exists()}
# The tutorial's screens show the guests each chapter names, in the order they're named, as their turn of the talk comes.
guion = json.load(open(HERE / 'transmision.private.json', encoding='utf-8'))
listos['_salen'] = {}
for k, var in enumerate(guion['eventos'].get('tutorial', {}).get('v', []), 1):
    salen = [(i, l[-1].index(dicho), n) for i, l in enumerate(var) for n, dicho in guion['pronuncia'].items() if dicho in l[-1]]
    listos['_salen'][f'tutorial.{k}.mp3'] = [{'name': n, 'turn': i} for i, _, n in sorted(salen)]
# What the drawing does during a break's talk, and when (descansos.py).
if (src / '_escenas.json').exists():
    listos['_escenas'] = {f: e for f, e in json.load(open(src / '_escenas.json')).items() if f in listos}
# And how open the mouth is, 20 times a second.
if (src / '_voz.json').exists():
    listos['_voz'] = {f: v for f, v in json.load(open(src / '_voz.json')).items() if f in listos}
json.dump(listos, open(DST / '_turnos.json', 'w'))
# Questions of another quiz, read aloud: gone.
for f in DST.glob(f'pregunta_{"[0-9a-f]" * 12}.1.mp3'):  # (not the event pregunta_fin)
    if f.name not in listos:
        f.unlink()
for s in (HERE / 'audio/sonidos').glob('*.mp3'):
    shutil.copy2(s, DST / f'son-{s.stem}.mp3')
dial, ident = HERE / 'audio/maqueta/fx-dial.mp3', HERE / 'audio/maqueta/fx-sintonia.mp3'
if dial.exists() and ident.exists():
    ff(dial, DST / 'son-sintonia.mp3', '-i', str(ident), '-filter_complex',
       f'[0]volume={level(dial, -20):.1f}dB[a];[1]volume={level(ident, -17):.1f}dB,adelay=2500:all=1[b];[a][b]amix=inputs=2:normalize=0:duration=longest,alimiter=limit=0.9:level=0')
print(f'{len(takes)} takes ({len(todo)} made now) + {len(list(DST.glob("son-*.mp3")))} sounds -> {DST}')
