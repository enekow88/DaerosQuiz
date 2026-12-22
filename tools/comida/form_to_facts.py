#!/usr/bin/env python3
"""Turn the Google Form's responses (CSV) into a facts file for build_quiz.py.

  python3 -I form_to_facts.py respuestas.csv facts.private.json \
      [--guests "Ana,Borja,…"] [--likely likely.txt] [--warmup "…"]

- The CSV is the form's responses sheet: File → Download → CSV.
- --guests: the full guest list, in order. Guests who did not fill the form
  still play (they just have no questions about them); names in the form that
  are not on the list are added with a warning. Default: everyone who answered.
- --likely: a text file with one "most likely to" prompt per line ("#" = comment).
- The form's own "most likely to" ideas are not used as they are: they go to
  <out>.ideas.txt; the good ones go by hand into "likely_guests", which come before the --likely file's.

Prints warnings for things worth fixing by hand in the output (first person,
the guest's own name in a fact, places without three decoys…).
"""
import csv
import json
import re
import sys

args = sys.argv[1:]
if len(args) < 2:
    sys.exit(__doc__)
src, out = args[0], args[1]
opt = lambda name, d=None: args[args.index(name) + 1] if name in args else d

warnings = []
warn = lambda who, msg: warnings.append(f'{who}: {msg}')


def clean(text):
    """One line, no trailing full stop (the builder adds the "?")."""
    text = re.sub(r'\s+', ' ', (text or '')).strip()
    return text.rstrip('.').strip()


def as_question(q):
    """"cuántos países…" → "¿Cuántos países…?"."""
    q = q.strip('¿?').strip()
    return '¿' + q[:1].upper() + q[1:] + '?'


def key(name):
    return clean(name).casefold()


rows = list(csv.DictReader(open(src, encoding='utf-8-sig', newline='')))
if not rows:
    sys.exit('The CSV has no responses.')
col = lambda row, title: clean(row.get(title, ''))
missing = [t for t in ('Tu nombre', 'Manía 1') if t not in rows[0]]
if missing:
    sys.exit(f'Not the form\'s CSV (missing columns: {", ".join(missing)}).')

# One response per person: the last one wins (the form allows editing, but people resend).
by_name = {}
for row in rows:
    name = col(row, 'Tu nombre')
    if name:
        if key(name) in by_name:
            name = by_name[key(name)][0]  # keep the first spelling of the name
            warn(name, 'answered more than once; using the last answer')
        by_name[key(name)] = (name, row)

guests = [clean(g) for g in opt('--guests', '').split(',') if clean(g)]
known = {key(g) for g in guests}
for k, (name, _) in by_name.items():
    if k not in known:
        if guests:
            warn(name, 'not on --guests; added to the guest list')
        guests.append(name)
        known.add(k)
canon = {key(g): g for g in guests}

# The form's sections (crear_formulario.gs): column → (hint shown while betting, how the answer becomes
# "¿Quién …?"). A template gets the answer with the words the form already says ("me encanta", "fantaseo con") cut off.
SECTIONS = (
    [(f'Manía {i}', 'Manías y TOCs', None) for i in range(1, 6)]
    + [(f'Liada {i}', 'Liadas', None) for i in range(1, 4)]
    + [(f'Vergüenza {i}', 'Me da vergüenza', None) for i in range(1, 6)]
    + [(f'Fantasea con {i}', 'Fantasías', 'fantasea con {}') for i in (1, 2)]
    + [('Ídolo o crush de adolescencia', 'Crush de adolescencia', 'tenía en la carpeta a {}')]
)
# These become "truth or lie", by hand: as told, or with one detail changed (food: loves ↔ can't stand).
TO_WRITE = (
    [(f'Dato curioso {i}', 'Dato curioso', None) for i in (1, 2)]
    + [(f'Comida que te encanta {i}', 'Comida', 'mataría por {}') for i in (1, 2)]
    + [(f'Comida que odias {i}', 'Comida', 'no soporta {}') for i in (1, 2)]
)
LEAD_IN = re.compile(r'^(me encanta(n)?|me flipa(n)?|odio|no soporto|fantaseo con|fantasea con|con|mi (crush|ídolo|idolo) era|me gustaba(n)?|estaba colad[oa] por|a)\s+', re.I)

