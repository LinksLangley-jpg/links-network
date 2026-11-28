// News clip reel/post builder (added 2026-11-06, Stephens sentencing). Usage: node tools/news-reel.mjs <cuts.json>
// cuts.json: clip (long source video), frame (headline-45 slide-1-4x5.png rendered with video_slot + transparent),
// out (dir), crop (ffmpeg crop of the video band inside a screen recording, e.g. "1206:610:0:972"),
// box [x,y,w,h] the clip must cover under the frame (headline-45 = 0,0,1080,1210), caption_top (y of the spoken
// caption block, 640 per CLAUDE.md), segments [[start,end],...] in SOURCE seconds (concatenated in order),
// captions [[src_start, src_end, "text with *teal* words"],...] in SOURCE seconds; the tool maps them onto the cut.
// Writes <out>/post.mp4 (1080x1350, the frame's size) and <out>/reel.mp4 (padded to 1080x1920, pad=1080:1920:0:285
// so Instagram's 4:5 feed crop shows exactly the post). Captions: white 58px Archivo 800, teal *words*, shadow,
// rendered by Chrome as transparent PNGs (same Google Fonts as the templates) and overlaid with enable=between().
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const cfg = JSON.parse(readFileSync(resolve(process.argv[2]), 'utf8'));
if (/[–—]/.test(JSON.stringify(cfg.captions))) { console.error('Refusing: a caption contains an en or em dash.'); process.exit(1); }
const out = resolve(ROOT, cfg.out); mkdirSync(resolve(out, 'captions'), { recursive: true });
// frameless mode (the owner 2026-11-06, "remove this and the date, captions below the video"): no headline frame, canvas 1080x1920,
// the clip covers box (e.g. [0,200,1080,1080]) and the captions sit under it on black. Only reel.mp4 is written.
const frame = cfg.frame ? resolve(ROOT, cfg.frame) : null;
const H = frame ? readFileSync(frame).readUInt32BE(20) : (cfg.canvas || 1920);
const SIZE = cfg.caption_size || 58;
const [bx, by, bw, bh] = cfg.box;
const FPS = cfg.fps || 30;
const ACC = cfg.accent || '#6DE8E0';  // caption highlight colour; city pages pass their own (2026-11-10), Langley default unchanged

// source time -> output time (null when the moment is cut)
let offsets = [], t = 0;
for (const [s, e] of cfg.segments) { offsets.push([s, e, t]); t += e - s; }
const map = (x) => { for (const [s, e, o] of offsets) if (x >= s - 1e-6 && x <= e + 1e-6) return o + (x - s); return null; };
const total = t;

