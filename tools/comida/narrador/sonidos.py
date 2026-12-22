#!/usr/bin/env python3
"""Music and sound effects for the big screen (ElevenLabs Music and Sound Effects).

  python3 -I sonidos.py [--solo name,name] [--otra]   → audio/maqueta/<name>.mp3 (skips the ones already there)

--otra makes them again. Prints the credits spent. Key: ~/.config/elevenlabs/key.
"""
import json, os, sys, time, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

OUT = Path(__file__).parent / 'audio/maqueta'
KEY = open(os.path.expanduser('~/.config/elevenlabs/key')).read().strip()
arg = lambda n: sys.argv[sys.argv.index(n) + 1] if n in sys.argv else ''
LOOP = ' Steady level from the first second to the last, no intro, no ending, made to loop. Instrumental.'

# name: (prompt, seconds)
MUSICA = {
    'mus-sala': ('Playful, festive Basque trikitixa accordion and tambourine over a chunky retro arcade synth bass and light drums, 118 bpm, friends arriving at a boozy lunch.' + LOOP, 40),
    'mus-pensar': ('Very sparse, quiet quiz-show thinking bed: soft pizzicato, muted marimba, a ticking hi-hat, 90 bpm, curious and slightly sneaky, stays in the background.' + LOOP, 30),
    'mus-apuesta': ('Sneaky casino heist groove: walking upright bass, finger snaps, brushed drums, muted trumpet stabs, 105 bpm, tense and cheeky.' + LOOP, 30),
    'mus-duelo': ('1990s arcade fighting game versus-screen theme: distorted guitar riff, slap bass, punchy drums, orchestral hits, 150 bpm, aggressive and fun.' + LOOP, 30),
    'mus-lava': ('Ominous volcano final-boss tension: low taiko drums, Basque txalaparta wooden percussion, deep brass drones, rising dread, 100 bpm.' + LOOP, 40),
    'mus-descanso': ('Lazy smoky lounge bossa nova for a drinks break: nylon guitar, brushed drums, vibraphone, upright bass, 95 bpm, relaxed and slightly tipsy.' + LOOP, 40),
    'mus-podio': ('Euphoric Spanish street brass band (charanga) at a village fiesta: trumpets, trombones, tuba, snare and bass drum, 140 bpm, victorious and rowdy.' + LOOP, 40),
}
# name: (prompt, seconds, loop)
EFECTOS = {
    # Under the radio, on its own channel: the commentators are at a ground.
    'amb-estadio': ('Inside a full football stadium during a calm spell of play, heard from the commentary box high in the stand: wide continuous crowd murmur, faint distant chanting and drums, no whistles, no goal, no announcer, perfectly even level', 30, True),
    'amb-estadio-vivo': ('Full South American football stadium heard from the commentary box: constant crowd singing in the distance with bass drums and trumpets, lively but far away, no goal, no announcer, perfectly even level', 30, True),
    'fx-estatica': ('Analog TV signal suddenly hijacked: loud white-noise static burst, electric zaps and warbling radio interference, then it cuts off', 3, False),
    'fx-portazo': ('A heavy wooden door kicked open and slamming hard against the wall, small room, one single violent bang', 2, False),
    'fx-hielo': ('Ice cubes dropped into a big glass, a generous pour of liquor and fizzy tonic, then two glasses clinking', 5, False),
    'fx-sintonia': ('Vintage AM football radio station ident: short bright brass fanfare with a tape-worn sound, ending on a bell', 5, False),
    'fx-dial': ('Old AM radio being tuned: static, whistles, snippets of distant stations, then locking onto a clear signal', 3, False),
    'fx-campana': ('Boxing ring bell, three fast hits, with an arena crowd roaring', 3, False),
    'fx-ko': ('Arcade fighting game knockout: huge slow-motion punch impact, deep boom, crowd gasp', 3, False),
    'fx-fichas': ('A big stack of casino chips pushed across a felt table, then coins clinking', 2, False),
    'fx-ovacion': ('Football stadium crowd erupting at a goal, horns and cheering', 5, False),
    'fx-uy': ('Football stadium crowd groaning "uuuuy" together after a near miss, then murmuring', 3, False),
    'fx-pitada': ('Stadium crowd whistling and booing in disapproval', 3, False),
    'fx-lava': ('Bubbling lava pit, thick slow bubbles, low rumble, crackling fire', 12, True),
    'fx-caida': ('Cartoon comic fall: descending slide whistle, then a heavy plop into thick bubbling lava and a hiss of steam', 3.5, False),
    'fx-irrintzi': ('A Basque irrintzi: one long, high, ululating festive shout that rises and breaks into laughter, outdoors', 4, False),
    'fx-cohete': ('Village fiesta firework rocket: whoosh up, loud single bang, crowd cheering', 4, False),
}


def call(path, body=None):
    req = urllib.request.Request('https://api.elevenlabs.io' + path, data=json.dumps(body).encode() if body else None,
                                 headers={'xi-api-key': KEY, 'Content-Type': 'application/json'})
    try:
        return urllib.request.urlopen(req, timeout=280).read()
    except urllib.error.HTTPError as e:
        raise RuntimeError(f'{e.code} {e.read()[:400]!r}') from None


def used():
    return json.loads(call('/v1/user/subscription'))['character_count']


def make(name):
    if name in MUSICA:
        prompt, secs = MUSICA[name]
        mp3 = call('/v1/music?output_format=mp3_44100_128', {'prompt': prompt, 'music_length_ms': int(secs * 1000), 'model_id': 'music_v2_5', 'force_instrumental': True})
    else:
        prompt, secs, loop = EFECTOS[name]
        mp3 = call('/v1/sound-generation?output_format=mp3_44100_128', {'text': prompt, 'duration_seconds': secs, 'loop': loop, 'prompt_influence': 0.5, 'model_id': 'eleven_text_to_sound_v3'})
    (OUT / f'{name}.mp3').write_bytes(mp3)


def one(name):
    try:
        make(name)
        return f'ok  {name}'
    except Exception as e:
        return f'!!  {name}: {e}'


# The Creator plan takes 2 requests at a time.
OUT.mkdir(parents=True, exist_ok=True)
todo = [n for n in [*MUSICA, *EFECTOS] if (not arg('--solo') or n in arg('--solo').split(',')) and ('--otra' in sys.argv or not (OUT / f'{n}.mp3').exists())]
before = used()
with ThreadPoolExecutor(2) as ex:
    for r in ex.map(one, todo):
        print(r, flush=True)
time.sleep(3)
print('credits spent:', used() - before)