FIRST_PERSON = re.compile(r'^(yo|me|mi|mis|nunca he|he|tengo|soy|estoy|fui|estuve)\b', re.I)


def check_text(who, what, text):
    if FIRST_PERSON.search(text):
        warn(who, f'{what} looks like first person: "{text}"')
    if re.search(rf'\b{re.escape(who)}\b', text, re.I):
        warn(who, f'{what} gives away the name: "{text}"')
    if len(text) > 110:
        warn(who, f'{what} is long ({len(text)} chars) for a phone: "{text}"')


facts, to_write, numbers, places, ideas = {}, {}, [], [], []
# Every answer exactly as it was written: the finished questions are checked against them.
originals = {}
for k, (raw_name, row) in by_name.items():
    who = canon[k]
    mine, later = [], []
    originals[who] = {c: v.strip() for c, v in row.items() if c and c != 'Tu nombre' and (v or '').strip()}
    for column, hint, template in SECTIONS + TO_WRITE:
        fact = col(row, column)
        if not fact:
            continue
        if template:
            fact = template.format(LEAD_IN.sub('', fact))
        check_text(who, column, fact)
        (mine if (column, hint, template) in SECTIONS else later).append([hint, fact])
    if mine:
        facts[who] = mine
    if later:
        to_write[who] = later

    q, value = col(row, 'Número — pregunta'), col(row, 'Número — respuesta').replace(',', '.')
    if q and value:
        try:
            n = float(value)
            if n != int(n):
                warn(who, f'number {value} is rounded to {round(n)}')
            if 0 <= n <= 3:
                warn(who, 'a number from 0 to 3 is guessed too easily; skipped')
                raise StopIteration
            check_text(who, 'number question', q)
            q = as_question(q)
            numbers.append([who, 'Números', q, int(round(n)), col(row, 'Número — unidad')])
        except StopIteration:
            pass
        except ValueError:
            warn(who, f'number answer "{value}" is not a number; skipped')

    # Its three wrong options, of the same kind, are written by hand (build_quiz.py fills in with the other guests' places).
    q, right = col(row, 'Sitio — pregunta'), col(row, 'Sitio — de verdad')
    if q and right:
        check_text(who, 'place question', q)
        places.append([who, 'Sitios', as_question(q), right, []])

    for line in (row.get('Ideas para "¿Quién es más probable que…?"', '') or '').splitlines():
        if clean(line):
            ideas.append(f'{clean(line)}    # {who}')

likely = []
if opt('--likely'):
    for line in open(opt('--likely'), encoding='utf-8'):
        line = line.split('#', 1)[0].strip()
        if line:
            likely.append('…' + line.lstrip('.…').strip().rstrip('?').strip())

if 0 < len({key(p[3]) for p in places}) < 4:
    warn('places', 'fewer than 4 different places: not enough wrong options')
for g in guests:
    if g not in facts:
        warn(g, 'no answers: no questions about them (they still play)')

doc = {'guests': guests, 'facts': facts, 'truth_or_lie': {}, 'to_write': to_write, 'numbers': numbers, 'places': places, 'likely_guests': [], 'likely': likely, 'originals': originals,
       'warmup': opt('--warmup', 'Calentamiento: ¿os habéis lavado las manos antes de comer?')}
json.dump(doc, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
if ideas:
    ideas_path = re.sub(r'\.json$', '', out) + '.ideas.txt'
    open(ideas_path, 'w', encoding='utf-8').write('\n'.join(ideas) + '\n')
    print(f'{len(ideas)} "most likely to" ideas from the form in {ideas_path}')

n_q = sum(len(f) for f in facts.values()) + sum(len(f) for f in to_write.values()) + len(numbers) + len(places) + len(likely)
print(f'{len(guests)} guests, {len(by_name)} answered; {n_q} questions '
      f'({sum(len(f) for f in facts.values())} facts, {sum(len(f) for f in to_write.values())} to write as truth or lie, {len(numbers)} numbers, '
      f'{len(places)} places, {len(likely)} most likely)')
for w in warnings:
    print('  !', w)
