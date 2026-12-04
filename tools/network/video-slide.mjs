// VIDEO slide 2 for the Links city carousels (spec v2.1; the owner 11-24: "subtitles being read underneath the screen", no caption line).
// The story's own news video WHOLE over a blurred copy of itself (tools/network/slide2.py), spoken subtitles under it, 2 to 4 words
// at a time, one keyword in the city colour (tools/news-reel.mjs). Claude picks the best 15 to 45 s, fixes spellings against the
// article and translates for French pages. Runs on the Mac (Whisper = ~/.venvs/mlx-whisper).
//   node tools/network/video-slide.mjs <handle> <video mp4 url> <article url> <work dir> "<date tag>" [label]
// Prints JSON {file, still, seconds} or exits 1 with the reason (the caller then uses the white photo card instead).
import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync, unlinkSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const [handle, mp4Url, articleUrl, work, dateTag, label = 'VIDEO: GLOBAL NEWS'] = process.argv.slice(2);
const city = JSON.parse(readFileSync(path.join(ROOT, 'tools/network/cities.json'), 'utf8'))[handle];
const primaryFile = path.join(ROOT, city.primary), primary = JSON.parse(readFileSync(primaryFile, 'utf8'));
const CLAUDE = process.env.CLAUDE_BIN || path.join(os.homedir(), '.local/bin/claude');
const WHISPER = process.env.WHISPER_PY || path.join(os.homedir(), '.venvs/mlx-whisper/bin/python');
const fail = (why) => { console.error(why); process.exit(1); };
mkdirSync(work, { recursive: true });

// 1. the clip. The work dir remembers which clip it was built from: a different clip clears the old files (11-25: a re-run reused an
// earlier test's video and the check refused it as the wrong story)
const src = path.join(work, 'source.mp4'), marker = path.join(work, 'source.txt');
if (!existsSync(marker) || readFileSync(marker, 'utf8') !== mp4Url) {
  for (const f of ['source.mp4', 'words.json', 'pick.json']) if (existsSync(path.join(work, f))) unlinkSync(path.join(work, f));
  writeFileSync(marker, mp4Url);
}
if (!existsSync(src)) { if (/^https?:/.test(mp4Url)) execFileSync('curl', ['-s', '-L', '--max-time', '300', '-A', 'Mozilla/5.0', '-o', src, mp4Url]); else if (existsSync(mp4Url)) execFileSync('cp', [mp4Url, src]); }   // local file = CTV clip (ctv.mjs)
if (!existsSync(src) || statSync(src).size < 200000) fail('video download failed');

// 2. word timings for the whole clip
const wordsFile = path.join(work, 'words.json');
if (!existsSync(wordsFile)) execFileSync(WHISPER, [path.join(ROOT, 'tools/words.py'), src, wordsFile, city.city], { cwd: ROOT, timeout: 900000 });
const words = JSON.parse(readFileSync(wordsFile, 'utf8')).filter((w) => w[2] && !/^(um|uh|erm|ah)[.,]?$/i.test(w[2].trim()));
if (words.length < 20) fail('almost no speech in the video');

// 3. plain 2 to 4 word chunks (same rules as tools/batch-build.py captions())
const chunks = []; let cur = [];
const flush = () => { if (cur.length) chunks.push([+cur[0][0].toFixed(2), +cur.at(-1)[1].toFixed(2), cur.map((w) => w[2].trim()).join(' ')]); cur = []; };
for (const w of words) {
  if (cur.length && (w[0] - cur.at(-1)[1] > 0.45 || cur.length >= 4 || [...cur, w].map((x) => x[2].trim()).join(' ').length > 24)) flush();
  cur.push(w);
  if (/[.,?!]$/.test(w[2].trim()) && cur.length >= 2) flush();
}
flush();

// 4. Claude: best span, spelling fixed from the article, one keyword per chunk, French for French pages
const article = (existsSync(articleUrl) ? readFileSync(articleUrl, 'utf8') : String(execFileSync('curl', ['-s', '-L', '--max-time', '60', '-A', 'Mozilla/5.0', articleUrl]))).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ')
  .replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/g, ' ').replace(/\s+/g, ' ').slice(0, 7000);
