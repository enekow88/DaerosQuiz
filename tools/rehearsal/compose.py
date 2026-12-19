#!/usr/bin/env python3
"""Put the recorded screens side by side: the TV big on the left, the 12
phones in a 4×3 grid on the right, each with its player's name.

  python3 -I compose.py RUN_DIR OUT.mp4 [--speed 1]
"""
import glob
import json
import os
import subprocess
import sys

run, out = sys.argv[1], sys.argv[2]
speed = float(sys.argv[sys.argv.index('--speed') + 1]) if '--speed' in sys.argv else 1.0
starts = json.load(open(os.path.join(run, 'starts.json')))
names = json.load(open(os.path.join(run, 'names.json')))
FONT = '/usr/share/fonts/TTF/DejaVuSans-Bold.ttf'


def video(d):
    files = sorted((f for f in glob.glob(os.path.join(run, d, '*.webm')) if not f.endswith('merged.webm')), key=os.path.getmtime)
    if not files:
        raise SystemExit(f'no video in {d}')
    return files[-1] if len(files) == 1 else files  # a closed-and-reopened tab leaves several


inputs, offsets = [], []
tv = video('tv')
inputs.append(tv if isinstance(tv, str) else tv[0])
offsets.append(starts['tv'])
for i in range(12):
    v = video(f'p{i + 1:02d}')
    if isinstance(v, list):
        # Several pages in one phone (tab closed and reopened): play them one after another.
        lst = os.path.join(run, f'p{i + 1:02d}', 'concat.txt')
        with open(lst, 'w') as f:
            f.writelines(f"file '{os.path.abspath(x)}'\n" for x in v)
        merged = os.path.join(run, f'p{i + 1:02d}', 'merged.webm')
        subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', lst, '-c', 'copy', merged], check=True)
        v = merged
    inputs.append(v)
    offsets.append(starts['phones'][i])

# Every recording starts when its browser context opened: line them up on the last one.
latest = max(offsets)
W, H = 2560, 1440
TVW, TVH = 1600, 900
PW, PH = 240, 427
args = ['ffmpeg', '-y', '-loglevel', 'error']
for f, o in zip(inputs, offsets):
    args += ['-ss', f'{(latest - o) / 1000:.3f}', '-i', f]
parts = [f'color=c=0x111318:s={W}x{H}:r=25[bg]', f'[0:v]scale={TVW}:{TVH},setpts=PTS-STARTPTS[tv]']
for i in range(12):
    label = names[i].replace("'", '')
    parts.append(
        f"[{i + 1}:v]scale={PW}:{PH},setpts=PTS-STARTPTS,"
        f"drawbox=x=0:y=ih-30:w=iw:h=30:color=black@0.6:t=fill,"
        f"drawtext=fontfile={FONT}:text='{label}':x=(w-tw)/2:y=h-24:fontsize=18:fontcolor=white[p{i}]"
    )
chain = '[bg][tv]overlay=0:270:shortest=0[b0]'
for i in range(12):
    x = TVW + (i % 4) * PW
    y = 80 + (i // 4) * (PH + 0)
    chain += f';[b{i}][p{i}]overlay={x}:{y}[b{i + 1}]'
label = "drawtext=fontfile=" + FONT + ":text='PC → TV (presentador)':x=20:y=230:fontsize=30:fontcolor=white"
chain += f';[b12]{label}' + (f',setpts=PTS/{speed}' if speed != 1 else '') + '[out]'
def duration(f):
    out = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], capture_output=True, text=True).stdout.strip()
    try:
        return float(out)
    except ValueError:
        # Live-recorded webm may lack a duration header: count the frames instead.
        out = subprocess.run(['ffprobe', '-v', 'error', '-count_packets', '-select_streams', 'v:0', '-show_entries', 'stream=r_frame_rate,nb_read_packets', '-of', 'csv=p=0', f], capture_output=True, text=True).stdout.strip().split(',')
        num, den = out[0].split('/')
        return int(out[1]) * int(den) / int(num)

# The whole game is on the TV recording: end with it.
total = duration(inputs[0]) - (latest - offsets[0]) / 1000
args += ['-filter_complex', ';'.join(parts) + ';' + chain, '-map', '[out]', '-t', f'{total / speed:.2f}',
         '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', '-pix_fmt', 'yuv420p', '-r', '25', out]
subprocess.run(args, check=True)
print('wrote', out)
