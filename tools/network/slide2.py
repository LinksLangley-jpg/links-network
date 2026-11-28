#!/usr/bin/env python3
"""SLIDE 2 for the Links city carousels (spec v2.1, the owner 11-24 "like the Links Vancouver post"):
the news video or photo shown WHOLE over a blurred, darkened copy of itself, 1080x1350, with the city's logo, date, rule and wordmark.

  python3 tools/network/slide2.py --media clip.mp4|photo.jpg --out out/.../slide-2 --post posts/<handle>/PRIMARY-1-news.json \
      --date-tag "TUE NOV 24TH" [--label "VIDEO: GLOBAL NEWS"] [--caption "text with *red* words"] [--start 0] [--length 30]

Writes <out>.mp4 (video) or <out>.jpg (photo), plus <out>-still.jpg (frame for Facebook + the preview email) and prints JSON."""
import argparse, json, os, subprocess, sys
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
W, H = 1080, 1350

a = argparse.ArgumentParser()
a.add_argument('--media', required=True); a.add_argument('--out', required=True); a.add_argument('--post', required=True)
a.add_argument('--date-tag', default=''); a.add_argument('--label', default=''); a.add_argument('--caption', default='')
a.add_argument('--start', type=float, default=0); a.add_argument('--length', type=float, default=30)
o = a.parse_args()
primary = json.load(open(o.post))
is_video = o.media.lower().endswith(('.mp4', '.mov', '.m4v', '.webm'))

def probe(p):
    if is_video:
        r = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', p], capture_output=True, text=True)
        j = json.loads(r.stdout); s = j['streams'][0]
        return s['width'], s['height'], float(j.get('format', {}).get('duration', 0) or 0)
    from PIL import Image
    w, h = Image.open(p).size; return w, h, 0

mw, mh, dur = probe(o.media)
# the sharp media: full width; tall media is capped so it never runs into the logo or the rule
bw, bh = W, round(W * mh / mw / 2) * 2
if bh > 760: bh = 760; bw = round(760 * mw / mh / 2) * 2
bx = (W - bw) // 2
by = 230 if o.caption else (H - bh) // 2
box = [bx, by, bw, bh]

# overlay (transparent PNG) through the same renderer as every other post
os.makedirs(os.path.dirname(os.path.abspath(o.out)), exist_ok=True)
slug = os.path.basename(o.out) + '-overlay'
ov_json = os.path.join(os.path.dirname(os.path.abspath(o.out)), slug + '.json')
ov = {'square': True, 'h': H, 'date': 'slide2', 'template': 'blur-media', 'transparent': True, 'box': box,
      'logo': primary.get('logo'), 'accent': primary.get('accent'), 'credit': primary.get('credit'), 'date_tag': o.date_tag,
      'label': o.label, 'caption': o.caption}
json.dump(ov, open(ov_json, 'w'), ensure_ascii=False)
subprocess.run(['node', os.path.join(ROOT, 'render.mjs'), ov_json], cwd=ROOT, check=True, capture_output=True, timeout=180)
ov_png = os.path.join(ROOT, 'out', 'slide2', slug, 'slide-1-4x5.png')
if not os.path.exists(ov_png): sys.exit('overlay render failed')

# blurred background from the TOP 80% of the frame (burned in subtitles and name bars at the bottom smear into giant blobs otherwise)
bg = f"crop=iw:ih*0.8:0:0,scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},gblur=sigma=60,colorchannelmixer=rr=.34:gg=.34:bb=.34"
graph = f"[0:v]split=2[a][b];[a]{bg}[bg];[b]scale={bw}:{bh}:flags=lanczos[fg];[bg][fg]overlay={bx}:{by}[v1];[v1][1:v]overlay=0:0,format=yuv420p[v]"
if is_video:
    length = min(o.length, max(1, dur - o.start)) if dur else o.length
    out = o.out + '.mp4'
    cmd = ['ffmpeg', '-y', '-v', 'error', '-ss', str(o.start), '-t', str(length), '-i', o.media, '-i', ov_png, '-filter_complex', graph,
           '-map', '[v]', '-map', '0:a?', '-c:v', 'libx264', '-preset', 'slow', '-crf', '21', '-r', '30', '-c:a', 'aac', '-b:a', '128k',
           '-movflags', '+faststart', out]
    subprocess.run(cmd, check=True)
    still = o.out + '-still.jpg'
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-ss', str(min(2, length / 2)), '-i', out, '-frames:v', '1', '-q:v', '3', still], check=True)
else:
    out = o.out + '.jpg'
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', o.media, '-i', ov_png, '-filter_complex', graph, '-map', '[v]', '-frames:v', '1', '-q:v', '2', out], check=True)
    still = out
print(json.dumps({'file': out, 'still': still, 'box': box, 'video': is_video, 'seconds': round(length, 1) if is_video else 0}))