// 1. caption PNGs
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\*(.+?)\*/g, '<em>$1</em>');
const caps = [];
// caption_stroke (2026-11-11, top 100: the owner 'stronger captions'): black outline N px behind the fill; default off
const STYLE = `${cfg.caption_stroke ? `.c{-webkit-text-stroke:${cfg.caption_stroke}px #000;paint-order:stroke fill;text-shadow:0 4px 10px rgba(0,0,0,.8)}` : ''}.c em{font-style:normal;color:${ACC}}${cfg.caption_style === 'dark' ? `.c{color:#0B0C0E;text-shadow:none}.c em{color:#0B0C0E;background:${ACC};border-radius:10px;padding:0 .14em;-webkit-box-decoration-break:clone}` : ''}`;
const CBASE = `text-wrap:balance;text-align:center;font:800 ${SIZE}px/1.15 'Archivo',sans-serif;color:#fff;text-shadow:0 2px 6px rgba(0,0,0,.75),0 0 2px rgba(0,0,0,.6);letter-spacing:-.005em`;
// batch_captions (2026-11-10, city Reels): every caption in ONE Chrome screenshot (bands of BAND px), sliced with ffmpeg,
// overlaid at caption_top - PAD. Same font/size/inset/wrap as the one-per-caption path; default off.
if (cfg.batch_captions) {
  const BAND = 420, PAD = 40, PER = 36, items = [];
  cfg.captions.forEach(([s, e, text], i) => {
    const a = map(s), b = map(Math.min(e, offsets.find(([ss, ee]) => s >= ss - 1e-6 && s <= ee + 1e-6)?.[1] ?? e));
    if (a == null || b == null) { console.warn('caption outside the cut, skipped:', text); return; }
    items.push({ i, text, a, b: Math.min(b, total) });
  });
  for (let p0 = 0; p0 < items.length; p0 += PER) {
    const page = items.slice(p0, p0 + PER), PH = page.length * BAND;
    const html = `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Archivo:wght@800&display=block" rel="stylesheet">
<style>html,body{margin:0;width:1080px;height:${PH}px;background:transparent;overflow:hidden}
.c{position:absolute;left:${cfg.caption_inset ?? 60}px;right:${cfg.caption_inset ?? 60}px;${CBASE}}${STYLE}</style></head><body>
${page.map((it, k) => `<div class="c" style="top:${k * BAND + PAD}px">${esc(it.text)}</div>`).join('\n')}</body></html>`;
    const tmp = resolve(out, 'captions', `page-${p0}.html`), png = resolve(out, 'captions', `page-${p0}.png`);
    writeFileSync(tmp, html);
    const shot = () => { const t0 = Date.now(); try { execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--virtual-time-budget=5000', `--window-size=1080,${PH}`,
      '--default-background-color=00000000', `--screenshot=${png}`, pathToFileURL(tmp).href], { stdio: 'ignore' }); } catch {}
      return existsSync(png) && statSync(png).mtimeMs >= t0 - 1000; };
    if (!shot() && !shot()) throw new Error('caption page render failed');
    page.forEach((it, k) => {
      const cp = resolve(out, 'captions', `cap-${it.i}.png`);
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', png, '-vf', `crop=1080:${BAND}:0:${k * BAND}`, '-pix_fmt', 'rgba', cp]);
      caps.push({ png: cp, a: it.a, b: it.b, y: cfg.caption_top - PAD });
    });
  }
}
// caption_bottom (opt-in, 2026-11-27, Crime Links): the caption block's BOTTOM edge sits at this y, so 1 or 2 lines both end just above
// the video. Only the one-PNG-per-caption path supports it; batch_captions ignores it. Without it, output is unchanged.
(cfg.batch_captions ? [] : cfg.captions).forEach(([s, e, text], i) => {
  const a = map(s), b = map(Math.min(e, offsets.find(([ss, ee]) => s >= ss - 1e-6 && s <= ee + 1e-6)?.[1] ?? e));
  if (a == null || b == null) { console.warn('caption outside the cut, skipped:', text); return; }
  const html = `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Archivo:wght@800&display=block" rel="stylesheet">
<style>html,body{margin:0;width:1080px;height:${H}px;background:transparent;overflow:hidden}
.c{position:absolute;left:${cfg.caption_inset ?? 60}px;right:${cfg.caption_inset ?? 60}px;${cfg.caption_bottom != null ? `bottom:${H - cfg.caption_bottom}px` : `top:${cfg.caption_top}px`};text-wrap:balance;text-align:center;font:800 ${SIZE}px/1.15 'Archivo',sans-serif;color:#fff;
text-shadow:0 2px 6px rgba(0,0,0,.75),0 0 2px rgba(0,0,0,.6);letter-spacing:-.005em}
.c em{font-style:normal;color:${ACC}}${cfg.caption_style === 'dark' ? `.c{color:#0B0C0E;text-shadow:none}.c em{color:#0B0C0E;background:${ACC};border-radius:10px;padding:0 .14em;-webkit-box-decoration-break:clone}` : ''}</style></head><body><div class="c">${esc(text)}</div></body></html>`;
  const tmp = resolve(out, 'captions', `cap-${i}.html`), png = resolve(out, 'captions', `cap-${i}.png`);
  writeFileSync(tmp, html);
  // Chrome 156 can exit non-zero on teardown after writing the PNG (2026-11-04): accept a fresh PNG, retry once otherwise
  const shot = () => { const t0 = Date.now(); try { execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--virtual-time-budget=5000', `--window-size=1080,${H}`,
    '--default-background-color=00000000', `--screenshot=${png}`, pathToFileURL(tmp).href], { stdio: 'ignore' }); } catch {}
    return existsSync(png) && statSync(png).mtimeMs >= t0 - 1000; };
  if (!shot() && !shot()) throw new Error('caption render failed: ' + text);
  caps.push({ png, a, b: Math.min(b, total) });
});

