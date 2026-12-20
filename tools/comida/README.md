# The lunch game ("Juego Preguntas Risa")

`build_quiz.py` turns everyone's facts into a quiz to import (Host → Import):

```bash
python3 -I tools/comida/build_quiz.py facts.private.json tools/comida/out/quiz.json [--seed 7] [--final 20] [--per-person 5]
```

- `guests`: the guest list. Phones join by tapping their name.
- The form asks each guest for 21 facts (5 manías, 3 liadas, 5 vergüenzas, 2+2
  foods, 2 fantasies, 2 curious facts), a number and a place: far more than fit. `--per-person` (5)
  picks that many per guest (facts, truth or lie, number, place), one category
  at a time; the rest go to
  `<out>.reserva.txt`. The script prints the game's length (~70 s a question).
- `facts`: per guest, `[category, fact]` pairs. Each becomes "¿Quién …?" with 4
  names (the guest + 3 at random); the category is the hint shown while betting.
- `truth_or_lie`: per guest, `[claim, true|false]` → "¿Verdad o trola?".
- `numbers`: `[guest, category, question, value, unit]` → podium scoring (the 3
  closest score), ±10 % (at least ±1) catches the guest.
- `places`: `[guest, category, question, right place, [wrong places]]`; with
  fewer than 3 wrong places the rest are other guests' places.
- `truth_or_lie` may hold a list per guest: `[[claim, true|false], …]`.
- `likely`: "…se duerma en su propia boda" → "¿Quién es más probable que …?"
  with every guest as an option; the most voted loses 100.

Every question is a wager question about one guest (kept secret; nothing counts
for them, and they win 100 per player fooled if nobody catches them), except the
warm-up and "most likely to". The last `--final` questions are the final phase.
Settings: catch-up bets, 1000 starting points, no speed bonus, nobody below 100
(`scoreFloor`: lost bets and the room's shame only take what's above it).

`sample_facts.json` is made up. Keep real facts in `*.private.json` (git-ignored).

## Collecting the facts: the Google Form

1. `form/crear_formulario.gs` creates the form. Easiest, from a phone: open the
   web app (`clasp deployments` lists it; URL
   `https://script.google.com/macros/s/<deployment id>/exec`, only the owner can
   open it), accept Google's permissions; the page shows the link, a ready
   message and a WhatsApp button. It creates the form once (id kept in the
   script properties; `olvidarFormulario` forgets it). Or in the editor: Run
   `crearFormulario`. `cd form && clasp push` uploads changes, then
   `clasp create-deployment` or update the existing one (`.clasp.json` is ignored).
2. Responses → the linked sheet → File → Download → CSV, then:

```bash
python3 -I tools/comida/form_to_facts.py respuestas.csv tools/comida/facts.private.json \
    --guests "Ana,Borja,…" --likely tools/comida/likely.txt
python3 -I tools/comida/build_quiz.py tools/comida/facts.private.json tools/comida/out/quiz.json
```

`form_to_facts.py` warns about what to fix by hand in the facts file (first
person, a name giving the answer away, places without 3 decoys, numbers that
aren't numbers, people who answered twice or not at all). The form's "most
likely to" ideas go to `facts.private.ideas.txt`, to copy into `likely.txt` if
they're good. `likely.txt` holds the prompts: comment out the unwanted ones with `#`.

## After the responses: adapting by hand (Claude)

`form_to_facts.py` only converts. Then the facts file is edited by hand, never
changing what a fact means: each answer is rewritten for its format (third
person, "¿Quién …?", short enough for a phone), and `truth_or_lie` is written
from the guests' own answers: a true one as told, or a lie with one detail
changed. Guests don't write truth-or-lie themselves.

