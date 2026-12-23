#!/usr/bin/env python3
"""The jabs at a reveal: Fabio builds the question's subject up, a pause, Luciana knocks them down (style: memory notes).

  python3 -I zascas.py quiz.json zascas.private.py [--cuenta] [--solo N,M]
  python3 -I zascas.py quiz.json empates.py        (E only: the tied vote's jabs)

zascas.private.py has Z = {question number: (fabio, luciana)}, V = {number of a "most likely": {guest: (fabio, luciana)}} and
G = {number of a "most likely": (fabio, luciana)}: one jab for whoever wins, without a name; and
E = [(fabio, luciana), …]: jabs for any vote tied at the top (voto_empate.<n>.mp3, n from 1).
Writes audio/transmision/zasca_<h>.1.mp3 (h = the question's reading, `voice.take`), or zasca_<h>.1@<guest>.mp3 on a vote, and
their turns in _turnos.json. A take longer than MAX is made again (twice at most; the shortest stays). One already there is kept.
Prints counts only: the lines are a secret for the host too.
"""
import base64, json, re, runpy, subprocess, sys, tempfile, urllib.error, urllib.request
from pathlib import Path

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))
import transmision as tr  # noqa: E402

args = [a for a in sys.argv[1:] if not a.startswith('--')]
doc = json.load(open(args[0], encoding='utf-8'))
qs = doc.get('quiz', doc)['questions']
data = runpy.run_path(args[1])
solo = {int(n) for n in sys.argv[sys.argv.index('--solo') + 1].split(',')} if '--solo' in sys.argv else None
KEY = (Path.home() / '.config/elevenlabs/key').read_text().strip()
TUR = tr.OUT / '_turnos.json'
ACC = '[strong porteño Argentine accent, Buenos Aires] '
FAB = '[passionate Argentine radio commentator, excited] '
LUC = '[deadpan, neutral, like reading a label] '
PAUSA, TEMPO, MAX = 0.45, 1.12, 8.0


def dicho(t):
    for n, d in tr.T['pronuncia'].items():
        t = re.sub(rf'\b{re.escape(n)}\b', d, t)
    return t


def largo(f):
    return float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(f)], capture_output=True, text=True, check=True).stdout)


def grabar(f_txt, l_txt, dst):
    ins = [{'text': ACC + FAB + dicho(f_txt), 'voice_id': tr.VOZ['F']}, {'text': ACC + LUC + dicho(l_txt), 'voice_id': tr.VOZ['L']},
           {'text': '[calm] Bueno.', 'voice_id': tr.VOZ['F']}]
    body = {'inputs': ins, 'model_id': 'eleven_v3', 'language_code': 'es', 'settings': {'stability': 0.0}}
    req = urllib.request.Request('https://api.elevenlabs.io/v1/text-to-dialogue/with-timestamps?output_format=mp3_44100_128', data=json.dumps(body).encode(),
                                 headers={'xi-api-key': KEY, 'Content-Type': 'application/json'})
    res = json.load(urllib.request.urlopen(req, timeout=300))
    tr.CRUDO.mkdir(exist_ok=True)
    crudo = tr.CRUDO / dst.name
    crudo.write_bytes(base64.b64decode(res['audio_base64']))
    json.dump({'voice_segments': res['voice_segments'], 'quien': ['F', 'L']}, open(tr.CRUDO / (dst.name + '.json'), 'w'))
    with tempfile.TemporaryDirectory() as d:
        mid = Path(d) / 'm.mp3'
        tur = tr.montar(crudo, res['voice_segments'], ['F', 'L'], mid)
        if len(tur) != 2 or [t[0] for t in tur] != ['F', 'L']:
            return None, None
        at = tur[1][1]
        # A beat before her line, then all of it a bit quicker (the turns move with it).
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', str(mid), '-af',
                        f'asplit[a][b];[a]atrim=0:{at}[x];[b]atrim={at},asetpts=PTS-STARTPTS[y];aevalsrc=0:d={PAUSA}:s=44100[z];[x][z][y]concat=n=3:v=0:a=1,atempo={TEMPO}',
                        '-ac', '1', '-ar', '44100', '-b:a', '128k', str(dst)], check=True)
    tur = [['F', 0.0, round(tur[0][2] / TEMPO, 3)], ['L', round((tur[1][1] + PAUSA) / TEMPO, 3), round((tur[1][2] + PAUSA) / TEMPO, 3)]]
    return tur, largo(dst)


tomas = {}  # file -> (fabio, luciana)
for n, (f, l) in data.get('Z', {}).items():
    if qs[n].get('type') == 'likely' or not qs[n].get('subject'):
        sys.exit(f'#{n}: not a question about someone')
    tomas[qs[n]['voice']['take'].replace('pregunta_', 'zasca_')] = (n, f, l)
for n, (f, l) in data.get('G', {}).items():
    if qs[n].get('type') != 'likely':
        sys.exit(f'#{n}: not a vote')
    tomas[qs[n]['voice']['take'].replace('pregunta_', 'zasca_')] = (n, f, l)
for i, (f, l) in enumerate(data.get('E', [])):
    tomas[f'voto_empate.{i + 1}.mp3'] = (-1, f, l)
for n, por in data.get('V', {}).items():
    if qs[n].get('type') != 'likely':
        sys.exit(f'#{n}: not a vote')
    for g, (f, l) in por.items():
        tomas[qs[n]['voice']['take'].replace('pregunta_', 'zasca_').replace('.mp3', f'@{g.lower().replace(" ", "_")}.mp3')] = (n, f, l)
turnos = json.load(open(TUR))
falta = [k for k, v in tomas.items() if (solo is None or v[0] in solo) and (k not in turnos or not (tr.OUT / k).exists())]
coste = sum(len(ACC) * 2 + len(FAB) + len(LUC) + 14 + len(tomas[k][1]) + len(tomas[k][2]) for k in falta)
print(f'{len(tomas)} jabs, {len(falta)} to make, about {coste} characters')
if '--cuenta' in sys.argv:
    sys.exit()
largos = []
for i, k in enumerate(falta):
    _, f, l = tomas[k]
    mejor = None
    for _ in range(3):
        prueba = tr.OUT / f'_prueba-{k}'
        try:
            tur, s = grabar(f, l, prueba)
        except urllib.error.HTTPError as e:
            sys.exit(f'stopped: {e.code} {e.read()[:200].decode(errors="replace")} (run it again to go on)')
        if tur and (mejor is None or s < mejor[1]):
            prueba.replace(tr.OUT / k)
            mejor = (tur, s)
        prueba.unlink(missing_ok=True)
        if mejor and mejor[1] <= MAX:
            break
    if not mejor:
        print(f'{i + 1}/{len(falta)}: no usable take')
        continue
    turnos = json.load(open(TUR))  # (another script may write it too)
    turnos[k] = mejor[0]
    json.dump(turnos, open(TUR, 'w'), indent=0)
    largos.append(mejor[1])
    if (i + 1) % 20 == 0:
        print(f'{i + 1}/{len(falta)} done')
if largos:
    print(f'{len(largos)} made, {min(largos):.1f}-{max(largos):.1f} s, {sum(s > MAX for s in largos)} over {MAX:.0f} s')
