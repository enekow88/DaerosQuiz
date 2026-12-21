#!/usr/bin/env python3
"""Narrator trial: a few lines in an Argentine football-commentator style, made with ElevenLabs.

  python3 -I prueba.py voces               # Spanish voices with an Argentine/rioplatense accent (library)
  python3 -I prueba.py hacer VOICE_ID      # the trial lines -> audio/prueba-N.mp3

The key is read from ~/.config/elevenlabs/key (never in the repo). A generic voice in that style:
never a clone of a real person's voice. The lines (frases.private.json, git-ignored: they name guests)
use eleven_v3 audio tags ([excited], [shouting]…) for the commentator's emotion.
"""
import json, sys, urllib.request, urllib.parse
from pathlib import Path

HERE = Path(__file__).parent
KEY = (Path.home() / '.config/elevenlabs/key').read_text().strip()
API = 'https://api.elevenlabs.io'


def call(path, body=None, raw=False):
    req = urllib.request.Request(API + path, data=json.dumps(body).encode() if body is not None else None,
                                 headers={'xi-api-key': KEY, 'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read() if raw else json.load(r)


if sys.argv[1] == 'voces':
    for q in ('argentine', 'argentina', 'rioplatense', 'narrador', 'sports'):
        res = call('/v1/shared-voices?' + urllib.parse.urlencode({'page_size': 30, 'language': 'es', 'search': q}))
        for v in res.get('voices', []):
            print(f"{v['voice_id']}  {v.get('accent') or '-':14} {v.get('gender') or '-':7} {v.get('use_case') or '-':18} {v['name']} — {(v.get('description') or '')[:90]}")
elif sys.argv[1] == 'hacer':
    voice = sys.argv[2]
    frases = json.load(open(HERE / 'frases.private.json', encoding='utf-8'))
    (HERE / 'audio').mkdir(exist_ok=True)
    for i, f in enumerate(frases, 1):
        mp3 = call(f'/v1/text-to-speech/{voice}?output_format=mp3_44100_128',
                   {'text': f, 'model_id': 'eleven_v3', 'language_code': 'es'}, raw=True)
        (HERE / 'audio' / f'prueba-{i}.mp3').write_bytes(mp3)
        print('audio/prueba-%d.mp3' % i)
