# Rehearsal: a whole game in real browsers

Plays a quiz export with one TV (the presenter page, driven with the space bar)
and one phone per guest, tapping the real buttons. With `--chaos` it also
reloads a phone and the TV, drops the Wi-Fi for every phone, kills the server
(`kill -9`) mid-question and restarts it, lets a guest join late, kills a
phone for good (its player carries on from another phone) and taps Leave by
mistake. It checks that no page errors and that every phone ends on the score
the server has.

```bash
cd tools/rehearsal && npm install
# a host account on a throwaway database:
DATA_DIR=/tmp/dq-rehearsal DQ_ADMIN_PASSWORD=… npm run create-admin -- --email you@example.com
SIM_EMAIL=you@example.com SIM_PASSWORD=… node rehearse.mjs --quiz quiz.json \
  --url http://localhost:3104 --base /daerosquiz --out out/run1 --spawn /tmp/dq-rehearsal --chaos
python3 -I compose.py out/run1 out/run1.mp4 --speed 8   # TV + 12 phones side by side
```

`--spawn DIR` runs the server itself on that database (needed for the crash);
`--no-video` skips recording. `--fast [N]` (default 10) makes the script's own pauses (players thinking, the room laughing, the podium) N times shorter and the reading time 1 s: a whole game in a few minutes, for testing. `--sound` leaves the browsers unmuted (headless ones are muted by default): with `PULSE_SINK=<a null sink>` the TV's sound can be recorded from its monitor. `--gallery DIR` screenshots every screen (TV + a few phones) into DIR with a `gallery.json` manifest; its own waits stay real so animations settle. Needs a Chromium (`CHROME=…`, default `~/.local/bin/chromium`) and ffmpeg.

`--safari` makes the phones iPhones (SE, SE 3rd gen, 13, 16 Pro Max) on WebKit, Safari's engine; the TV stays on Chromium. It needs
Playwright's WebKit installed. It isn't a real iPhone: the lock screen and Safari's own bars still have to be tried on one. With it,
`--lock` freezes one phone's page for a minute, as a locked iPhone does, and checks that it comes back.

`--phoneshots` photographs the first four phones once on each kind of screen (`ph-<screen>-<phone>.png`) and notes with 📱 whatever is wider
than the screen, below it, or too small to tap.

`--gestures` has two phones go back three times, pull down, reload and go back again: none of it may take them out of the game.

`--covered` notes whatever is written on the TV that the commentators' window or the lava pit covers, all
game long (`covered.json` and a picture of each kind of screen; run it at 1920x1080 and 1280x720).
`--havoc` (with `--spawn`) kills the server and then reloads the TV the first time the game is in each kind of
screen, and checks that the same screen, scores and people come back. `--badnet` makes the radio's files hang or fail
the first time they're asked for: nothing may wait for a sound that doesn't come.
