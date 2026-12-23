#!/usr/bin/env python3
"""Fabio and Luciana read the quiz's questions aloud (they take turns): the thread of the game.

  python3 -I preguntas.py quiz.json [--cuenta] [--sin-repaso]

Writes audio/transmision/pregunta_<hash of the text>.1.mp3 for every question, notes who speaks when in
_turnos.json, and puts `voice: {take, ms}` in quiz.json: the answer clock starts when the reading ends, however
long it is. A question already recorded with the same words is kept, so it can be run again after changing some.
Readings of other quizzes are taken off the list. Then: instalar.py, and import quiz.json.

Every reading is transcribed and compared with its text (--sin-repaso: not); one that doesn't match is made again,
up to three times, and the best one stays. The questions are a secret for the host too: it only ever prints counts.
"""
import base64, difflib, hashlib, json, re, subprocess, sys, unicodedata, urllib.error, urllib.request
from pathlib import Path

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))
import transmision as tr  # noqa: E402

args = [a for a in sys.argv[1:] if not a.startswith('--')]
quiz = Path(args[0])
doc = json.load(open(quiz, encoding='utf-8'))
qs = doc.get('quiz', doc)['questions']
KEY = (Path.home() / '.config/elevenlabs/key').read_text().strip()
TUR = tr.OUT / '_turnos.json'
NOTAS = tr.OUT / '_preguntas.json'  # how well each reading matched (no text)
BIEN = 0.86


def texto(q):
    """What's read: the question as it's written, the names as they're said."""
    t = re.sub(r'\s+', ' ', q['prompt']).strip()
    for n, dicho in tr.T['pronuncia'].items():
        t = re.sub(rf'\b{re.escape(n)}\b', dicho, t)
    if q['type'] == 'true_false' and not t.startswith('¿') and not t.endswith('?'):
        t = t.rstrip('.') + '. ¿Verdadero o falso?'
    return t


def llano(t):
    t = unicodedata.normalize('NFD', t.lower())
    return re.sub(r'[^a-z0-9 ]', '', ''.join(c for c in t if unicodedata.category(c) != 'Mn')).split()


def parecido(t, f):
    r = subprocess.run(['curl', '-s', '-m', '120', '-K', '-', '-F', 'model_id=scribe_v2', '-F', 'language_code=es', '-F', 'tag_audio_events=false',
                        '-F', f'file=@{f}', 'https://api.elevenlabs.io/v1/speech-to-text'], input=f'header = "xi-api-key: {KEY}"', capture_output=True, text=True).stdout
    dicho = json.loads(r).get('text')
    if dicho is None:
        raise RuntimeError('no transcription')
    return difflib.SequenceMatcher(None, ''.join(llano(t)), ''.join(llano(dicho))).ratio()


def grabar(t, quien, f):
    otro = 'L' if quien == 'F' else 'F'
    # Clear and unhurried: they're reading for everyone (their usual shouting is for the reactions).
    ins = [{'text': tr.ACC + '[clear, engaging] ' + t, 'voice_id': tr.VOZ[quien]}, {'text': tr.ACC + '[calm] Bueno, bueno.', 'voice_id': tr.VOZ[otro]}]
    body = {'inputs': ins, 'model_id': 'eleven_v3', 'language_code': 'es', 'settings': {'stability': 0.5}}
    req = urllib.request.Request('https://api.elevenlabs.io/v1/text-to-dialogue/with-timestamps?output_format=mp3_44100_128', data=json.dumps(body).encode(),
                                 headers={'xi-api-key': KEY, 'Content-Type': 'application/json'})
    res = json.load(urllib.request.urlopen(req, timeout=300))
    tr.CRUDO.mkdir(exist_ok=True)
    crudo = tr.CRUDO / f.name
    crudo.write_bytes(base64.b64decode(res['audio_base64']))
    json.dump({'voice_segments': res['voice_segments'], 'quien': [quien]}, open(tr.CRUDO / (f.name + '.json'), 'w'))
    return tr.montar(crudo, res['voice_segments'], [quien], f)


def largo(f):
    return float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(f)], capture_output=True, text=True, check=True).stdout)


tomas = {}
for q in qs:
    if q['prompt'].strip():
        t = texto(q)
        tomas.setdefault('pregunta_' + hashlib.sha256(t.encode()).hexdigest()[:12] + '.1.mp3', t)
turnos = json.load(open(TUR))
notas = json.load(open(NOTAS)) if NOTAS.exists() else {}
falta = [f for f in tomas if f not in turnos or not (tr.OUT / f).exists()]
print(f'{len(qs)} questions, {len(tomas)} readings, {len(falta)} to make, {sum(len(tomas[f]) for f in falta)} characters')
if '--cuenta' in sys.argv:
    sys.exit()
repaso = '--sin-repaso' not in sys.argv
for i, f in enumerate(tomas):
    if f not in falta:
        continue
    quien, mejor = 'FL'[i % 2], None
    for _ in range(3 if repaso else 1):
        prueba = tr.OUT / f'_prueba-{f}'
        try:
            tur = grabar(tomas[f], quien, prueba)
        except urllib.error.HTTPError as e:
            sys.exit(f'stopped: {e.code} {e.read()[:200].decode(errors="replace")} (run it again to go on)')
        nota = parecido(tomas[f], prueba) if repaso else 0
        if mejor is None or nota > mejor[0]:
            prueba.replace(tr.OUT / f)
            mejor = (nota, tur)
        prueba.unlink(missing_ok=True)
        if nota >= BIEN:
            break
    notas[f], turnos[f] = round(mejor[0], 3), mejor[1]
    json.dump(turnos, open(TUR, 'w'), indent=0)
    json.dump(notas, open(NOTAS, 'w'), indent=0)
for f in [f for f in turnos if re.fullmatch(r'pregunta_[0-9a-f]{12}\.1\.mp3', f) and f not in tomas]:  # (not the event pregunta_fin)
    del turnos[f]
json.dump(turnos, open(TUR, 'w'), indent=0)
ms = []
for q in qs:
    q.pop('voice', None)
    if q['prompt'].strip():
        f = 'pregunta_' + hashlib.sha256(texto(q).encode()).hexdigest()[:12] + '.1.mp3'
        q['voice'] = {'take': f, 'ms': round(largo(tr.OUT / f) * 1000)}
        ms.append(q['voice']['ms'])
json.dump(doc, open(quiz, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
flojas = [f for f in tomas if notas.get(f, 1) < BIEN]
print(f'{len(ms)} questions with voice, {min(ms) / 1000:.1f}-{max(ms) / 1000:.1f} s; {len(flojas)} below {BIEN} when transcribed' + (f': {", ".join(flojas)}' if flojas else ''))
