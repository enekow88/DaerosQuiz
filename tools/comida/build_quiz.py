#!/usr/bin/env python3
"""Build a Daero's Quiz import file for the lunch game from everyone's facts.

  python3 -I build_quiz.py facts.json out.json [--seed 7] [--final 20] [--per-person 5] [--duel-every 3] [--duels 40]
                          [--questions 99] [--likely 99] [--survival 30]

One question in three is a wager question (the fact's category is the hint), so
a bet stays an event; the warm-up never. Person questions have 4 options: the subject + 3 random guests.
Each guest gave far more facts than the game has time for: --per-person picks
that many of each guest's questions (facts, truth or lie, number, place), one
category at a time, so a guest's picks mix kinds and topics; the rest are
listed as the reserve. Places without wrong options get three of the other
guests' places.
Duels: every --duel-every questions the leader picks two players for a 1 v 1,
best of 3. Their questions come from the facts left out ("whose is…?", 15 s,
no bet), up to --duels of them; the rest stays in the reserve.
Length: --questions caps the main questions (warm-up apart), taking them off the
guests with the most, one at a time, so everyone keeps about as many (the rest go
to the reserve); --likely caps the "most likely to" ones. Each duel takes 2–3 of
the --duels questions, so --duels sets how many duels there can be.
Last one standing: after the last question, lives by place (4 for 1st … 1 for the
last four) and up to --survival quick questions from what's still left ("whose
is…?", "truth or lie", 15 s): wrong costs a life, sudden death after 20, the last
one standing wins. 0 = no such round.
Every choice is random (--seed: another number, another game) and evens out how many
questions each guest gets, in each part and overall.
Questions about the same person are kept apart; "most likely to" questions
are spread through the game. The last --final questions are the final phase.
"""
import json
import os
import random
import re
import sys

args = sys.argv[1:]
src, out = args[0], args[1]
opt = lambda name, d: type(d)(args[args.index(name) + 1]) if name in args else d
seed, final_n, per_person = opt('--seed', 7), opt('--final', 20), opt('--per-person', 5)
duel_every, duel_max = opt('--duel-every', 3), opt('--duels', 40)
max_questions, max_likely = opt('--questions', 99), opt('--likely', 99)
survival_max = opt('--survival', 30)

data = json.load(open(src, encoding='utf-8'))
guests = data['guests']
rng = random.Random(seed)
ids = iter(range(10_000))
nid = lambda p: f'{p}{next(ids)}'


def base(prompt, hint, subject=None, points=100, wager=True, secs=20):
    q = {'id': nid('q'), 'prompt': prompt, 'image': None, 'timeLimitSec': secs, 'points': points, 'speedBonus': False, 'explanation': ''}
    if wager:
        q.update(wager=True, hint=hint)
    if subject:
        q['subject'] = subject
    return q


def option(text, correct):
    return {'id': nid('o'), 'text': text, 'image': None, 'correct': correct}


def person_q(subject, hint, fact, avoid=()):
    """`avoid`: guests the fact is also about ("a friend"): never among the options."""
    others = rng.sample([g for g in guests if g != subject and g not in avoid], 3)
    names = others + [subject]
    rng.shuffle(names)
    return {**base(person_q_text(fact), hint, subject), 'type': 'single', 'options': [option(n, n == subject) for n in names]}


def pick(facts, n):
    """n facts, taking one per category in turn (categories and facts in random order)."""
    by_hint = {}
    for f in facts:
        by_hint.setdefault(f[0], []).append(f)
    piles = list(by_hint.values())
    for pile in piles:
        rng.shuffle(pile)
    rng.shuffle(piles)
    chosen = []
    while len(chosen) < n and any(piles):
        for pile in piles:
            if pile and len(chosen) < n:
                chosen.append(pile.pop())
    return chosen


def person_q_text(fact):
    """A fact can be a whole question ("¿A quién…?") or the end of "¿Quién …?"."""
    return fact if fact.startswith('¿') else f'¿Quién {fact[0].lower() + fact[1:]}?'


