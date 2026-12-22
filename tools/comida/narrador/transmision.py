#!/usr/bin/env python3
"""The broadcast (Fabio the narrator + Luciana the commentator) from transmision.private.json.

  python3 -I transmision.py [--solo Ana,Luis] [--eventos saludo,engana] [--cuenta]
  python3 -I transmision.py --recortar   # cut every kept answer (audio/crudo/) again: no credits

Each variant of each moment is voiced as ONE dialogue take (both voices together, so they answer each
other), once per guest if it names one: audio/transmision/<event>.<variant>[@<guest>].mp3. Gaps between
turns are trimmed to ~0.12 s (the raw takes leave up to 0.8 s, which sounds fake). An existing file is
kept: delete it to redo it. Stops cleanly when the account runs out of characters; run again later to go on.
audio/transmision/_turnos.json says who speaks when in each take ([["F"|"L", start, end], …] in seconds,
after the trimming), so the TV moves the right mouth. audio/transmision/_textos.json keeps the text each take was made from: a take whose text changed is redone.
Talk under a question ("tono": "charla" on the event, Fabio's level "charla"): relaxed, no shouting.
"por_persona": {guest: [variants]} instead of "v": lines written for one guest each (their costume, inside jokes).
Gender: "genero" in the script ("m"/"f" per guest); in a line with {n}, {lo|la} picks the first for m, the second for f.
Every take ends with a throwaway line by the other voice that is cut off again: on its own the model
stops the audio at the last word's end (no decay: it sounds cut short). Then a short fade and a little silence.
The model's answers are kept in audio/crudo/ (with their timings), so the cutting can change later for free.
The booth ambience is not mixed in: the TV plays audio/sonidos/cabina.mp3 under everything.
"""
import base64, json, re, shutil, subprocess, tempfile, sys, urllib.request, urllib.error
from pathlib import Path

HERE = Path(__file__).parent
T = json.load(open(HERE / 'transmision.private.json', encoding='utf-8'))
opt = lambda n: sys.argv[sys.argv.index(n) + 1] if n in sys.argv else None
solo = opt('--solo').split(',') if opt('--solo') else list(T['pronuncia'])
eventos = opt('--eventos').split(',') if opt('--eventos') else list(T['eventos'])
OUT = HERE / 'audio/transmision'
VOZ = {'F': json.load(open(HERE / 'voz.json'))['voice_id'], 'L': json.load(open(HERE / 'voz-comentarista.json'))['voice_id']}
# The booth's intruder (I), if there is one: no accent, his delivery tags in his text.
if (HERE / 'voz-intruso.json').exists():
    VOZ['I'] = json.load(open(HERE / 'voz-intruso.json'))['voice_id']
ACC = '[strong Argentine accent] '
TAG = {'intriga': '[conspiratorial] ', 'comentario': '[excited] ', 'grito': '[shouting] ', 'charla': '[relaxed] '}
slug = lambda n: n.lower().replace(' ', '_')


def tomas():
    for ev in eventos:
        e = T['eventos'][ev]
        # Talk under a question: relaxed, Luciana too (her quick delivery is for the reactions).
        lu = '[relaxed] ' if e.get('tono') == 'charla' else '[speaking quickly] '
        if 'por_persona' in e:
            # Lines of a guest's own (their costume): <event>.<n>@<guest>.mp3, written for them alone.
            for g in solo:
                for vi, var in enumerate(e['por_persona'].get(g, []), 1):
                    ins = [{'text': ACC + (TAG[l[1]] if l[0] == 'F' else lu) + l[-1].replace('{n}', T['pronuncia'][g]), 'voice_id': VOZ[l[0]], 'who': l[0]}
                           for l in var]
                    yield OUT / f"{ev}.{vi}@{slug(g)}.mp3", ins
            continue
        for vi, var in enumerate(e['v'], 1):
            con_nombre = any('{n}' in l[-1] for l in var)
            for g in (solo if con_nombre else [None]):
                ins = []
                for l in var:
                    t = l[-1]
                    if g:
                        f = T['genero'][g] == 'f'
                        t = re.sub(r'\{([^{}|]*)\|([^{}|]*)\}', lambda m: m[2] if f else m[1], t).replace('{n}', T['pronuncia'][g])
                    pre = '[Castilian Spanish accent] ' if l[0] == 'I' else ACC + (TAG[l[1]] if l[0] == 'F' else lu)
                    ins.append({'text': pre + t, 'voice_id': VOZ[l[0]], 'who': l[0]})
                yield OUT / f"{ev}.{vi}{'@' + slug(g) if g else ''}.mp3", ins


def envolvente(f, desde, dur, w=0.025):
    """Loudness (dB) of the audio in w-second windows from `desde`."""
    import math, struct
    pcm = subprocess.run(['ffmpeg', '-loglevel', 'error', '-ss', f'{max(0, desde):.3f}', '-t', str(dur), '-i', str(f), '-ac', '1', '-ar', '16000',
                          '-f', 's16le', '-'], capture_output=True).stdout
    n, k = len(pcm) // 2, int(16000 * w)
    s = struct.unpack(f'{n}h', pcm[:n * 2])
    return [20 * math.log10(math.sqrt(sum(x * x for x in s[i:i + k]) / k) / 32768 + 1e-9) for i in range(0, n - k + 1, k)]


def quieto(f, marca, antes=0.15, despues=0.25, umbral=-42, run=3):
    """Where the last real line has died away: the first `run` windows of 25 ms in a row under `umbral`, looked for
    from a little before the throwaway line's start (`marca`, which the model may place late) to a little after."""
    desde = max(0, marca - antes)
    env = envolvente(f, desde, antes + despues + 0.1)
    for i in range(len(env) - run + 1):
        if all(x < umbral for x in env[i:i + run]):
            return desde + (i + 1) * 0.025
    return marca + 0.05


