#!/usr/bin/env python3
"""The hydration breaks, recorded apart: a private chat between the two, so its pauses are kept (transmision.py trims
them all) and the sounds of the table go under it (lighter, ice, a toast).

  python3 -I descansos.py graba [--tomas 2]   # new answers from the voice service → audio/descansos/<n>.<take>.mp3
  python3 -I descansos.py revisa              # what each one says against the script (speech to text) and how long it is
  python3 -I descansos.py monta 1=2 2=1 3=1   # break=take → audio/transmision/descanso_<n>.1.mp3 + descanso_<n>s.1.mp3 (without
                                              # what's said about the intruder, for a game he hasn't been in yet)
The script: descansos.private.json {"1": [[who, tags, text, gap after (s), "ibai"?, sound?, "@cue"?], …]}: @acerca, @mascerca, @beso, @tras, @pillados move the drawing (_escenas.json).
"""
import array, base64, difflib, json, re, subprocess, sys, tempfile, unicodedata, urllib.request, uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
from transmision import VOZ, OUT, ACC, acabar

HERE = Path(__file__).parent
G = json.load(open(HERE / 'descansos.private.json', encoding='utf-8'))
DIR = HERE / 'audio/descansos'
SON = DIR / 'son'
PAUSA, COLA = 0.32, '-42dB'  # how much of a pause inside a line stays; quieter than this, a line is over
RITMO, HUECOS = 1.05, 0.9  # a little quicker than the voices come: 60 to 90 s each
key = lambda: (Path.home() / '.config/elevenlabs/key').read_text().strip()
SONIDOS = {'mechero': ('flicking a zippo cigarette lighter open and lighting it, close microphone, dry', 1.6),
           'calada': ('a person exhaling cigarette smoke slowly, close microphone, dry', 1.6),
           'hielos': ('pouring a drink over ice cubes in a glass, close microphone', 2.6),
           'brindis': ('two glasses clinking in a toast, close, dry', 1.0),
           'tos': ('a heavy smoker coughing twice, close microphone, dry', 1.8),
           'beso': ('a loud passionate comedy kiss while glasses fall over and one breaks on the floor, a bottle rolls on a wooden table', 3.8),
           'vibra': ('a mobile phone vibrating on a wooden table, two buzzes, dry', 1.6),
           'freidora': ('an old metal deep fryer rattling and shaking on a table, oil bubbling', 2.2),
           'tapa': ('a metal lid popping off and clattering on the floor, comedy spring boing', 1.8),
           'bolsa': ('a huge heavy bag of ice cubes dropped on a table, ice crunching', 1.9),
           'golpecitos': ('two finger taps on a microphone, dry thumps', 1.0)}


def pide(url, body):
    r = urllib.request.Request('https://api.elevenlabs.io/v1/' + url, data=json.dumps(body).encode(), headers={'xi-api-key': key(), 'Content-Type': 'application/json'})
    return urllib.request.urlopen(r, timeout=300)


def dur(f):
    return float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(f)], capture_output=True, text=True).stdout)


def graba(tomas):
    SON.mkdir(parents=True, exist_ok=True)
    for n, (txt, s) in SONIDOS.items():
        if not (SON / f'{n}.mp3').exists():
            (SON / f'{n}.mp3').write_bytes(pide('sound-generation', {'text': txt, 'duration_seconds': s, 'prompt_influence': 0.6}).read())
    def una(nk):
        n, k = nk
        f, g = DIR / f'{n}.{k}.mp3', G[n]
        if f.with_suffix('.json').exists():
            return
        ins = [{'text': ('[Castilian Spanish accent] ' if w == 'I' else ACC) + tag + ' ' + t, 'voice_id': VOZ[w]} for w, tag, t, *_ in g]
        ins.append({'text': ACC + '[calm] Bueno, bueno.', 'voice_id': VOZ['L' if g[-1][0] == 'F' else 'F']})
        res = json.load(pide('text-to-dialogue/with-timestamps?output_format=mp3_44100_128', {'inputs': ins, 'model_id': 'eleven_v3', 'language_code': 'es', 'settings': {'stability': 0.0}}))
        f.write_bytes(base64.b64decode(res['audio_base64']))
        json.dump(res['voice_segments'], open(f.with_suffix('.json'), 'w'))
        print(f.name, round(dur(f), 1), 's', sum(len(i['text']) for i in ins), 'characters', flush=True)
    with ThreadPoolExecutor(3) as ex:
        list(ex.map(una, [(n, k) for n in G for k in range(1, tomas + 1)]))


