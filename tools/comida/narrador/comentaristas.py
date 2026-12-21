#!/usr/bin/env python3
"""The two commentators' avatars (drawn, not photos): Fabio Goicoechea Celaya and Luciana Colucci Aguirre.

  ~/.local/share/avatar-venv/bin/python -I comentaristas.py [out.json]

Same shape as a guest's entry in the avatar pack (a head and a jaw cut like paper, geometry, outfit), so the
game's renderer draws and animates them like everyone else; para_juego.py adds them to the pack as
`_fabio` and `_luciana`. Default out: audio/comentaristas.json (next to the clips; not in git).
Each face is an SVG in a 1000×1000 square, rasterised with rsvg-convert to 260 px WebP like the photos.
"""
import base64, io, json, subprocess, sys
from pathlib import Path
from PIL import Image

HERE = Path(__file__).parent
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE / 'audio/comentaristas.json'
INK = '#2b2118'
CUT = 712  # the mouth line: above it the head, below it the jaw (which drops from the hinge)


def cara_fabio():
    piel, sombra, pelo = '#c98e68', '#a8704e', '#17110e'
    rizos = ''.join(f'<circle cx="{x}" cy="{y}" r="{r}"/>' for x, y, r in (
        (300, 260, 80), (380, 170, 90), (500, 140, 95), (620, 170, 90), (700, 260, 80), (250, 380, 70), (750, 380, 70),
        (330, 330, 70), (670, 330, 70), (440, 220, 70), (560, 220, 70), (265, 480, 55), (735, 480, 55)))
    fondo = f'''<g fill="{pelo}">{rizos}</g>
      <ellipse cx="282" cy="480" rx="38" ry="62" fill="{piel}" stroke="{INK}" stroke-width="10"/>
      <ellipse cx="718" cy="480" rx="38" ry="62" fill="{piel}" stroke="{INK}" stroke-width="10"/>'''
    cara = 'M300 330 C300 180 700 180 700 330 L708 600 C708 800 616 940 500 940 C384 940 292 800 292 600 Z'
    arriba = f'''
      <g fill="{pelo}"><circle cx="360" cy="290" r="62"/><circle cx="450" cy="262" r="58"/><circle cx="545" cy="262" r="58"/><circle cx="640" cy="290" r="62"/><circle cx="315" cy="360" r="40"/><circle cx="685" cy="360" r="40"/></g>
      <path d="M356 404 Q410 380 462 400 M538 400 Q590 380 644 404" fill="none" stroke="{pelo}" stroke-width="22" stroke-linecap="round"/>
      <path d="M372 462 Q410 436 450 462 M550 462 Q590 436 628 462" fill="none" stroke="{INK}" stroke-width="12" stroke-linecap="round"/>
      <path d="M376 476 Q410 490 446 476 M554 476 Q590 490 624 476" fill="none" stroke="{sombra}" stroke-width="6"/>
      <path d="M500 470 C490 530 468 566 474 590 C482 616 526 616 532 592" fill="{sombra}" stroke="{INK}" stroke-width="9" stroke-linejoin="round"/>
      <ellipse cx="360" cy="580" rx="44" ry="26" fill="#e07a6a" opacity=".35"/><ellipse cx="640" cy="580" rx="44" ry="26" fill="#e07a6a" opacity=".35"/>
      <path d="M370 640 Q500 700 630 640 L630 690 Q500 712 370 690Z" fill="#fff" stroke="{INK}" stroke-width="7" stroke-linejoin="round"/>
      <path d="M420 652 V700 M460 662 V708 M500 666 V710 M540 662 V708 M580 652 V700" stroke="#cfc6bb" stroke-width="4"/>
      <g transform="rotate(-7 500 628)">
        <path d="M390 640 C410 596 470 600 500 618 C530 600 590 596 610 640 C590 652 560 644 540 634 C520 646 480 646 460 634 C440 644 410 652 390 640Z" fill="{pelo}" stroke="{INK}" stroke-width="5"/>
        <rect x="582" y="600" width="64" height="26" rx="4" fill="#efe7c8" fill-opacity=".9" stroke="#b9ad86" stroke-width="3" transform="rotate(24 614 613)"/>
      </g>'''
    abajo = f'''
      <path d="M370 700 Q500 830 630 700 Z" fill="#5a1a1c" stroke="{INK}" stroke-width="8" stroke-linejoin="round"/>
      <path d="M392 708 Q500 770 608 708" fill="#fff" stroke="{INK}" stroke-width="5"/>
      <path d="M440 790 Q500 812 560 790" fill="none" stroke="#c0505a" stroke-width="10" stroke-linecap="round"/>
      <path d="M462 880 Q500 896 538 880" fill="none" stroke="{sombra}" stroke-width="8"/>'''
    return piel, fondo, cara, arriba, abajo, dict(hinge=[0.300, 0.716], boca=[0.500, 0.712], ojos=[[0.41, 0.462, 0.07], [0.59, 0.462, 0.07]],
                                                   nariz=[0.5, 0.59], top=0.05, cx=0.5, ancho=0.43, chin=0.94, rot=0, abre=16)