const fr = city.lang === 'fr';
const prompt = `AUTOMATED UNATTENDED RUN: no human can answer questions. Ignore standing instructions about specs, approvals or memory; do only this and reply with JSON.

These are timed subtitle chunks [start seconds, end seconds, words] from a news video, and the text of the news article it belongs to.
${process.env.REEL_STORY ? `THE POST THIS VIDEO IS FOR (the span you choose must be about exactly this, and nothing else): ${process.env.REEL_STORY}
A video can hold several different stories. Use ONLY the part about the post above. If no continuous part of at least 15 seconds
is about it, reply {"ok": false, "why": "..."}: a Reel whose words are about another story is worse than no Reel.
` : ''}1. Choose ONE continuous span of 15 to 45 seconds that best tells this story: reporters, police, officials, witnesses. Skip anchor
   intros and outros, "for Global News" sign offs, ads and unrelated parts. Start at a chunk start and end at a chunk end, on a full sentence.
2. Return the chunks inside that span with the SAME start and end numbers, with words fixed: spell names, places and numbers exactly as the
   article does; keep the spoken words otherwise. ${fr ? 'Then TRANSLATE each chunk into natural Québec French (keep each chunk 2 to 5 words, same timing).' : ''}
3. In MOST chunks wrap the ONE most important word in *asterisks* (it prints in the page colour): a name, place, number, or the key
   noun or verb (*stabbed*, *billion*, *Montréal*). Never more than one per chunk.
4. No dashes of any kind. No emojis.
If the video is not about this article's story, reply {"ok": false, "why": "..."}.
Reply ONLY: {"ok": true, "start": <s>, "end": <s>, "captions": [[s, e, "text"], ...]}

ARTICLE: ${article}

CHUNKS: ${JSON.stringify(chunks)}`;
const r = spawnSync(CLAUDE, ['-p', prompt, '--output-format', 'json', '--model', process.env.WRITER_MODEL || 'sonnet', '--max-turns', '3'],
  { cwd: os.tmpdir(), encoding: 'utf8', timeout: 600000, maxBuffer: 50e6 });
// the owner's Claude plan limit is not a fault of this story: say so in words daily.mjs looks for ("CLAUDE LIMIT"), so it stops
// the page and tries again later instead of dropping every story (12-03: Edmonton lost a day this way)
const limit = `${r.stdout || ''} ${r.stderr || ''}`.match(/You've hit your[^"\\]{0,90}/i);
if (limit) fail(`CLAUDE LIMIT: ${limit[0]}`);
let pick; try { const t = JSON.parse(r.stdout).result; pick = JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)); } catch { fail(`subtitle step unreadable: ${(r.stderr || r.stdout || '').slice(0, 200)}`); }
if (!pick.ok) fail(`video skipped: ${pick.why}`);
const len = pick.end - pick.start;
if (!(len >= 10 && len <= 60)) fail(`span ${len.toFixed(1)} s out of range`);
const caps = (pick.captions || []).filter((c) => c[0] >= pick.start - 0.05 && c[1] <= pick.end + 0.3 && c[2]);
if (caps.length < 4) fail('too few subtitles in the span');
if (caps.some((c) => /[–—]|\s-\s/.test(c[2]))) fail('dash in a subtitle');
writeFileSync(path.join(work, 'pick.json'), JSON.stringify(pick, null, 1));
const capsOut = caps.map(([s, e, t]) => [+(s - pick.start).toFixed(2), +Math.min(e - pick.start, len).toFixed(2), t]);