def llano(s):
    s = unicodedata.normalize('NFD', re.sub(r'\[[^]]*\]', ' ', s).lower())
    return re.findall(r'[a-z0-9]+', ''.join(c for c in s if not unicodedata.combining(c)))


def oye(f, palabras=False):
    b = uuid.uuid4().hex
    campo = lambda n, v: f'--{b}\r\nContent-Disposition: form-data; name="{n}"\r\n\r\n{v}\r\n'.encode()
    body = campo('model_id', 'scribe_v1') + campo('language_code', 'spa') + f'--{b}\r\nContent-Disposition: form-data; name="file"; filename="a.mp3"\r\nContent-Type: audio/mpeg\r\n\r\n'.encode() + f.read_bytes() + f'\r\n--{b}--\r\n'.encode()
    r = urllib.request.Request('https://api.elevenlabs.io/v1/speech-to-text', data=body, headers={'xi-api-key': key(), 'Content-Type': f'multipart/form-data; boundary={b}'})
    res = json.load(urllib.request.urlopen(r, timeout=300))
    if palabras:
        return [(w['text'], w['start'], w['end']) for w in res['words'] if w['type'] == 'word']
    return re.sub(r'\([^)]*\)', ' ', res['text'])


def cortes(n, k):
    """Where each line starts in a take. The voice service's own marks can be off by several words, so the take is
    listened to: its words are matched with the script's, and each cut goes in the quietest moment between two lines."""
    raw, c = DIR / f'{n}.{k}.mp3', DIR / f'{n}.{k}.cortes.json'
    if c.exists():
        return json.load(open(c))
    guion = [(w, i) for i, l in enumerate(G[n]) for w in llano(l[2])] + [(w, len(G[n])) for w in ('bueno', 'bueno')]
    oidas = [(x, a, z) for w, a, z in oye(raw, True) for x in llano(w)]
    ini, fin = {}, {}
    for o, i, j, u, v in difflib.SequenceMatcher(None, [w for w, _ in guion], [w for w, _, _ in oidas], autojunk=False).get_opcodes():
        if o == 'insert' or u == v:
            continue
        for q in range(i, j):
            m = min(v - 1, u + (q - i) * (v - u) // (j - i))
            ini.setdefault(guion[q][1], oidas[m][1])
            fin[guion[q][1]] = oidas[m][2]
    pcm = array.array('h', subprocess.run(['ffmpeg', '-v', 'error', '-i', str(raw), '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], capture_output=True, check=True).stdout)
    out = [0.0]
    for i in range(1, len(G[n]) + 1):
        a, z = fin[i - 1] - 0.05, max(ini[i], fin[i - 1]) + 0.05
        if z - a < 0.2:
            a, z = a - 0.05, z + 0.05
        ts = [a + x * 0.01 for x in range(max(1, int((z - a) / 0.01) - 5))]
        e = [sum(abs(x) for x in pcm[int(t * 8000):int((t + 0.06) * 8000)]) for t in ts]
        bajo = min(e) * 1.5 + 200
        q = [t for t, x in zip(ts, e) if x <= bajo]
        out.append(round(q[len(q) // 2] + 0.03, 3))
    json.dump(out, open(c, 'w'))
    return out


def compara(f, texto):
    a, b = llano(texto), llano(oye(f))
    m = difflib.SequenceMatcher(None, a, b, autojunk=False)
    print(f.name, round(dur(f), 1), 's', f'{m.ratio():.0%}', [(' '.join(a[i:j]), ' '.join(b[k:l])) for o, i, j, k, l in m.get_opcodes() if o != 'equal'])


def piezas(n, k, d):
    """Each line on its own: its ends trimmed, a pause inside it kept up to a third of a second."""
    raw, total, out, ini = DIR / f'{n}.{k}.mp3', len(G[n]), [], cortes(n, k)
    for i in range(total):
        p = d / f'{i}.wav'
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-ss', str(ini[i]), '-to', str(ini[i + 1]), '-i', str(raw), '-af',
                        f'silenceremove=start_periods=1:start_threshold=-42dB:stop_periods=-1:stop_duration=0.35:stop_threshold=-42dB:stop_silence={PAUSA},'
                        f'areverse,silenceremove=start_periods=1:start_threshold={COLA},afade=t=in:d=0.03,areverse,atempo={RITMO}', '-ac', '1', '-ar', '44100', str(p)], check=True)
        out.append((p, dur(p)))
    return out


def labios(p):
    """How open the mouth is, 20 times a second (0 to 9), from how loud the line is there."""
    pcm = array.array('h', subprocess.run(['ffmpeg', '-v', 'error', '-i', str(p), '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], capture_output=True, check=True).stdout)
    e = [(sum(x * x for x in pcm[i:i + 400]) / 400) ** 0.5 for i in range(0, len(pcm), 400)]
    alto = sorted(e)[int(len(e) * 0.9)] or 1
    # What counts most is how much it stands out from the quietest moment around it: it closes between syllables.
    valle = [min(e[max(0, i - 2):i + 3]) for i in range(len(e))]
    return [0 if x < alto * 0.12 else min(9, max(1, round(9 * (0.3 * x + 0.95 * (x - v)) / alto))) for x, v in zip(e, valle)]


def monta(n, k):
    TUR = OUT / '_turnos.json'
    with tempfile.TemporaryDirectory() as d:
        d = Path(d)
        pz = piezas(n, k, d)
        ESC = OUT / '_escenas.json'
        escenas = json.load(open(ESC)) if ESC.exists() else {}
        VOZF = OUT / '_voz.json'
        voces = json.load(open(VOZF)) if VOZF.exists() else {}
        boca = [labios(p) for p, _ in pz]
        for sufijo, vale in (('', lambda l: True), ('s', lambda l: 'ibai' not in l[4:])):
            t, tur, ent, fil, esc = 0.0, [], [], [], []
            abre = []
            for (p, s), l, b in zip(pz, G[n], boca):
                if not vale(l):
                    continue
                son = next((x for x in l[4:] if x in SONIDOS), None)
                if tur and tur[-1][0] == l[0]:
                    tur[-1][2] = round(t + s, 3)
                else:
                    tur.append([l[0], round(t, 3), round(t + s, 3)])
                ent.append((p, t, 1.0))
                abre += [0] * (round(t * 20) - len(abre)) + b
                # What the drawing does, and when: '@beso' as the line ends (it's the pause after it), the others as it starts.
                esc += [[x[1:], round(t + s if x == '@beso' or x.endswith('_fin') else t, 3)] for x in l[4:] if x[0] == '@']
                t += s
                if son:
                    ent.append((SON / f'{son}.mp3', t + 0.05, 0.55))
                t += l[3] * (1 if '@beso' in l else HUECOS)
            args = [x for p, _, _ in ent for x in ('-i', str(p))]
            for i, (_, a, v) in enumerate(ent):
                fil.append(f'[{i}]aresample=44100,aformat=channel_layouts=mono,volume={v},adelay={int(a * 1000)}[x{i}]')
            fil.append(''.join(f'[x{i}]' for i in range(len(ent))) + f'amix=inputs={len(ent)}:normalize=0:duration=longest,alimiter=limit=0.95:level=0[o]')
            subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', *args, '-filter_complex', ';'.join(fil), '-map', '[o]', str(d / 'o.wav')], check=True)
            f = OUT / f'descanso_{n}{sufijo}.1.mp3'
            acabar(d / 'o.wav', f)
            turnos = json.load(open(TUR))
            turnos[f.name] = tur
            json.dump(turnos, open(TUR, 'w'), indent=0)
            escenas[f.name] = esc or [['pillados', tur[-1][1]]]
            json.dump(escenas, open(ESC, 'w'), indent=0)
            voces[f.name] = ''.join(map(str, abre))
            json.dump(voces, open(VOZF, 'w'), indent=0)
            print(f.name, round(dur(f), 1), 's', len(tur), 'turns')


if __name__ == '__main__':
    q = sys.argv[1]
    if q == 'graba':
        graba(int(sys.argv[3]) if '--tomas' in sys.argv else 2)
    elif q == 'revisa':
        with ThreadPoolExecutor(4) as ex:
            list(ex.map(lambda f: compara(f, ' '.join(l[2] for l in G[f.name[0]])), sorted(DIR.glob('[0-9].[0-9].mp3'))))
    else:
        for x in sys.argv[2:]:
            monta(*x.split('='))