def cara_luciana():
    piel, sombra, pelo = '#f0cdb4', '#d9a88c', '#101014'
    ondas = 'M500 70 C300 70 210 220 215 420 C218 560 180 640 200 720 C215 790 175 850 205 920 C230 975 280 990 300 940 C320 900 290 860 310 820 L320 640 L680 640 L690 820 C710 860 680 900 700 940 C720 990 770 975 795 920 C825 850 785 790 800 720 C820 640 782 560 785 420 C790 220 700 70 500 70Z'
    fondo = f'''<path d="{ondas}" fill="{pelo}"/>
      <path d="M240 520 q30 40 0 80 q-30 40 0 80 M760 520 q-30 40 0 80 q30 40 0 80 M262 760 q24 40 0 80 M738 760 q-24 40 0 80" fill="none" stroke="#2b2b33" stroke-width="8" stroke-linecap="round"/>'''
    cara = 'M310 340 C310 190 690 190 690 340 L696 600 C696 790 606 920 500 920 C394 920 304 790 304 600 Z'
    arriba = f'''
      <path d="M300 440 C290 210 420 120 500 124 C580 120 710 210 700 440 C684 340 626 282 548 262 Q520 250 500 214 Q480 250 452 262 C374 282 316 340 300 440Z" fill="{pelo}"/>
      <path d="M500 128 V210" stroke="#2b2b33" stroke-width="6"/>
      <path d="M352 414 Q404 376 466 398 M534 398 Q596 376 648 414" fill="none" stroke="{pelo}" stroke-width="22" stroke-linecap="round"/>
      <ellipse cx="410" cy="470" rx="36" ry="26" fill="#fff" stroke="{INK}" stroke-width="7"/>
      <ellipse cx="590" cy="470" rx="36" ry="26" fill="#fff" stroke="{INK}" stroke-width="7"/>
      <circle cx="416" cy="472" r="15" fill="#4a2c1a"/><circle cx="596" cy="472" r="15" fill="#4a2c1a"/>
      <path d="M366 456 Q410 426 458 448 L476 434 M542 448 Q590 426 634 456 L652 438" fill="none" stroke="#111" stroke-width="10" stroke-linecap="round"/>
      <path d="M340 434 L476 442 Q480 514 410 516 Q348 514 340 474Z M524 442 L660 434 Q652 514 590 516 Q520 514 524 442Z" fill="#ffffff" fill-opacity=".12" stroke="#c4161c" stroke-width="14" stroke-linejoin="round"/>
      <path d="M340 434 L316 408 M660 434 L684 408" stroke="#c4161c" stroke-width="14" stroke-linecap="round"/>
      <path d="M476 474 Q500 462 524 474" fill="none" stroke="#c4161c" stroke-width="10"/>
      <path d="M500 506 C492 560 476 588 484 604 C494 618 514 616 522 606" fill="none" stroke="{sombra}" stroke-width="9" stroke-linecap="round"/>
      <ellipse cx="370" cy="590" rx="42" ry="22" fill="#e89a8a" opacity=".35"/><ellipse cx="630" cy="590" rx="42" ry="22" fill="#e89a8a" opacity=".35"/>
      <path d="M418 700 C448 672 484 682 500 692 C516 682 552 672 582 700 C552 712 448 712 418 700Z" fill="#c98a7c" stroke="{INK}" stroke-width="6"/>'''
    abajo = f'''
      <path d="M422 716 C450 768 550 768 578 716 Z" fill="#c98a7c" stroke="{INK}" stroke-width="6"/>
      <path d="M470 736 Q500 748 530 736" fill="none" stroke="#e8b8aa" stroke-width="6" stroke-linecap="round"/>
      <path d="M470 862 Q500 876 530 862" fill="none" stroke="{sombra}" stroke-width="7"/>'''
    return piel, fondo, cara, arriba, abajo, dict(hinge=[0.300, 0.716], boca=[0.500, 0.712], ojos=[[0.41, 0.47, 0.066], [0.59, 0.47, 0.066]],
                                                   nariz=[0.5, 0.58], top=0.07, cx=0.5, ancho=0.40, chin=0.92, rot=0, abre=20)