def clues(where, text, subject=None):
    """What would give the answer away, or not fit. Says where, never the text: the organizer may be looking."""
    found = [g for g in guests if g != subject and re.search(rf'\b{re.escape(g)}\b', text, re.I)]
    if found or (not subject and any(re.search(rf'\b{re.escape(g)}\b', text, re.I) for g in guests)):
        print(f'  ! {where}: names a guest')
    if not subject and re.search(r'\b(se quedó|quedarse|está|estaba|es|era|iba|va|fue|salió|acabó|terminó|volvió|apareció)\s+(\w+[ai]d[oa]|sol[oa]|desnud[oa]|borrach[oa])\b', text, re.I):
        print(f'  ! {where}: a word may tell a man from a woman')
    if len(text) > 110:
        print(f'  ! {where}: long for the screens ({len(text)} characters)')


# Every guest's candidates, as (category, label for the reserve list, question).
cands = {}
add = lambda subject, hint, label, q: cands.setdefault(subject, []).append((hint, label, q))
for subject, facts in data['facts'].items():
    for k, (hint, fact, *avoid) in enumerate(facts, 1):
        clues(f'{subject}, fact {k} ({hint})', fact)
        add(subject, hint, fact, person_q(subject, hint, fact, *avoid))
for subject, claims in data.get('truth_or_lie', {}).items():
    # Written by hand from the guest's facts: a true one as told, or a lie with one detail changed and what really
    # happened, which the TV tells at the reveal.
    for k, (claim, true, *truth) in enumerate([claims] if isinstance(claims[0], str) else claims, 1):
        clues(f'{subject}, truth or lie {k}', claim, subject)
        if not true and not truth:
            sys.exit(f'{subject}: a lie without its truth (third value of its truth_or_lie entry)')
        add(subject, 'Verdad o trola', claim, {**base(f'¿Verdad o trola? {subject}: {claim}', 'Verdad o trola', subject), 'type': 'true_false', 'answer': true, 'explanation': '' if true else truth[0]})
for subject, hint, prompt, value, unit in data.get('numbers', []):
    # Podium: the 3 closest score; a guess within ±10 % (at least ±1) catches the subject.
    margin = max(1, round(abs(value) * 0.1))
    add(subject, hint, f'{prompt} {value} {unit}', {**base(f'{subject}: {prompt}', hint, subject, secs=30), 'type': 'number', 'answer': value, 'tolerance': margin, 'maxDistance': margin * 3, 'decimals': 0, 'unit': unit, 'slider': None, 'ranked': True})
all_places = list(dict.fromkeys(p[3] for p in data.get('places', [])))
for subject, hint, prompt, right, wrong in data.get('places', []):
    # No wrong options given: three of the other guests' places.
    others = [p for p in all_places if p.casefold() != right.casefold() and p not in wrong]
    wrong = (wrong + rng.sample(others, min(len(others), 3 - len(wrong))))[:3] if len(wrong) < 3 else wrong[:3]
    if len(wrong) < 3:
        print(f'  ! {subject}: place "{right}" has only {len(wrong)} wrong options; skipped')
        continue
    opts = [option(p, p == right) for p in wrong + [right]]
    rng.shuffle(opts)
    add(subject, hint, f'{prompt} {right}', {**base(f'{subject}: {prompt}', hint, subject), 'type': 'single', 'options': opts})

# Answers still to be written as truth or lie: not lost in silence.
if data.get('to_write'):
    n = sum(len(v) for v in data['to_write'].values())
    print(f'  ! {n} answers in "to_write" are not in the game: write them as truth_or_lie, then empty it')

questions, reserve, spare = [], [], []
for subject, mine in cands.items():
    chosen = pick(mine, per_person)
    questions += [q for _, _, q in chosen]
    spare += [(subject, hint, label, q) for hint, label, q in mine if all(q is not c[2] for c in chosen)]
