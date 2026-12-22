#!/usr/bin/env python3
"""The booth's intruder (key `_intruso` in the pack): a friend in clown make-up who barges into the broadcast.
Photo cut with caras/recortar.py (face pieces + geometry in the folder given); suit drawn here.

  python3 -I intruso.py <folder with *_head.png, *_jaw.png, *.json> [out.json]
"""
import base64, io, json, sys
from pathlib import Path
import numpy as np
from PIL import Image

HERE = Path(__file__).parent
src = Path(sys.argv[1])
out = Path(sys.argv[2]) if len(sys.argv) > 2 else HERE / 'audio/intruso.json'
v = json.loads(next(src.glob('*.json')).read_text())
im = {k: Image.open(next(src.glob(f'*_{k}.png'))) for k in ('head', 'jaw')}


def webp(i):
    b = io.BytesIO()
    i.resize((400, 400), Image.LANCZOS).save(b, 'WEBP', quality=90, method=6)
    return 'data:image/webp;base64,' + base64.b64encode(b.getvalue()).decode()


a = np.asarray(im['head'].getchannel('A')) > 128
n = a.shape[0]
top = np.nonzero(a.any(1))[0][0]
xs = np.nonzero(a[top + int(n * 0.14)])[0]
(x1, y1, _), (x2, y2, _) = v['ojos']
L = 'stroke="#2b2118" stroke-width="2.5" stroke-linejoin="round"'
TRAJE = """{
    camiseta: '#6b2f8f', pantalon: '#4a2168', zapatos: '#f4f1e6', piel: '#ece7df',
    torso: () => `<path d="M76 14 L95 78 L114 14Z" fill="#3f9b4f" LL/><path d="M84 14 L95 40 L106 14Z" fill="#e8862b" LL/>
      <path d="M95 34 L80 24 L80 46Z M95 34 L110 24 L110 46Z" fill="#ffd23a" LL/><circle cx="95" cy="34" r="5" fill="#e8322b" LL/>
      <circle cx="95" cy="56" r="3" fill="#ffd23a"/><circle cx="95" cy="68" r="3" fill="#ffd23a"/>
      <path d="M76 14 L58 40 L70 46 L64 56 L95 96 L78 40Z M114 14 L132 40 L120 46 L126 56 L95 96 L112 40Z" fill="#8a48b3" LL/>
      <g transform="translate(62 66)"><g fill="#fff8e7" LL><circle cx="0" cy="-8" r="6"/><circle cx="8" cy="-2" r="6"/><circle cx="5" cy="7" r="6"/><circle cx="-5" cy="7" r="6"/><circle cx="-8" cy="-2" r="6"/></g><circle r="5" fill="#ffd23a" LL/></g>`,
    manoDer: `<g transform="rotate(14 180 100)"><rect x="166" y="70" width="28" height="40" rx="3" fill="#fff" LL/><path d="M180 78 l3 7 7 0 -5 5 2 7 -7 -4 -7 4 2 -7 -5 -5 7 0Z" fill="#6b2f8f"/></g>`,
  }""".replace('LL', L)
g = {'id': 'intruso', 'nombre': v['nombre'], 'hinge': v['hinge'], 'boca': v['mouth'], 'rot': v['rot'], 'chin': v['chin'], 'ojos': v['ojos'], 'pielCara': '#ece7df',
     'top': round(top / n, 3), 'cx': round(float(xs.mean()) / n, 3), 'ancho': round(float(xs.max() - xs.min()) / n, 3),
     'nariz': [round((x1 + x2) / 2, 3), round(((y1 + y2) / 2 + v['mouth'][1]) / 2, 3)], 'abre': 20, 'bocaAncho': 3,
     'camiseta': '#6b2f8f', 'pantalon': '#4a2168', 'piel': '#ece7df', 'head': webp(im['head']), 'jaw': webp(im['jaw']), 'traje': TRAJE, 'apodo': ''}
out.write_text(json.dumps({'_intruso': g}, ensure_ascii=False))
print(out)