// 2. ffmpeg: trim + concat the segments, cover the box, frame on top, captions, then the reel pad
const n = cfg.segments.length;
let fc = '';
// a segment may carry its own crop as a 3rd element (e.g. to push the subject left so an inset fits on the right)
cfg.segments.forEach(([s, e, segCrop], i) => {
  const crop = segCrop || cfg.crop;
  fc += `[0:v]${crop ? `crop=${crop},` : ''}trim=${s}:${e},setpts=PTS-STARTPTS,fps=${FPS},scale=${bw}:${bh}:force_original_aspect_ratio=increase,crop=${bw}:${bh},setsar=1[v${i}];`;
  fc += `[0:a]atrim=${s}:${e},asetpts=PTS-STARTPTS,${cfg.mute ? 'volume=0,' : ''}afade=t=in:d=0.04,afade=t=out:st=${(e - s - 0.04).toFixed(3)}:d=0.04[a${i}];`;
});
fc += cfg.segments.map((_, i) => `[v${i}][a${i}]`).join('') + `concat=n=${n}:v=1:a=1[cv0]` + (H === 1920 ? '[ca];' : '[ca0];[ca0]asplit[ca][car];');
fc += `[cv0]null[cv];[cv]pad=1080:${H}:${bx}:${by}:${cfg.caption_style === 'dark' ? 'white' : 'black'}[base];` + (frame ? `[base][1:v]overlay=0:0[f0];` : `[base]null[f0];`);
const inputs = ['-i', resolve(ROOT, cfg.clip), ...(frame ? ['-i', frame] : [])];
const k0 = frame ? 2 : 1;
caps.forEach((c, i) => { inputs.push('-i', c.png); fc += `[f${i}][${i + k0}:v]overlay=0:${c.y || 0}:enable='between(t,${c.a.toFixed(3)},${c.b.toFixed(3)})'[f${i + 1}];`; });
// overlays (2026-11-06, Stephens photo in a circle for the first 6 s): [{png, x, y, start, end}] in OUTPUT seconds
let fi = caps.length;
for (const o of cfg.overlays || []) { inputs.push('-i', resolve(ROOT, o.png)); fc += `[f${fi}][${fi + k0}:v]overlay=${o.x}:${o.y}:enable='between(t,${o.start},${o.end})'[f${fi + 1}];`; fi++; }
const reelOnly = H === 1920;
fc += reelOnly ? `[f${fi}]null[reel]` : `[f${fi}]split[post][r0];[r0]pad=1080:1920:0:285:black[reel]`;
const enc = ['-c:v', 'libx264', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-pix_fmt', 'yuv420p',
  '-preset', 'medium', '-crf', '19', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart'];
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...inputs, '-filter_complex', fc,
  ...(reelOnly ? [] : ['-map', '[post]', '-map', '[ca]', ...enc, resolve(out, 'post.mp4')]),
  '-map', '[reel]', '-map', reelOnly ? '[ca]' : '[car]', ...enc, resolve(out, 'reel.mp4')], { stdio: 'inherit' });
console.log(`wrote ${out}/${reelOnly ? '' : 'post.mp4 + '}reel.mp4, ${total.toFixed(1)}s, ${caps.length} captions`);
