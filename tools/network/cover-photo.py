#!/usr/bin/env python3
"""Real news photo -> 1080x1350 cover photo for the news-tag template (spec v2.1).
  python3 tools/network/cover-photo.py <image url or file> <out.jpg> [--min 640]
Crops 4:5 around the faces (or what Apple Vision says draws the eye), keeps the subject in the TOP part of the frame (the headline
covers the bottom 40%), resizes with Lanczos. Refuses (exit 2) when the crop would come from fewer than --min real pixels of height:
a blown-up thumbnail looks cheap. Prints JSON {ok, src_w, src_h, crop_h, upscale, file, whole}; "whole" = the downloaded original."""
import json, os, subprocess, sys, tempfile, urllib.request
from PIL import Image, ImageFilter
HERE = os.path.dirname(os.path.abspath(__file__))
src, out = sys.argv[1], sys.argv[2]
MIN = int(sys.argv[sys.argv.index('--min') + 1]) if '--min' in sys.argv else 640
W, H = 1080, 1350

whole = os.path.splitext(out)[0] + '-whole.jpg'
if src.startswith('http'):
    req = urllib.request.Request(src, headers={'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/537.36 Chrome/131 Safari/537.36'})
    data = urllib.request.urlopen(req, timeout=30).read()
    tmp = tempfile.NamedTemporaryFile(suffix='.img', delete=False); tmp.write(data); tmp.close(); src_file = tmp.name
else: src_file = src
im = Image.open(src_file).convert('RGB')
os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
im.save(whole, quality=92)
sw, sh = im.size

# where the subject is (faces first, else saliency); coordinates 0..1 from the top left
try: f = json.loads(subprocess.run([os.path.join(HERE, 'bin', 'focus'), whole], capture_output=True, text=True, timeout=60).stdout)
except Exception: f = {'faces': [], 'salient': [0.25, 0.25, 0.5, 0.5]}
boxes = f.get('faces') or [f.get('salient') or [0.25, 0.25, 0.5, 0.5]]
x0 = min(b[0] for b in boxes); x1 = max(b[0] + b[2] for b in boxes); y0 = min(b[1] for b in boxes); y1 = max(b[1] + b[3] for b in boxes)
cx, cy = (x0 + x1) / 2 * sw, (y0 + y1) / 2 * sh

if sw / sh > W / H:   # wider than 4:5: full height, slide sideways to the subject
    ch = sh; cw = round(sh * W / H); left = min(max(0, round(cx - cw / 2)), sw - cw); top = 0
else:                 # taller: full width, subject at ~35% from the top (clear of the headline)
    cw = sw; ch = round(sw * H / W); left = 0; top = min(max(0, round(cy - ch * 0.35)), sh - ch)
res = {'ok': ch >= MIN, 'src_w': sw, 'src_h': sh, 'crop_h': ch, 'upscale': round(H / ch, 2), 'file': out, 'whole': whole}
if ch < MIN:
    print(json.dumps(res)); sys.exit(2)
crop = im.crop((left, top, left + cw, top + ch)).resize((W, H), Image.LANCZOS)
if H / ch > 1.3: crop = crop.filter(ImageFilter.UnsharpMask(radius=1.6, percent=60, threshold=2))
crop.save(out, quality=92)
print(json.dumps(res))
