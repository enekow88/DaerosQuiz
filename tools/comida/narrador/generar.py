#!/usr/bin/env python3
"""The narrator's clips from guion.private.json, with the chosen voice (voz.json), into audio/clips/.

  python3 -I generar.py [--quien comentarista] [--solo Ana,Luis] [--muestra DIR]

--quien comentarista: her script (guion-comentarista.private.json) and voice (voz-comentarista.json),
into audio/clips-comentarista/; default: the narrator.

Each level has its own delivery tag: intriga = low and conspiratorial but never whispered (whispering
loses the porteño accent), comentario = sarcastic, mid volume, grito = shouting. Existing clips are kept
(delete one to redo it). --muestra joins the new clips into one mp3 per level, for listening.
"""
import json, subprocess, sys, urllib.request, urllib.error
from pathlib import Path

HERE = Path(__file__).parent
KEY = (Path.home() / '.config/elevenlabs/key').read_text().strip()
opt = lambda n: sys.argv[sys.argv.index(n) + 1] if n in sys.argv else None
QUIEN = opt('--quien')
sufijo = f'-{QUIEN}' if QUIEN else ''
VOZ = json.load(open(HERE / f'voz{sufijo}.json'))['voice_id']
G = json.load(open(HERE / f'guion{sufijo}.private.json', encoding='utf-8'))
TAG = {'intriga': '[conspiratorial] [strong Argentine accent] ', 'comentario': '[sarcastic] [strong Argentine accent] ',
       'grito': '[shouting] [strong Argentine accent] '}
solo = opt('--solo').split(',') if opt('--solo') else list(G['pronuncia'])
OUT = HERE / f'audio/clips{sufijo}'
OUT.mkdir(parents=True, exist_ok=True)


def tts(text, path):
    if path.exists():
        return False
    body = {'text': text, 'model_id': 'eleven_v3', 'language_code': 'es', 'voice_settings': {'stability': 0.0, 'similarity_boost': 0.85}}
    req = urllib.request.Request(f'https://api.elevenlabs.io/v1/text-to-speech/{VOZ}?output_format=mp3_44100_128',
                                 data=json.dumps(body).encode(), headers={'xi-api-key': KEY, 'Content-Type': 'application/json'})
    path.write_bytes(urllib.request.urlopen(req, timeout=180).read())
    return True


nuevos = {}
for ev, (nivel, lineas) in G['general'].items():
    for i, t in enumerate(lineas, 1):
        p = OUT / f'{ev}-{i}.mp3'
        if tts(TAG[nivel] + t, p):
            nuevos.setdefault(nivel, []).append(p)
for ev, (nivel, t) in G['por_nombre'].items():
    for n in solo:
        slug = n.lower().replace(' ', '_')
        p = OUT / f'{ev}@{slug}.mp3'
        if tts(TAG[nivel] + t.replace('{n}', G['pronuncia'][n]), p):
            nuevos.setdefault(nivel, []).append(p)
print({k: len(v) for k, v in nuevos.items()})

if opt('--muestra'):
    dst = Path(opt('--muestra'))
    dst.mkdir(parents=True, exist_ok=True)
    gap = dst / '_gap.mp3'
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'lavfi', '-t', '0.8', '-i', 'anullsrc=r=44100:cl=mono', '-b:a', '128k', str(gap)], check=True)
    for nivel, ps in nuevos.items():
        nivel_f = f'{QUIEN}-{nivel}' if QUIEN else nivel
        lst = dst / f'_{nivel_f}.txt'
        lst.write_text(''.join(f"file '{p.resolve()}'\nfile '{gap}'\n" for p in sorted(ps)))
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', str(lst), '-ac', '1', '-ar', '44100', '-b:a', '128k', str(dst / f'{nivel_f}.mp3')], check=True)
        print(dst / f'{nivel_f}.mp3')
