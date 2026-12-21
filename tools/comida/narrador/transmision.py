#!/usr/bin/env python3
"""The broadcast (Fabio the narrator + Luciana the commentator) from transmision.private.json.

  python3 -I transmision.py [--solo Ana,Luis] [--eventos saludo,engana] [--cuenta]

Each variant of each moment is voiced as ONE dialogue take (both voices together, so they answer each
other), once per guest if it names one: audio/transmision/<event>.<variant>[@<guest>].mp3. Gaps between
turns are trimmed to ~0.12 s (the raw takes leave up to 0.8 s, which sounds fake). An existing file is
kept: delete it to redo it. Stops cleanly when the account runs out of characters; run again later to go on.
audio/transmision/_turnos.json says who speaks when in each take ([["F"|"L", start, end], …] in seconds,
after the trimming), so the TV moves the right mouth. audio/transmision/_textos.json keeps the text each take was made from: a take whose text changed is redone.
Gender: "genero" in the script ("m"/"f" per guest); in a line with {n}, {lo|la} picks the first for m, the second for f.
The booth ambience is not mixed in: the TV plays audio/sonidos/cabina.mp3 under everything.
"""
import base64, json, re, subprocess, tempfile, sys, urllib.request, urllib.error
from pathlib import Path

HERE = Path(__file__).parent
T = json.load(open(HERE / 'transmision.private.json', encoding='utf-8'))
opt = lambda n: sys.argv[sys.argv.index(n) + 1] if n in sys.argv else None
solo = opt('--solo').split(',') if opt('--solo') else list(T['pronuncia'])
eventos = opt('--eventos').split(',') if opt('--eventos') else list(T['eventos'])
OUT = HERE / 'audio/transmision'
VOZ = {'F': json.load(open(HERE / 'voz.json'))['voice_id'], 'L': json.load(open(HERE / 'voz-comentarista.json'))['voice_id']}
ACC = '[strong Argentine accent] '
TAG = {'intriga': '[conspiratorial] ', 'comentario': '[excited] ', 'grito': '[shouting] '}
slug = lambda n: n.lower().replace(' ', '_')


def tomas():
    for ev in eventos:
        for vi, var in enumerate(T['eventos'][ev]['v'], 1):
            con_nombre = any('{n}' in l[-1] for l in var)
            for g in (solo if con_nombre else [None]):
                ins = []
                for l in var:
                    t = l[-1]
                    if g:
                        f = T['genero'][g] == 'f'
                        t = re.sub(r'\{([^{}|]*)\|([^{}|]*)\}', lambda m: m[2] if f else m[1], t).replace('{n}', T['pronuncia'][g])
                    pre = ACC + (TAG[l[1]] if l[0] == 'F' else '[speaking quickly] ')
                    ins.append({'text': pre + t, 'voice_id': VOZ[l[0]], 'who': l[0]})
                yield OUT / f"{ev}.{vi}{'@' + slug(g) if g else ''}.mp3", ins


todo = list(tomas())
MAN = OUT / '_textos.json'
man = json.load(open(MAN)) if MAN.exists() else {}
firma = lambda i: 'v2 ' + ' / '.join(x['text'] for x in i)  # v2: made with timings
TUR = OUT / '_turnos.json'
turnos = json.load(open(TUR)) if TUR.exists() else {}
OUT.mkdir(parents=True, exist_ok=True)
falta = [(p, i) for p, i in todo if man.get(p.name) != firma(i) or not p.exists()]
print(len(todo), 'takes,', len(falta), 'to make,', sum(len(x['text']) for _, i in falta for x in i), 'characters')
if '--cuenta' in sys.argv:
    sys.exit()
OUT.mkdir(parents=True, exist_ok=True)
key = (Path.home() / '.config/elevenlabs/key').read_text().strip()
hechos = 0
for path, ins in falta:
    body = {'inputs': [{'text': x['text'], 'voice_id': x['voice_id']} for x in ins], 'model_id': 'eleven_v3', 'language_code': 'es', 'settings': {'stability': 0.0}}
    req = urllib.request.Request('https://api.elevenlabs.io/v1/text-to-dialogue/with-timestamps?output_format=mp3_44100_128', data=json.dumps(body).encode(),
                                 headers={'xi-api-key': key, 'Content-Type': 'application/json'})
    try:
        res = json.load(urllib.request.urlopen(req, timeout=300))
    except urllib.error.HTTPError as e:
        print('stopped at', path.name, e.code, e.read()[:300].decode(errors='replace'))
        break
    with tempfile.TemporaryDirectory() as d:
        d = Path(d)
        (d / 'raw.mp3').write_bytes(base64.b64decode(res['audio_base64']))
        # each turn on its own, its pauses trimmed; then joined back: the timings follow from their lengths
        tur, t0, lst = [], 0.0, []
        segs = sorted(res['voice_segments'], key=lambda v: v['start_time_seconds'])
        for j, v in enumerate(segs):
            a, b = v['start_time_seconds'], (segs[j + 1]['start_time_seconds'] if j + 1 < len(segs) else None)
            piece = d / f'{j}.wav'
            subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', str(d / 'raw.mp3'), '-ss', str(a)] + (['-to', str(b)] if b else []) +
                           ['-af', 'silenceremove=start_periods=1:start_threshold=-40dB:stop_periods=-1:stop_duration=0.15:stop_threshold=-38dB:stop_silence=0.12',
                            '-ac', '1', '-ar', '44100', str(piece)], check=True)
            dur = float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(piece)],
                                       capture_output=True, text=True).stdout)
            who = ins[v['dialogue_input_index']]['who'] if v.get('dialogue_input_index') is not None else ('F' if v['voice_id'] == VOZ['F'] else 'L')
            if tur and tur[-1][0] == who:
                tur[-1][2] = round(t0 + dur, 3)
            else:
                tur.append([who, round(t0, 3), round(t0 + dur, 3)])
            t0 += dur
            lst.append(piece)
        (d / 'l.txt').write_text(''.join(f"file '{x}'\n" for x in lst))
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', str(d / 'l.txt'),
                        '-ac', '1', '-ar', '44100', '-b:a', '128k', str(path)], check=True)
    turnos[path.name] = tur
    json.dump(turnos, open(TUR, 'w'), indent=0)
    man[path.name] = firma(ins)
    json.dump(man, open(MAN, 'w'), ensure_ascii=False, indent=0)
    hechos += 1
    if hechos % 25 == 0:
        print(hechos, 'done', flush=True)
print(hechos, 'new takes;', len(falta) - hechos, 'left')
