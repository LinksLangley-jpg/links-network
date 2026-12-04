// CTV footage for the Links city Reels (owner 11-25: more footage = more Reels).
// 11-28: YouTube blocks cloud servers ("Sign in to confirm you're not a bot"), so the clips now come from CTV's own website:
// ctvnews.ca/<city>/video/ lists every story as its own dated clip (title + description + an "axisId" for the Bell Media player),
// and yt-dlp's 9c9media extractor downloads it (tested from GitHub's Mac and Linux servers). No 43 minute newscast to cut up.
// Ceiling: CTV's web clips top out at 540p (YouTube gave 720p).
//   ctvReports(c, today, workDir) -> [{ id: 'ctv3', title, summary, start: 0, end: <seconds>, url, axis, aired, text }]
//   ctvClip(report, workDir) -> local mp4 path of that clip
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const YTDLP = process.env.YTDLP || path.join(os.homedir(), '.venvs/yt-dlp/bin/yt-dlp');
const WHISPER = process.env.WHISPER_PY || path.join(os.homedir(), '.venvs/mlx-whisper/bin/python');
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const MAX = 12;   // newest clips transcribed per city
// not news footage: forecasts, weather chats, live streams, promos
const SKIP = /weather|forecast|wxblast|\bwx\b|weather watchers|\blive\b|newscast|at six|at 6|trivia|contest|promo|sponsored|noon update|update for|things to know|top stories|headlines|ctv news [a-z .]+ (at|for) /i;
// 12-03: a ROUNDUP is not one story. "Small fire at Red Deer hospital | CTV News Red Deer for Dec. 3" is a 6 minute newscast named after
// its first item; a Reel about its fourth item (a Ford recall) was cut from the first (the fire). Roundups are skipped by name above
// and by length here: one report runs well under 4 minutes.
const MAX_SECONDS = 240;
const addDays = (d, n) => { const [y, m, dd] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10); };
const get = async (url) => { const r = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error(`${r.status} ${url}`); return r.text(); };
const unesc = (s) => String(s || '').replace(/\\u0026/g, '&').replace(/\\"/g, '"').replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"');
const meta = (html, prop) => unesc((html.match(new RegExp(`<meta[^>]+property="${prop}"[^>]+content="([^"]*)"`)) || [])[1]);

export async function ctvReports(c, today, work) {
  if (!c.ctv) return [];
  work = path.resolve(work);   // the downloads run from another folder: a relative path would send the files there
  mkdirSync(work, { recursive: true });
  const cache = path.join(work, 'ctv-reports.json');
  if (existsSync(cache)) return JSON.parse(readFileSync(cache, 'utf8'));
  const slug = c.ctv.toLowerCase();
  // 1. today's and yesterday's clips on the city's video page, newest first
  const list = await get(`https://www.ctvnews.ca/${slug}/video/`);
  const days = [today, addDays(today, -1)];
  const urls = [...new Set(list.match(new RegExp(`/${slug}/video/\\d{4}/\\d{2}/\\d{2}/[a-z0-9-]+/`, 'g')) || [])]
    .filter((u) => days.some((d) => u.includes(`/video/${d.replaceAll('-', '/')}/`)) && !SKIP.test(u))
    .sort().reverse().slice(0, MAX * 2);
  // 2. each clip page: title, description, player id, length
  const clips = [];
  for (const u of urls) {
    if (clips.length >= MAX) break;
    try {
      const html = await get(`https://www.ctvnews.ca${u}`);
      const axis = (html.match(/axisId":"(\d+)"/) || [])[1];
      const title = meta(html, 'og:title'), summary = meta(html, 'og:description') || title;
      if (!axis || !title || SKIP.test(title)) continue;
      const published = (html.match(/"display_date":"([0-9T:.\-]+Z)"/) || [])[1] || null;
      // CTV stamps clips in UTC: a 6 PM newscast clip reads as tomorrow. Local date in the city's own clock (macOS date, see daily.mjs)
      const aired = published ? String(execFileSync('date', ['-r', String(Math.floor(Date.parse(published) / 1000)), '+%F'], { env: { ...process.env, TZ: c.tz } })).trim()
        : u.match(/\d{4}\/\d{2}\/\d{2}/)[0].replaceAll('/', '-');
      clips.push({ url: `https://www.ctvnews.ca${u}`, axis, title, summary, aired, published });
    } catch {}
  }
  // 3. what is said in each clip (audio only, small fast model): the facts a post may use when the clip itself is the story
  const reports = [];
  for (const [i, k] of clips.entries()) {
    let text = '';
    try {
      const audio = path.join(work, `ctv-${k.axis}.m4a`), segFile = path.join(work, `ctv-${k.axis}.segments.json`);
      if (!existsSync(audio)) execFileSync(YTDLP, ['-q', '-f', 'ba[ext=m4a]/ba', '-o', audio, `9c9media:ctvnews_web:${k.axis}`], { timeout: 180000, cwd: os.tmpdir(), stdio: 'ignore' });
      if (!existsSync(segFile)) execFileSync(WHISPER, [path.join(ROOT, 'tools/transcribe.py'), audio, segFile, 'small'], { timeout: 600000, cwd: ROOT, stdio: 'ignore' });
      const segs = JSON.parse(readFileSync(segFile, 'utf8'));
      text = segs.map((s) => s[2]).join(' ').slice(0, 2500);
      // real length from the audio file (the page's "duration" field belongs to something else: it read 66 s on every clip)
      k.seconds = Math.round(Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', audio], { encoding: 'utf8' })) || (segs.length ? segs.at(-1)[1] : 0));
    } catch {}
    if (!text) continue;   // no transcript = the writer could not check it
    if ((k.seconds || 0) > MAX_SECONDS) continue;   // a whole newscast or a long interview, not one report
    reports.push({ id: `ctv${i + 1}`, title: k.title, summary: k.summary, start: 0, end: k.seconds || 60, url: k.url, axis: k.axis, aired: k.aired, published: k.published, text });
  }
  if (reports.length) writeFileSync(cache, JSON.stringify(reports, null, 1));   // nothing cached when empty: a catch-up run tries again
  return reports;
}

export function ctvClip(rep, work) {
  const out = path.join(work, `ctv-${rep.axis}.mp4`);
  if (!existsSync(out)) execFileSync(YTDLP, ['-q', '-f', 'bv*[height<=720]+ba/b[height<=720]/b', '--merge-output-format', 'mp4', '-o', out,
    `9c9media:ctvnews_web:${rep.axis}`], { timeout: 900000, cwd: os.tmpdir(), stdio: 'ignore' });
  if (!existsSync(out)) throw new Error('CTV clip download failed');
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {   // test: node tools/network/ctv.mjs calgarylinks 2026-11-28 <work dir>
  const cities = JSON.parse(readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), 'cities.json'), 'utf8'));
  console.log(JSON.stringify(await ctvReports(cities[process.argv[2]], process.argv[3], process.argv[4]), null, 1));
}