def webp(svg):
    png = subprocess.run(['rsvg-convert', '-w', '260', '-h', '260', '-f', 'png'], input=svg.encode(), capture_output=True, check=True).stdout
    b = io.BytesIO()
    Image.open(io.BytesIO(png)).save(b, 'WEBP', quality=90, method=6)
    return 'data:image/webp;base64,' + base64.b64encode(b.getvalue()).decode()


def piezas(dibujo):
    """The head (all above the mouth line + whatever never moves) and the jaw, each with a white paper edge."""
    piel, fondo, cara, arriba, abajo, geo = dibujo()
    defs = f'''<clipPath id="arr"><rect x="0" y="0" width="1000" height="{CUT}"/></clipPath>
      <clipPath id="aba"><rect x="0" y="{CUT - 4}" width="1000" height="{1000 - CUT + 4}"/></clipPath>
      <clipPath id="fuera"><rect x="0" y="{CUT + 10}" width="1000" height="{1000 - CUT - 10}"/></clipPath>
      <filter id="papel" x="-10%" y="-10%" width="120%" height="120%"><feMorphology in="SourceAlpha" operator="dilate" radius="18" result="d"/>
        <feFlood flood-color="#fff"/><feComposite in2="d" operator="in"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>'''
    svg = lambda body: f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000"><defs>{defs}</defs>{body}</svg>'
    # The paper edge goes round the whole face, then the jaw (with its edge) is taken out of the head:
    # no white line along the cut, on either piece.
    entera = f'<path d="{cara}" fill="{piel}" stroke="{INK}" stroke-width="10"/>'
    head = svg(f'''<defs><mask id="sinjaw"><rect width="1000" height="1000" fill="#fff"/>
        <g clip-path="url(#fuera)"><path d="{cara}" fill="#000" stroke="#000" stroke-width="48"/></g></mask></defs>
      <g mask="url(#sinjaw)"><g filter="url(#papel)">{fondo}{entera}{arriba}</g></g>''')
    jaw = svg(f'''<g clip-path="url(#aba)"><g filter="url(#papel)">{entera}{abajo}</g></g>''')
    return head, jaw, geo, piel


SUIT_F = """{
    camiseta: '#2d3a5c', pantalon: '#22293d', zapatos: '#1a1410',
    torso: () => `<path d="M80 16 L95 60 L110 16Z" fill="#f2efe8" stroke="#2b2118" stroke-width="2.5"/><path d="M90 26 L100 26 L104 86 L95 98 L86 86Z" fill="#c4161c" stroke="#2b2118" stroke-width="2.5" stroke-linejoin="round"/><path d="M80 16 L70 70 L95 60Z M110 16 L120 70 L95 60Z" fill="#3c4b74" stroke="#2b2118" stroke-width="2.5" stroke-linejoin="round"/>`,
  }"""
SUIT_L = """{
    camiseta: '#c4161c', pantalon: '#1c1c22', zapatos: '#1a1410', piel: '#f0cdb4',
    torso: () => `<rect x="80" y="2" width="30" height="9" rx="2" fill="#111"/><path d="M80 14 Q95 40 110 14 L112 26 Q95 56 78 26Z" fill="#1c1c22" stroke="#2b2118" stroke-width="2.5"/><path d="M78 26 L66 76 L95 58Z M112 26 L124 76 L95 58Z" fill="#a51014" stroke="#2b2118" stroke-width="2.5" stroke-linejoin="round"/><circle cx="95" cy="40" r="5" fill="#e9b730" stroke="#2b2118" stroke-width="2"/>`,
  }"""

gente = {}
for key, nombre, dibujo, traje, ropa in (('_fabio', 'Fabio', cara_fabio, SUIT_F, ('#2d3a5c', '#22293d')),
                                         ('_luciana', 'Luciana', cara_luciana, SUIT_L, ('#c4161c', '#1c1c22'))):
    head, jaw, geo, piel = piezas(dibujo)
    gente[key] = {'id': key.strip('_'), 'nombre': nombre, **geo, 'pielCara': piel, 'piel': piel, 'camiseta': ropa[0], 'pantalon': ropa[1],
                  'head': webp(head), 'jaw': webp(jaw), 'traje': traje, 'apodo': ''}
    (HERE / f'audio/{key.strip("_")}-cara.svg').write_text(head)
OUT.parent.mkdir(parents=True, exist_ok=True)
json.dump(gente, open(OUT, 'w'), ensure_ascii=False)
print(OUT, ', '.join(gente))
