"""Soft endings for takes recorded before transmision.py ended them cleanly (no answer kept to cut again): the model stops the audio at the last
word's end, so it sounds cut short. A take still loud in its last 0.2 s gets a short fade and 0.3 s of silence
(its timings in _turnos.json don't move). Ones already ending in silence are left alone, so it can run again.
    python3 suavizar.py
"""
import math, struct, subprocess, sys
from pathlib import Path

DIR = Path(__file__).parent / 'audio' / 'transmision'


def duracion(f):
    return float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(f)],
                                capture_output=True, text=True).stdout)


def cola_db(f, d, secs=0.2):
    pcm = subprocess.run(['ffmpeg', '-loglevel', 'error', '-ss', str(max(0, d - secs)), '-i', str(f), '-ac', '1', '-ar', '16000',
                          '-f', 's16le', '-'], capture_output=True).stdout
    n = len(pcm) // 2
    if not n:
        return -99
    s = struct.unpack(f'{n}h', pcm[:n * 2])
    return 20 * math.log10(math.sqrt(sum(x * x for x in s) / n) / 32768 + 1e-9)


hechos = 0
for f in sorted(DIR.glob('*.mp3')):
    d = duracion(f)
    if cola_db(f, d) < -45:
        continue
    tmp = f.with_suffix('.tmp.mp3')
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', str(f), '-af', f'afade=t=out:st={max(0, d - 0.09):.3f}:d=0.09,apad=pad_dur=0.3',
                    '-ac', '1', '-ar', '44100', '-b:a', '128k', str(tmp)], check=True)
    tmp.replace(f)
    hechos += 1
print(f'{hechos} takes softened', file=sys.stderr)
