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
for them, and they win 25 per player who gets it wrong), except the
warm-up and "most likely to". The last `--final` questions are the final phase.
Settings: catch-up bets, 1000 starting points, no speed bonus, nobody below 100
(`scoreFloor`: lost bets and the room's shame only take what's above it).

`sample_facts.json` is made up. Keep real facts in `*.private.json` (git-ignored).

## Collecting the facts: the Google Form

1. `form/` is the questionnaire: an Apps Script web app, not a Google Form
   (a form can't check a PIN). Guests pick their name, choose a 4-digit PIN the
   first time and must give it again later (5 wrong tries lock the name for
   15 min); they can save halfway and come back. `formulario.gs` (server, field
   list = the CSV columns), `invitado.html` (the page), `nombres.gs` (guest
   list, git-ignored: the repo is public). `./deploy.sh` publishes two
   deployments of it: guests (anyone, no account) and admin (owner only,
   `…/exec?admin=1`: who has answered — never what —, the WhatsApp message,
   "olvidar PIN", and a button that mails the answers as a CSV to the owner
   for Claude to read from Gmail unopened: the organizer plays too).
2. The CSV (from that email), then:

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


## The questions, read aloud

```bash
python3 -I tools/comida/narrador/preguntas.py tools/comida/out/quiz.json   # --cuenta: only how much it is
python3 -I tools/comida/narrador/instalar.py                               # then import quiz.json
```

The commentators read every question and lead the game: each question carries its reading (`voice: {take, ms}`) and
its answer clock starts when they finish, however long it is. The TV tells the server how the reading goes
(`host:reading`); without radio or sound the intro lasts what the reading would have. Every reading is transcribed
and compared with its text, and made again if it doesn't match. After changing a question, run it again: only what
changed is recorded. It prints counts, never the questions (the organizer plays too).

## Playing from your own computer

`tools/comida/partida.sh` builds nothing and needs no internet: it serves the game, starts it again if it falls (the
game comes back paused where it was), keeps the computer awake, copies the database first and prints the TV's address.
Phones on the same Wi-Fi get in with the QR code. Behind another address, open the TV with `?join=https://…`.

## Hosting it on another server

Everything the game needs is in the code. Three things never go in git and
reach the server by hand:

1. **The avatar pack** (`txokoan2026.json`: the faces). Copy it to the
   server's data folder, `$DATA_DIR/avatars/txokoan2026.json` (default
   `DATA_DIR` is `~/.local/share/daerosquiz` of the user that runs it), over a
   private channel (scp, a USB stick), never GitHub, chat or mail:
   ```bash
   scp txokoan2026.json user@server:/path/to/DATA_DIR/avatars/
   ```
   No restart needed: it's read when a game opens. The quiz's
   `settings.avatarPack` is `txokoan2026`. Without the file the game works,
   just without the drawn people.
2. **The quiz** (`build_quiz.py`'s output): imported in the web app
   (Host → Import) by a host account on that server. It holds the answers:
   whoever imports it shouldn't be a player.
3. **The questionnaire's private files** (`form/nombres.gs`, `.despliegues`,
   `caras/`): stay on the organiser's machine; the server doesn't need them.

`client/public/avatars/render.js` (the drawing code, no faces or names) *is* in
git; regenerate it with `caras/para_juego.py` if the renderer changes.