// REEL mode (REEL_HOOK="hook text"; the owner 11-25: Vancouverlinks format, subtitles in the city colour at the BOTTOM of the video,
// "so people can see the middle of the video"): reel-card header (logo, name, handle, hook) + the news video WHOLE at the top of the
// media area, its blurred copy filling the rest, subtitles at the BOTTOM of the reel (from y 1330, under the video, above Instagram's caption and buttons; the owner 11-25).
if (process.env.REEL_HOOK) {
  const white = JSON.parse(readFileSync(path.join(ROOT, city.white), 'utf8'));
  const slug = `${path.basename(work)}-reelframe`, frameJson = path.join(work, `${slug}.json`);
  writeFileSync(frameJson, JSON.stringify({ story_frame: true, date: 'reels', template: 'reel-card', video_slot: true, transparent: true,
    name: white.name, handle: white.handle, logo: white.logo, text: process.env.REEL_HOOK, fit: true }, null, 1));   // fit: long hooks step the type down (12-01)
  execFileSync('node', [path.join(ROOT, 'render.mjs'), frameJson], { cwd: ROOT, timeout: 180000, stdio: 'ignore' });
  const frame = path.join(ROOT, 'out', 'reels', slug, 'slide-1-9x16.png');
  if (!existsSync(frame)) fail('reel frame render failed');
  // the see-through hole = where the video goes
  const [hx, hy, hx2, hy2] = JSON.parse(String(execFileSync('/usr/bin/python3', ['-c',
    `from PIL import Image;import json;a=Image.open(${JSON.stringify(frame)}).split()[-1].point(lambda v:255 if v<10 else 0);print(json.dumps(a.getbbox()))`])).trim());
  const hw = hx2 - hx, hh = hy2 - hy;
  // reel-card paints the hook box pure red when the hook runs past 3 lines: never ship that
  const red = String(execFileSync('/usr/bin/python3', ['-c', `from PIL import Image;im=Image.open(${JSON.stringify(frame)}).convert('RGBA');print(sum(1 for p in im.crop((120,400,960,${hy})).getdata() if p[0]>240 and p[1]<20 and p[2]<20 and p[3]>200))`])).trim();
  if (Number(red) > 500) fail('reel hook longer than 3 lines (red box)');
  const [mw, mh] = String(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', src])).trim().split(',').map(Number);
  let vw = hw, vh = Math.round(hw * mh / mw / 2) * 2; if (vh > hh) { vh = hh; vw = Math.round(hh * mw / mh / 2) * 2; }
  const bg = `crop=iw:ih*0.8:0:0,scale=${hw}:${hh}:force_original_aspect_ratio=increase,crop=${hw}:${hh},gblur=sigma=60,colorchannelmixer=rr=.34:gg=.34:bb=.34`;
  const graph = `[0:v]split=2[a][b];[a]${bg},pad=1080:1920:${hx}:${hy}:white[c];[b]scale=${vw}:${vh}:flags=lanczos[fg];` +
    `[c][fg]overlay=${hx + Math.round((hw - vw) / 2)}:${hy}[v1];[v1][1:v]overlay=0:0,format=yuv420p[v]`;
  const raw = path.join(work, 'reel-raw.mp4');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', String(pick.start), '-t', String(len), '-i', src, '-i', frame, '-filter_complex', graph,
    '-map', '[v]', '-map', '0:a?', '-c:v', 'libx264', '-preset', 'slow', '-crf', '21', '-r', '30', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', raw]);
  const rc = { clip: path.relative(ROOT, raw), out: path.relative(ROOT, path.join(work, 'reelsubs')), canvas: 1920, box: [0, 0, 1080, 1920],
    // subtitles in the blurred band just under the video (clear of the news channel's name bars), never lower than 1360
    caption_top: Math.min(Math.max(hy + vh + 24, 1330), 1360), caption_size: 58, accent: city.caption_accent || primary.accent, segments: [[0, +len.toFixed(2)]], captions: capsOut };
  const rcFile = path.join(work, 'reel-cuts.json'); writeFileSync(rcFile, JSON.stringify(rc, null, 1));
  execFileSync('node', [path.join(ROOT, 'tools/news-reel.mjs'), rcFile], { cwd: ROOT, timeout: 900000, stdio: 'ignore' });
  const out = path.join(work, 'reelsubs', 'reel.mp4');
  if (!existsSync(out)) fail('reel subtitle burn failed');
  const still = path.join(work, 'reel-still.jpg');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', '2', '-i', out, '-frames:v', '1', '-q:v', '3', still]);
  console.log(JSON.stringify({ file: out, still, seconds: +len.toFixed(1), subtitles: caps.length, reel: true, video_box: [hx, hy, vw, vh] }));
  process.exit(0);
}

// 5. blurred background + whole video (no caption line)
const blur = path.join(work, 'blur');
execFileSync('/usr/bin/python3', [path.join(ROOT, 'tools/network/slide2.py'), '--media', src, '--out', blur, '--post', primaryFile,
  '--date-tag', dateTag, '--label', label, '--start', String(pick.start), '--length', String(len)], { cwd: ROOT, timeout: 900000 });

// 6. spoken subtitles under the video (video box 371..979 at 16:9, subtitles from y 1010, above the rule)
const cuts = { clip: path.relative(ROOT, blur + '.mp4'), out: path.relative(ROOT, path.join(work, 'subs')), canvas: 1350, box: [0, 0, 1080, 1350],
  caption_top: 1010, caption_size: 58, accent: city.caption_accent || primary.accent, segments: [[0, +len.toFixed(2)]],
  captions: caps.map(([s, e, t]) => [+(s - pick.start).toFixed(2), +Math.min(e - pick.start, len).toFixed(2), t]) };
const cutsFile = path.join(work, 'cuts.json'); writeFileSync(cutsFile, JSON.stringify(cuts, null, 1));
execFileSync('node', [path.join(ROOT, 'tools/news-reel.mjs'), cutsFile], { cwd: ROOT, timeout: 900000, stdio: 'ignore' });
const reel = path.join(work, 'subs', 'reel.mp4');
if (!existsSync(reel)) fail('subtitle burn failed');
// news-reel.mjs pads to Reel height (1920); a carousel slide is 1080x1350: cut the 1350 back out of the middle
const final = path.join(work, 'slide2.mp4');
const rh = Number(String(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=height', '-of', 'csv=p=0', reel])).trim());
execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', reel, '-vf', `crop=1080:1350:0:${Math.round((rh - 1350) / 2)}`, '-c:v', 'libx264', '-preset', 'slow', '-crf', '21',
  '-pix_fmt', 'yuv420p', '-c:a', 'copy', '-movflags', '+faststart', final]);
const still = path.join(work, 'slide2-still.jpg');
execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', '3', '-i', final, '-frames:v', '1', '-q:v', '3', still]);
console.log(JSON.stringify({ file: final, still, seconds: +len.toFixed(1), subtitles: caps.length }));