likely = [
    {**base(f'¿Quién es más probable que {p.lstrip("…")}?', '¿Quién es más probable…?'), 'type': 'likely', 'shame': 100, 'options': [option(g, False) for g in guests]}
    for p in rng.sample(data.get('likely_guests', []), len(data.get('likely_guests', []))) + rng.sample(data.get('likely', []), len(data.get('likely', [])))
]
# The guests' own ideas first; the organizer's fill what's left.
likely = likely[:max_likely]
rng.shuffle(likely)
# Too many for the time: off the guests with the most questions, one at a time (they go to the reserve).
labels = {id(q): (subject, hint, label) for subject, mine in cands.items() for hint, label, q in mine}
while len(questions) + len(likely) > max_questions and questions:
    count = {}
    for q in questions:
        count[q.get('subject')] = count.get(q.get('subject'), 0) + 1
    most = max(count.values())
    who = rng.choice([k for k, n in count.items() if n == most])
    drop = rng.choice([q for q in questions if q.get('subject') == who])
    questions.remove(drop)
    spare.append((*labels[id(drop)], drop))
# How many questions each guest has so far. Duels and the finale draw from what's left: at random, always from
# a guest with the fewest. The game plays both pools in order, so whatever part gets played covers the guests evenly.
total = {g: 0 for g in cands}
for q in questions:
    total[q['subject']] += 1


def draw(kinds, n):
    """Up to n of the spare questions of these types, off `spare`, evenly over the guests, in playing order."""
    global spare
    left = {}
    for item in spare:
        if item[3]['type'] in kinds:
            left.setdefault(item[0], []).append(item)
    got, here = [], {}
    while len(got) < n and any(left.values()):
        # Fewest in this pool first (a round of everyone before anyone repeats), then fewest in the whole game.
        rank = lambda g: (here.get(g, 0), total[g])
        with_some = [g for g, v in left.items() if v]
        low = min(map(rank, with_some))
        who = rng.choice([g for g in with_some if rank(g) == low])
        got.append(left[who].pop(rng.randrange(len(left[who]))))
        here[who] = here.get(who, 0) + 1
        total[who] += 1
    used = {id(x[3]) for x in got}
    spare = [x for x in spare if id(x[3]) not in used]
    return [q for _, _, _, q in got]


# Duels: quick "whose is…?" questions.
duels = [{**q, 'id': nid('d'), 'timeLimitSec': 15, 'wager': False, 'hint': '', 'duel': True} for q in (draw(('single',), duel_max) if duel_every else [])]
# Last one standing: clear right-or-wrong questions.
room = 100 - 1 - len(questions) - len(likely) - len(duels)
survival = [{**q, 'id': nid('s'), 'timeLimitSec': 15, 'wager': False, 'hint': '', 'survival': True} for q in draw(('single', 'true_false'), min(survival_max, room))]
reserve = [f'{subject} · {hint}: {label}' for subject, hint, label, q in spare]

# Order: shuffle, then keep the same subject (or two "most likely") from coming back to back.
rng.shuffle(questions)
key = lambda q: q.get('subject') or q['type']
for _ in range(2000):
    bad = [i for i in range(1, len(questions)) if key(questions[i]) == key(questions[i - 1])]
    if not bad:
        break
    i = bad[0]
    j = rng.randrange(len(questions))
    questions[i], questions[j] = questions[j], questions[i]
# Spread "most likely to" evenly, in random order (similar prompts sit together in the file).
# Prompts sharing much of their wording (the three roundabouts) go as far apart as the shuffles allow.
words = lambda q: {w for w in q['prompt'].lower().split() if len(w) > 4}
similar = lambda a, b: len(words(a) & words(b)) / max(1, len(words(a) | words(b))) > 0.2
def closest(order):
    gaps = [j - i for i in range(len(order)) for j in range(i + 1, len(order)) if similar(order[i], order[j])]
    return min(gaps, default=len(order))
best = None
for _ in range(300):
    rng.shuffle(likely)
    if best is None or closest(likely) > closest(best):
        best = likely[:]
