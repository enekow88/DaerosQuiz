# The lunch game ("Juego Preguntas Risa")

`build_quiz.py` turns everyone's facts into a quiz to import (Host → Import):

```bash
python3 -I tools/comida/build_quiz.py facts.private.json tools/comida/out/quiz.json [--seed 7] [--final 20]
```

- `guests`: the guest list. Phones join by tapping their name.
- `facts`: per guest, `[category, fact]` pairs. Each becomes "¿Quién …?" with 4
  names (the guest + 3 at random); the category is the hint shown while betting.
- `truth_or_lie`: per guest, `[claim, true|false]` → "¿Verdad o trola?".
- `numbers`: `[guest, category, question, value, unit]` → podium scoring (the 3
  closest score), ±10 % (at least ±1) catches the guest.
- `places`: `[guest, category, question, right place, [3 wrong places]]`.
- `likely`: "…se duerma en su propia boda" → "¿Quién es más probable que …?"
  with every guest as an option; the most voted loses 100.

Every question is a wager question about one guest (kept secret; nothing counts
for them, and they win 100 per player fooled if nobody catches them), except the
warm-up and "most likely to". The last `--final` questions are the final phase.
Settings: catch-up bets, 1000 starting points, no speed bonus.

`sample_facts.json` is made up. Keep real facts in `*.private.json` (git-ignored).