def acabar(src, dst):
    """A soft end: the last 60 ms fade out, then 0.3 s of silence (players start the next sound after it)."""
    dur = float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(src)], capture_output=True, text=True).stdout)
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', str(src), '-af', f'afade=t=out:st={max(0, dur - 0.06):.3f}:d=0.06,apad=pad_dur=0.3',
                    '-ac', '1', '-ar', '44100', '-b:a', '128k', str(dst)], check=True)


CRUDO = OUT.parent / 'crudo'


def montar(crudo, voice_segments, quien, path):
    """The take from the model's answer: each turn on its own, its pauses trimmed, joined back (timings follow
    from their lengths); the throwaway last line cut off where the last real one has died away. Returns the turns."""
    with tempfile.TemporaryDirectory() as d:
        d = Path(d)
        shutil.copy(crudo, d / 'raw.mp3')
        # each turn on its own, its pauses trimmed; then joined back: the timings follow from their lengths
        tur, t0, lst = [], 0.0, []
        segs = sorted(voice_segments, key=lambda v: v['start_time_seconds'])
        tira = [v for v in segs if v.get('dialogue_input_index') == len(quien)]
        segs = [v for v in segs if v.get('dialogue_input_index') != len(quien)]
        # The last real line ends where its voice has died away, in the gap before the throwaway line.
        fin = quieto(d / 'raw.mp3', tira[0]['start_time_seconds']) if tira else None
        for j, v in enumerate(segs):
            a, b = v['start_time_seconds'], (segs[j + 1]['start_time_seconds'] if j + 1 < len(segs) else fin)
            piece = d / f'{j}.wav'
            # -ss/-to on the input: as output options they'd count on the trimmed audio and slide into the next turn.
            subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-ss', str(a)] + (['-to', str(b)] if b else []) + ['-i', str(d / 'raw.mp3')] +
                           ['-af', 'silenceremove=start_periods=1:start_threshold=-40dB:stop_periods=-1:stop_duration=0.15:stop_threshold=-38dB:stop_silence=0.12',
                            '-ac', '1', '-ar', '44100', str(piece)], check=True)
            dur = float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(piece)],
                                       capture_output=True, text=True).stdout)
            who = quien[v['dialogue_input_index']] if v.get('dialogue_input_index') is not None else next(q for q, i in VOZ.items() if i == v['voice_id'])
            if tur and tur[-1][0] == who:
                tur[-1][2] = round(t0 + dur, 3)
            else:
                tur.append([who, round(t0, 3), round(t0 + dur, 3)])
            t0 += dur
            lst.append(piece)
        (d / 'l.txt').write_text(''.join(f"file '{x}'\n" for x in lst))
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', str(d / 'l.txt'),
                        '-ac', '1', '-ar', '44100', str(d / 'todo.wav')], check=True)
        acabar(d / 'todo.wav', path)
    return tur


def main():
    if '--recortar' in sys.argv:
        # Cut again from the kept answers (no credits): after changing montar/quieto/acabar.
        TUR = OUT / '_turnos.json'
        turnos = json.load(open(TUR))
        for j in sorted(CRUDO.glob('*.mp3.json')):
            meta = json.load(open(j))
            f = j.with_suffix('')
            turnos[f.name] = montar(f, meta['voice_segments'], meta['quien'], OUT / f.name)
        json.dump(turnos, open(TUR, 'w'), indent=0)
        print(len(list(CRUDO.glob('*.mp3.json'))), 'takes cut again')
        sys.exit()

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
        # The throwaway last line (by whoever isn't speaking last), cut off below.
        otro = 'L' if ins[-1]['who'] == 'F' else 'F'
        relleno = {'text': ACC + '[calm] Bueno, bueno.', 'voice_id': VOZ[otro]}
        body = {'inputs': [{'text': x['text'], 'voice_id': x['voice_id']} for x in ins] + [relleno], 'model_id': 'eleven_v3', 'language_code': 'es', 'settings': {'stability': 0.0}}
        req = urllib.request.Request('https://api.elevenlabs.io/v1/text-to-dialogue/with-timestamps?output_format=mp3_44100_128', data=json.dumps(body).encode(),
                                     headers={'xi-api-key': key, 'Content-Type': 'application/json'})
        try:
            res = json.load(urllib.request.urlopen(req, timeout=300))
        except urllib.error.HTTPError as e:
            print('stopped at', path.name, e.code, e.read()[:300].decode(errors='replace'))
            break
        # The model's answer as it came: it can be cut again without paying for it (recortar.py).
        CRUDO.mkdir(exist_ok=True)
        (CRUDO / path.name).write_bytes(base64.b64decode(res['audio_base64']))
        json.dump({'voice_segments': res['voice_segments'], 'quien': [x['who'] for x in ins]}, open(CRUDO / (path.name + '.json'), 'w'))
        tur = montar(CRUDO / path.name, res['voice_segments'], [x['who'] for x in ins], path)
        turnos[path.name] = tur
        json.dump(turnos, open(TUR, 'w'), indent=0)
        man[path.name] = firma(ins)
        json.dump(man, open(MAN, 'w'), ensure_ascii=False, indent=0)
        hechos += 1
        if hechos % 25 == 0:
            print(hechos, 'done', flush=True)
    print(hechos, 'new takes;', len(falta) - hechos, 'left')


if __name__ == '__main__':
    main()