likely = best
step = (len(questions) + len(likely)) / max(1, len(likely))
for k, q in enumerate(likely):
    questions.insert(min(len(questions), round(step * k + step / 2)), q)

warm = {**base(data.get('warmup', 'Calentamiento'), '', wager=False, points=0, secs=20), 'type': 'true_false', 'answer': True}
questions = [warm] + questions[:99 - len(duels)]
# Bets on one question in three (the 3rd, 6th… after the warm-up): the rest are plain.
for k, q in enumerate(questions[1:]):
    if k % 3 == 2:
        q['wager'] = True
        q['hint'] = q.get('hint') or '¿Quién es más probable…?'
    else:
        q.pop('wager', None)
        q.pop('hint', None)
final_from = max(0, len(questions) - final_n + 1) if final_n else 0

doc = {
    'format': 'daerosquiz',
    'version': 1,
    'quiz': {
        'title': 'Txokoan 2026',
        'description': 'La comida',
        'language': 'es',
        'settings': {
            'speedWeight': 0, 'streakBonus': False, 'comebackBonus': False, 'readSeconds': 3, 'autoAdvance': False,
            'shuffleOptions': True, 'lockLobbyOnStart': False, 'leaderboardEvery': 3,
            'wagerMode': 'ladder', 'startScore': 1000, 'finalFrom': final_from, 'roster': guests, 'subjectBonus': 25, 'subjectAlways': True, 'scoreFloor': 100,
            'duelEvery': duel_every if duels else 0, 'duelSteal': 300, 'duelBetBonus': 100, 'duelWatchBonus': 50,
            # Drawn avatars for the duel's VS: DATA_DIR/avatars/txokoan2026.json on the server (caras/para_juego.py).
            'avatarPack': 'txokoan2026',
            # Last one standing: lives by place (1st, 2nd…; past the end, the last number).
            # The same at the end of both phases (they add up; the final phase starts level), and one more in the
            # second for a comeback: from the first phase's last 5 into the places that get more than one.
            'phaseLives': [3, 2, 2, 2, 2, 1] if survival and final_from > 1 else [], 'comebackLast': 5,
            # Two breaks for drinks, a minute each: two thirds into the first phase, and right after its lives.
            # One more before the lava, and a last one to say thanks.
            'restAt': [66, 100],
            'restFinal': True,
            'restThanks': True,
            'survivalLives': [3, 2, 2, 2, 2, 1] if survival else [], 'survivalSuddenAfter': 10, 'survivalReviveRun': 3, 'survivalReviveUntil': 10,
        },
        'questions': questions + duels + survival,
    },
}
os.makedirs(os.path.dirname(out) or '.', exist_ok=True)
json.dump(doc, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
kinds = {}
for q in questions:
    kinds[q['type']] = kinds.get(q['type'], 0) + 1
per = {}
for q in questions:
    if q.get('subject'):
        per[q['subject']] = per.get(q['subject'], 0) + 1
print(f'{len(questions)} questions, final phase from #{final_from}: {kinds}')
print('per person:', per)
print('per person, with the duel and finale pools:', total)
# A duel takes 2–3 of the duel questions: the pool runs out before the schedule does when it's small.
n_duels = min((len(questions) - 1) // duel_every, int(len(duels) / 2.5)) if duel_every and duels else 0
print(f'{len(duels)} duel questions; about {n_duels} duels of {len(guests)} guests (everyone needs {(len(guests) + 1) // 2})')
# ~55 s a question (read, answer, reveal; a bet or the standings every third), a duel ~3 min (pick, VS, 2–3 questions, result).
print(f'{len(survival)} last-one-standing questions (about 12–18 played, ~35 s each)')
print(f'about {round((len(questions) * 55 + n_duels * 180 + (16 * 40 if survival else 0) + 360) / 60)} minutes')
if reserve:
    path = os.path.splitext(out)[0] + '.reserva.txt'
    open(path, 'w', encoding='utf-8').write('\n'.join(reserve) + '\n')
    print(f'{len(reserve)} facts left out, in {path}')
