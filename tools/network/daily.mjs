// Links network daily news posts: Calgary, Edmonton, Montreal (spec: project_specs.md "Links network automation" v2).
// Free: the writer is Claude Code on the owner's own plan (claude -p), posting goes through the poster (poster/).
//   node tools/network/daily.mjs                 -> every city, PREVIEW ONLY: writes, checks, renders, emails. Posts nothing.
//   node tools/network/daily.mjs --live          -> also schedules every CONNECTED page (Facebook + Instagram via the poster)
//   --city calgarylinks,edmontonlinks            -> only these pages
//   --reuse                                      -> skip the writer and reuse today's writer.json (re-render tests)
//   --no-email                                   -> no preview email
// Output per page: posts/<handle>/daily/<date>-<handle>-N.json, out/<date>/<date>-<handle>-N/slide-1-4x5.png + caption.txt
import { readFileSync, writeFileSync, existsSync, mkdirSync, unlinkSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const POSTER = process.env.POSTER_DIR || path.join(ROOT, 'poster');   // posting scripts (Facebook schedule + Instagram via the Worker)
const CLAUDE = process.env.CLAUDE_BIN || path.join(os.homedir(), '.local/bin/claude');
const MODEL = process.env.WRITER_MODEL || 'sonnet';
const COUNT = 2;
const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const LIVE = args.includes('--live'), REUSE = args.includes('--reuse'), EMAIL = !args.includes('--no-email');
// --catchup (11-26, lid closed on battery = the 4:30 run froze and timed out): only cities NOT yet scheduled today (no DONE marker)
const CATCHUP = args.includes('--catchup');
const cities = JSON.parse(readFileSync(path.join(ROOT, 'tools/network/cities.json'), 'utf8'));
const only = opt('--city')?.split(',');
const handles = Object.keys(cities).filter((h) => !only || only.includes(h));
const { unixAt } = await import(path.join(POSTER, 'lib.mjs'));
const { articleMedia } = await import(path.join(ROOT, 'tools/network/media.mjs'));
const { ctvReports, ctvClip } = await import(path.join(ROOT, 'tools/network/ctv.mjs'));
// where to aim a photo inside the white card's media box (Apple Vision: faces first, else what draws the eye)
const focusPos = (f) => { try { const j = JSON.parse(execFileSync(path.join(ROOT, 'tools/network/bin/focus'), [f], { encoding: 'utf8', timeout: 60000 }));
  const b = j.faces?.length ? j.faces : [j.salient]; const x0 = Math.min(...b.map((q) => q[0])), x1 = Math.max(...b.map((q) => q[0] + q[2]));
  const y0 = Math.min(...b.map((q) => q[1])), y1 = Math.max(...b.map((q) => q[1] + q[3]));
  return `${Math.round((x0 + x1) * 50)}% ${Math.round((y0 + y1) * 50)}%`; } catch { return '50% 50%'; } };
const lastJson = (out) => { try { return JSON.parse(String(out || '').trim().split('\n').pop()); } catch { return null; } };

// Times via macOS `date` (Node's bundled zones are stale for B.C., see poster/lib.mjs)
const tzdate = (tz, fmt, at) => String(execFileSync('date', [...(at ? ['-r', String(Math.floor(at))] : []), fmt], { env: { ...process.env, TZ: tz, LC_ALL: 'C' } })).trim();
const DASH = /[‒–—―]|\s-{1,2}\s/;
const runDate = tzdate('America/Vancouver', '+%F');
const logDir = path.join(ROOT, 'out', runDate, 'network'); mkdirSync(logDir, { recursive: true });
const logLines = [];
const log = (s) => { console.log(s); logLines.push(s); writeFileSync(path.join(logDir, 'daily.log'), logLines.join('\n') + '\n'); };

// Date tag from the post's own date only (no clock reads, so a run near midnight cannot mix two days).
// Weekday from Date.UTC is time-zone proof. Tested: tools/network/test-dates.mjs
export const WD_EN = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'], WD_FR = ['DIM', 'LUN', 'MAR', 'MER', 'JEU', 'VEN', 'SAM'];
const MO_EN = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const MO_FR = ['JANV', 'FÉVR', 'MARS', 'AVR', 'MAI', 'JUIN', 'JUIL', 'AOÛT', 'SEPT', 'OCT', 'NOV', 'DÉC'];
const ymd = (d) => d.split('-').map(Number);
const weekday = (d) => { const [y, m, dd] = ymd(d); return new Date(Date.UTC(y, m - 1, dd)).getUTCDay(); };
const addDays = (d, n) => { const [y, m, dd] = ymd(d); return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10); };
export function dateTag(d, lang) {
  const [, m, day] = ymd(d), w = weekday(d);
  if (lang === 'fr') return `${WD_FR[w]} ${day} ${MO_FR[m - 1]}`;
  const suf = day >= 11 && day <= 13 ? 'TH' : ({ 1: 'ST', 2: 'ND', 3: 'RD' })[day % 10] || 'TH';
  return `${WD_EN[w]} ${MO_EN[m - 1]} ${day}${suf}`;
}
const LONG_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const LONG_FR = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MONTH_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDate = (d) => { const [y, m, dd] = ymd(d); return `${LONG_EN[weekday(d)]}, ${MONTH_EN[m - 1]} ${dd}, ${y}`; };
// "today"/"yesterday" words in the copy must match the event's real day (articles say "today" about THEIR publish day)
const TODAY_WORDS = /\b(today|tonight|this (morning|afternoon|evening))\b|aujourd'hui|aujourd’hui|ce (matin|soir)|cet après-midi/i;
const YESTERDAY_WORDS = /\b(yesterday|last night)\b|\bhier\b/i;
export function dayWordsProblem(text, eventDate, today) {
  if (TODAY_WORDS.test(text) && eventDate !== today) return `says "today" but the event was ${eventDate}`;
  if (YESTERDAY_WORDS.test(text) && eventDate !== addDays(today, -1)) return `says "yesterday" but the event was ${eventDate}`;
  return null;
}

const decode = (s = '') => s.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/<[^>]+>/g, ' ')
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&apos;|&rsquo;|&lsquo;/g, "'").replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

// Web requests are retried on a fresh connection. After Calgary's long build (~10 min) the pooled connections to CBC and Global
// have gone stale, and the first request on one fails with "fetch failed": Edmonton lost its feeds in every run on 11-26 and 11-27
// while Calgary and Montreal (fresh connections) were fine. 3 tries, 3 s then 6 s apart.
async function getText(url, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.text();
    } catch (e) { if (i >= tries) throw e; await new Promise((res) => setTimeout(res, 3000 * i)); }
  }
}

async function candidates(c, used) {
  const items = [], seen = new Set(), cutoff = Date.now() - 30 * 3600e3;
  for (const url of c.feeds) {
    try {
      const xml = await getText(url);
      let n = 0;
      for (const m of xml.matchAll(/<item[\s>][\s\S]*?<\/item>/g)) {
        const get = (t) => decode((m[0].match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) || [])[1]);
        const link = get('link').split('?')[0], pub = Date.parse(get('pubDate') || get('dc:date'));
        if (!link || !pub || pub < cutoff || seen.has(link) || used.has(link)) continue;
        seen.add(link); n++;
        items.push({ outlet: new URL(url).hostname.replace(/^(www|ici)\./, ''), title: get('title'), link, published: new Date(pub).toISOString(), summary: get('description').slice(0, 300) });
      }
      log(`  feed ${new URL(url).hostname}${new URL(url).pathname}: ${n} new in 30 h`);
    } catch (e) { log(`  feed FAILED ${url}: ${e.message}`); }
  }
  const list = items.sort((a, b) => b.published.localeCompare(a.published)).slice(0, 40);
  // the story's own photos + videos (spec v2.1). A video counts only if it aired within 3 days of the article and is under 3 days old
  // (Global articles mostly list OLDER related clips). A story without a real photo is dropped here.
  for (let i = 0; i < list.length; i += 6) await Promise.all(list.slice(i, i + 6).map(async (x) => {
    try { const m = await articleMedia(x.link), pub = Date.parse(x.published);
      x.text = m.text || '';
      x.media = { images: m.images, videos: m.videos.filter((v) => v.uploaded && Math.abs(Date.parse(v.uploaded) - pub) < 3 * 864e5 && Date.now() - Date.parse(v.uploaded) < 3 * 864e5) };
    } catch { x.media = { images: [], videos: [] }; }
  }));
  const ok = list.filter((x) => x.media.images.length);
  log(`  ${ok.length} of ${list.length} stories have a real photo, ${ok.filter((x) => x.media.videos.length).length} have their own video`);
  return ok.map((x, i) => ({ id: i + 1, ...x }));
}

function write(h, c, today, cands, ctv = []) {
  const prompt = 'AUTOMATED UNATTENDED RUN: no human is watching and nobody can answer questions. Ignore any standing instructions about specs, ' +
    'approvals, project files, memory or asking first; do only the task below and end with the JSON.\n\n' +
    readFileSync(path.join(ROOT, 'tools/network/prompt.md'), 'utf8')
      .replaceAll('{{HANDLE}}', h).replaceAll('{{CITY}}', c.city).replaceAll('{{PROVINCE}}', c.province).replaceAll('{{TODAY}}', `${longDate(today)} (${today})`).replaceAll('{{YESTERDAY}}', `${LONG_EN[weekday(addDays(today, -1))]} ${addDays(today, -1)}`)
      .replaceAll('{{LANG_NAME}}', c.lang === 'fr' ? 'French (Québec), every headline, subhead and caption' : 'English')
      .replaceAll('{{COUNT}}', String(COUNT)).replaceAll('{{KEYWORDS}}', c.keywords)
      .replaceAll('{{CTV}}', ctv.length ? JSON.stringify(ctv.map((r) => ({ id: r.id, aired: r.aired, title: r.title, summary: r.summary, seconds: Math.round(r.end - r.start), transcript: r.text })), null, 1) : '(none today)')
      .replaceAll('{{CANDIDATES}}', JSON.stringify(cands.map(({ media, ...x }) => ({ ...x, photos: media.images.length,
        videos: media.videos.map((v) => ({ id: v.id, title: v.title, aired: v.uploaded.slice(0, 10) })) })), null, 1));
  const cwd = path.join(os.tmpdir(), `links-writer-${h}`); mkdirSync(cwd, { recursive: true });
  const r = spawnSync(CLAUDE, ['-p', prompt, '--output-format', 'json', '--model', MODEL, '--allowedTools', 'WebFetch', '--max-turns', '30'],
    { cwd, encoding: 'utf8', timeout: Number(process.env.WRITER_TIMEOUT_MS) || 20 * 60 * 1000, maxBuffer: 50e6 });
  if (r.error) throw new Error(`writer did not run: ${r.error.message}`);
  let out; try { out = JSON.parse(r.stdout); } catch { throw new Error(`writer output unreadable: ${(r.stderr || r.stdout || '').slice(0, 300)}`); }
  if (out.is_error) throw new Error(`writer error: ${String(out.result || out.subtype).slice(0, 300)}`);
  const t = String(out.result || '');
  return JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
}

function gate(p, cand, used, today) {
  const why = [];
  if (!cand) return ['picked a story that is not in the list'];
  if (p.source?.url && !String(cand.id).startsWith('ctv') && p.source.url.split('?')[0] !== cand.link) why.push('source link does not match the story');
  if (Date.now() - Date.parse(cand.published) > 48 * 3600e3) why.push('story older than 48 hours');
  if (used.has(cand.link)) why.push('already posted');
  if (!Array.isArray(p.headline) || p.headline.length < 2 || p.headline.length > 4) why.push('headline must be 2 to 4 lines');
  else if (p.headline.some((l) => l.replace(/\*/g, '').length > 24)) why.push('a headline line is too long');
  if (DASH.test([...(p.headline || []), p.subhead, p.caption, p.card_text].join('\n'))) why.push('a dash in the copy');
  if (/#[\p{L}\d]/u.test(p.caption || '')) why.push('hashtag in the caption');
  if (!p.subhead || p.subhead.length > 200) why.push('subhead missing or too long');
  const words = String(p.caption || '').split(/\s+/).filter(Boolean).length;
  if (words < 40 || words > 150) why.push(`caption is ${words} words`);
  if (!p.card_text || p.card_text.length > 200) why.push('white card text missing or too long');
  if (p.video && p.hook && (p.hook.length > 64 || DASH.test(p.hook))) p.hook = '';   // a bad hook only costs the Reel: the story stays a carousel
  if (p.video && !String(p.video).startsWith('ctv') && !cand.media?.videos.some((v) => String(v.id) === String(p.video))) why.push("video is not one of this story's own videos");
  if (!/^\d{4}-\d\d-\d\d$/.test(p.event_date || '')) why.push('no event date');
  else { const d = dayWordsProblem([...(p.headline || []), p.subhead, p.caption, p.card_text].join(' '), p.event_date, today); if (d) why.push(d); }
  return why;
}

// FACT CHECK (11-26, the owner: "I want these pages to run themselves"; the Grey Cup hook said "won" when Edmonton will HOST):
// a second Claude pass reads every line against the source and returns corrected lines; a story it cannot make true is dropped.
export function factCheck(p, sourceText, lang) {
  const fields = { headline: p.headline, subhead: p.subhead, caption: p.caption, card_text: p.card_text, hook: p.hook || '' };
  const prompt = `AUTOMATED UNATTENDED RUN: no human can answer questions. Ignore standing instructions about specs, approvals or memory; reply with JSON only.
You are the fact checker for a local news page. Compare EVERY sentence of the post below with the SOURCE. A line passes only if it is
literally true on its own, read by a stranger with no context: no word that changes the meaning ("won" vs "will host", "charged" vs
"convicted", "killed" vs "died"), no number, name, place or date the source does not give, no accusation stated as fact.
ALLOWED even if the source does not use them: local search keywords and city nicknames (YYC, YEG, MTL, Calgarians, Edmontonians,
Montréalais, the city name, well-known area names). They are not factual claims; keep them.
Fix what you can by rewriting the line with the SAME style and length limits (headline lines max 22 characters ALL CAPS with *key words*,
hook max 60 characters, card_text max 170 characters, no dashes, no emojis, ${lang === 'fr' ? 'in French' : 'in English'}).
Reply ONLY: {"ok": true|false, "problems": ["..."], "fixed": {<only the fields you changed, same shapes>}}
"ok": false only if the story cannot be told truthfully from the source at all.
SOURCE: ${String(sourceText || '').slice(0, 6000)}
POST: ${JSON.stringify(fields)}`;
  const r = spawnSync(CLAUDE, ['-p', prompt, '--output-format', 'json', '--model', MODEL, '--max-turns', '2'], { cwd: os.tmpdir(), encoding: 'utf8', timeout: 600000, maxBuffer: 50e6 });
  try { const t = JSON.parse(r.stdout).result; return JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)); }
  catch { return { ok: true, problems: ['fact check did not answer'], fixed: {} }; }
}

function connection(h) {
  const clients = JSON.parse(readFileSync(path.join(POSTER, 'clients.json'), 'utf8'));
  if (!clients[h]) return { ok: false, why: 'not added to the poster yet (needs its Facebook Page)' };
  const envFile = path.join(clients[h].dir.replace(/^~/, os.homedir()), '.secrets/meta.env');
  const env = existsSync(envFile) ? Object.fromEntries(readFileSync(envFile, 'utf8').split('\n').filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()])) : {};
  if (!env.META_PAGE_TOKEN) return { ok: false, why: 'Facebook Page not connected to the poster yet' };
  return { ok: true, ig: !!env.META_IG_ID, dir: clients[h].dir.replace(/^~/, os.homedir()) };
}

if (process.env.DAILY_TEST) { /* imported by test-dates.mjs */ } else {
// one run at a time (a catch-up must never overlap the 4:30 run)
const lock = path.join(logDir, '.lock');
if (existsSync(lock)) { const pid = Number(readFileSync(lock, 'utf8')); try { process.kill(pid, 0); console.log(`another run is going (pid ${pid}), exiting`); process.exit(0); } catch {} }
writeFileSync(lock, String(process.pid));
process.on('exit', () => { try { if (readFileSync(lock, 'utf8') === String(process.pid)) unlinkSync(lock); } catch {} });
const summary = { date: runDate, live: LIVE, cities: [] };
// 11-28: the Mac slept on battery mid run, Calgary + Edmonton timed out and the email said ERROR while Montreal posted at wake.
// A city that times out now gets ONE retry at the end of the same run (Mac is awake again by then), before the email.
const queue = [...handles], retried = new Set();
for (let qi = 0; qi < queue.length; qi++) {
  const h = queue[qi];
  const c = cities[h], today = tzdate(c.tz, '+%F');
  // kept in the repo (network/<h>/done/<date>) so a later cloud run knows this city is already scheduled today
  const doneFile = path.join(ROOT, 'network', h, 'done', today);
  if (CATCHUP && existsSync(doneFile)) continue;   // already scheduled today
  const res = { handle: h, city: c.city, lang: c.lang, posts: [], dropped: [], status: '' };
  summary.cities.push(res);
  log(`\n== ${c.city} (${h}) ${today}`);
  try {
    const usedFile = path.join(ROOT, 'network', h, 'used.json');
    const used = new Set(existsSync(usedFile) ? JSON.parse(readFileSync(usedFile, 'utf8')) : []);
    const photos = JSON.parse(readFileSync(path.join(ROOT, c.photos, 'credits.json'), 'utf8'));
    const work = path.join(ROOT, 'out', today, 'network', h); mkdirSync(work, { recursive: true });
    let cands, picked, ctv = [];
    if (REUSE && existsSync(path.join(work, 'writer.json'))) {
      ({ cands, picked, ctv = [] } = JSON.parse(readFileSync(path.join(work, 'writer.json'), 'utf8'))); log('  reusing writer.json');
    } else {
      cands = await candidates(c, used);
      if (!cands.length) { res.status = 'no new local stories in the last 30 hours'; log(`  ${res.status}`); continue; }
      try { ctv = await ctvReports(c, today, work); log(`  CTV clips: ${ctv.length}${ctv[0] ? ` (newest: ${ctv[0].title})` : ''}`); }
      catch (e) { log(`  CTV clips not used: ${String(e.message).slice(0, 120)}`); }
      log(`  ${cands.length} candidates, writer (${MODEL}) running...`);
      const t0 = Date.now(); picked = write(h, c, today, cands, ctv);
      log(`  writer done in ${Math.round((Date.now() - t0) / 1000)} s: ${picked.posts?.length || 0} post(s)`);
      writeFileSync(path.join(work, 'writer.json'), JSON.stringify({ cands, picked, ctv }, null, 1));
    }
    const primary = JSON.parse(readFileSync(path.join(ROOT, c.primary), 'utf8'));
    const postDir = path.join(ROOT, 'posts', h, 'daily'); mkdirSync(postDir, { recursive: true });
    const white = JSON.parse(readFileSync(path.join(ROOT, c.white), 'utf8'));
    const photoDir = path.join(ROOT, path.dirname(c.photos), 'news'); mkdirSync(photoDir, { recursive: true });
    const fr = c.lang === 'fr', py = '/usr/bin/python3';
    for (const p of picked.posts || []) {
      let cand = cands.find((x) => x.id === Number(p.candidate));
      // a CTV newscast report picked as the story itself (the owner 11-25: footage = Reels): facts from its transcript, always a Reel
      const ctvStory = String(p.candidate).startsWith('ctv') ? ctv.find((x) => x.id === String(p.candidate)) : null;
      if (ctvStory) {
        const link = ctvStory.url;   // the clip's own page on ctvnews.ca
        const txt = path.join(work, `${ctvStory.id}-transcript.txt`); writeFileSync(txt, `${ctvStory.title}\n\n${ctvStory.summary}\n\n${ctvStory.text}`);
        cand = { id: ctvStory.id, outlet: 'CTV News', title: ctvStory.summary, link, published: ctvStory.published || `${ctvStory.aired}T12:00:00-07:00`, articleFile: txt, media: { images: [], videos: [] } };
        p.video = ctvStory.id; if (p.source) p.source.url = link;
      }
      const drop = (w) => { res.dropped.push({ headline: (p.headline || []).join(' ').replace(/\*/g, ''), url: cand?.link, why: [].concat(w) }); log(`  DROPPED "${(p.headline || []).join(' ')}": ${[].concat(w).join('; ')}`); };
      let why = gate(p, cand, used, today);
      if (why.length) { drop(why); continue; }
      const src = cand.articleFile && existsSync(cand.articleFile) ? readFileSync(cand.articleFile, 'utf8') : `${cand.title}\n${cand.text || cand.summary || ''}`;
      const fc = factCheck(p, src, c.lang);
      if (!fc.ok) { drop(`fact check: ${(fc.problems || []).join('; ') || 'cannot be told truthfully'}`); continue; }
      const fixedKeys = Object.keys(fc.fixed || {}).filter((k) => ['headline', 'subhead', 'caption', 'card_text', 'hook'].includes(k) && fc.fixed[k]);
      if (fixedKeys.length) {
        for (const k of fixedKeys) p[k] = fc.fixed[k];
        log(`  fact check fixed ${fixedKeys.join(', ')}: ${(fc.problems || []).join('; ').slice(0, 200)}`);
        why = gate(p, cand, used, today);   // the fixed lines must still pass every rule
        if (why.length) { drop(['after fact check', ...why]); continue; }
      }
      const n = res.posts.length + 1, slug = `${today}-${h}-${n}`, dtag = dateTag(today, c.lang);
      // SLIDE 1: news-tag cover with the story's own photo, cropped 4:5 around the subject, sharp enough or the next photo
      let cover = null;
      for (const [k, im] of cand.media.images.entries()) {
        const j = lastJson(spawnSync(py, [path.join(ROOT, 'tools/network/cover-photo.py'), im.url, path.join(photoDir, `${slug}-cover${k}.jpg`)], { encoding: 'utf8', timeout: 120000 }).stdout);
        if (j?.ok) { cover = { ...j, credit: im.credit, k }; break; }
      }
      if (!cover && !ctvStory) { drop('no real photo sharp enough for the cover'); continue; }
      const sourceLine = `${p.source?.outlet || cand.outlet}, ${p.source?.author || 'Staff'}, ${cand.published}, ${cand.link}`;
      let png = null;
      if (cover) {   // a CTV report story has no article photo: it is a Reel only
        const postFile = path.join(postDir, `${slug}.json`);
        const post = { ...primary, date: today, date_tag: dtag, headline: p.headline, subhead: p.subhead,
          photo: path.relative(postDir, cover.file), focus: '50% 50%', // SWIPE! stays on (the owner 11-24: "they should all have the swipe")
          _source: sourceLine, _photo_credit: cover.credit, _why: p.why, _generated: 'tools/network/daily.mjs' };
        delete post._how;
        writeFileSync(postFile, JSON.stringify(post, null, 1));
        execFileSync(process.execPath, [path.join(ROOT, 'render.mjs'), postFile], { cwd: ROOT, stdio: 'ignore', timeout: 180000 });
        png = path.join(ROOT, 'out', today, slug, 'slide-1-4x5.png');
        if (!existsSync(png)) throw new Error(`render made no image for ${slug}`);
      }
      // SLIDE 2: the story's own video (whole, blurred background, spoken subtitles) or the white card with a real photo
      let slide2 = null, still = null, videoUsed = false, cardCredit = cover?.credit;
      // A story with its OWN video becomes a REEL (Vancouverlinks format, the owner 11-25): reel-card hook header, the video whole, subtitles at
      // the bottom in the city colour. Instagram Reel + Facebook Reel at the slot time (the Worker, "fb": true). REELS=0 turns this off.
      const ctvRep = String(p.video || '').startsWith('ctv') ? ctv.find((x) => x.id === p.video) : null;
      const video = ctvRep ? { ctv: ctvRep } : (p.video && cand.media.videos.find((v) => String(v.id) === String(p.video)));
      const vsource = ctvRep ? 'CTV News' : 'Global News';
      let reel = null;
      if (video && p.hook && process.env.REELS !== '0') {
        let clipSrc = video.mp4;
        if (ctvRep) { try { clipSrc = ctvClip(ctvRep, work); } catch (e) { clipSrc = null; log(`  CTV clip failed: ${e.message}`); } }
        const r = !clipSrc ? { stdout: '', stderr: 'no clip' } : spawnSync(process.execPath, [path.join(ROOT, 'tools/network/video-slide.mjs'), h, clipSrc, cand.articleFile || cand.link, path.join(work, `${slug}-video`), dtag],
          { cwd: ROOT, encoding: 'utf8', timeout: 1800000, env: { ...process.env, REEL_HOOK: p.hook } });
        const j = lastJson(r.stdout);
        if (j?.reel) { reel = j; log(`  REEL: ${j.seconds} s, ${j.subtitles} subtitles, hook "${p.hook}"`); }
        else log(`  reel not made (${String(r.stderr || '').trim().split('\n').pop()}), carousel instead`);
      }
      // video as carousel slide 2 waits for the Worker deploy (VIDEO=1 turns it on)
      if (!reel && video && !ctvRep && process.env.VIDEO === '1') {
        const r = spawnSync(process.execPath, [path.join(ROOT, 'tools/network/video-slide.mjs'), h, video.mp4, cand.link, path.join(work, `${slug}-video`), dtag,
          fr ? 'VIDÉO : GLOBAL NEWS' : 'VIDEO: GLOBAL NEWS'], { cwd: ROOT, encoding: 'utf8', timeout: 1800000 });
        const j = lastJson(r.stdout);
        if (j?.file) { slide2 = j.file; still = j.still; videoUsed = true; log(`  video slide: ${j.seconds} s, ${j.subtitles} subtitles`); }
        else log(`  video not used (${String(r.stderr || '').trim().split('\n').pop()}), white card instead`);
      }
      if (ctvStory && !reel) { drop('CTV story but its Reel could not be made'); continue; }
      if (!slide2 && !reel) {
        let whole = cover.whole;   // a second real photo when the article has one, else the cover photo shown whole
        for (const [k, im] of cand.media.images.entries()) {
          if (k === cover.k) continue;
          const j = lastJson(spawnSync(py, [path.join(ROOT, 'tools/network/cover-photo.py'), im.url, path.join(photoDir, `${slug}-card${k}.jpg`), '--min', '480'], { encoding: 'utf8', timeout: 120000 }).stdout);
          if (j?.ok) { whole = j.whole; cardCredit = im.credit; break; }
        }
        const cardFile = path.join(postDir, `${slug}-card.json`);
        const card = { ...white, square: true, h: 1350, date: today, text: p.card_text, photo: path.relative(postDir, whole), photo_pos: focusPos(whole),
          _source: sourceLine, _photo_credit: cardCredit };
        delete card._how;
        writeFileSync(cardFile, JSON.stringify(card, null, 1));
        execFileSync(process.execPath, [path.join(ROOT, 'render.mjs'), cardFile], { cwd: ROOT, stdio: 'ignore', timeout: 180000 });
        slide2 = still = path.join(ROOT, 'out', today, `${slug}-card`, 'slide-1-4x5.png');
        if (!existsSync(slide2)) throw new Error(`render made no white card for ${slug}`);
      }
      const credits = [...new Set([cover?.credit, cardCredit].filter(Boolean))].map((x) => (fr ? 'Photo : ' : 'Photo: ') + x.replace(/^photo\s*:\s*/i, ''));
      if (videoUsed) credits.push(fr ? 'Vidéo : Global News' : 'Video: Global News');
      if (reel) credits.splice(0, credits.length, (fr ? 'Vidéo : ' : 'Video: ') + vsource);
      const caption = `${p.caption.trim()}\n\n${credits.join('\n')}`;
      writeFileSync(path.join(path.dirname(png || reel.file), 'caption.txt'), caption + '\n');
      // slot time in the city's clock; a slot that is under 25 minutes away moves to 25 minutes from now
      // and posts on one page stay at least an hour apart
      let at = `${today}T${c.slots[n - 1]}`;
      const prev = res.posts.length ? unixAt(res.posts.at(-1).at, c.tz) + 3600 : 0;
      const soon = Math.max(Date.now() / 1000 + 25 * 60, prev);
      if (unixAt(at, c.tz) < soon) at = tzdate(c.tz, '+%Y-%m-%dT%H:%M', Math.ceil(soon / 300) * 300);
      if (!at.startsWith(today)) { drop(`too late to post today (would land ${at}) and its date tag says ${today}`); continue; }
      res.posts.push({ id: slug, at, png: png || reel.still, ...(reel ? { reel: true, slide2: reel.file, still: reel.still, video: true, files: [reel.file] }
        : { slide2, still, video: videoUsed, files: [png, slide2], fb_files: [png, still] }), caption,
        headline: p.headline.join(' ').replace(/\*/g, ''), source: sourceLine, url: cand.link, photo_credit: cover?.credit || vsource });
      log(`  OK ${slug} at ${at}: ${res.posts.at(-1).headline} (${reel ? 'REEL' : `carousel, slide 2: ${videoUsed ? 'video' : 'white card'}`})`);
    }
    // schedule for the poster
    const conn = connection(h);
    if (!conn.ok) { res.status = `preview only: ${conn.why}`; log(`  ${res.status}`); continue; }
    if (!res.posts.length) { res.status = 'nothing to post'; continue; }
    const schedDir = path.join(conn.dir, 'out/schedule'); mkdirSync(schedDir, { recursive: true });
    writeFileSync(path.join(schedDir, 'schedule.json'), JSON.stringify({ client: h, tz: c.tz,
      posts: res.posts.map((p) => p.reel ? { id: p.id, date: today, at: p.at, type: 'reel', fb: true, thumb: 1500, caption: p.caption, files: p.files }
        : { id: p.id, date: today, at: p.at, type: 'carousel', caption: p.caption, files: p.files, fb_files: p.fb_files }) }, null, 1));
    if (!LIVE) { res.status = 'connected, preview only (run with --live to post)'; log(`  ${res.status}`); continue; }
    const run = (script) => { const r = spawnSync(process.execPath, [script, h, '--live'], { cwd: POSTER, encoding: 'utf8', timeout: 600000 }); log(`  ${script}: ${(r.stdout + r.stderr).trim().split('\n').slice(-6).join(' | ')}`); return r.status === 0; };
    const fb = run('fb-schedule.mjs'), ig = conn.ig ? run('ig-load.mjs') : false;
    res.status = `scheduled: Facebook ${fb ? 'yes' : 'FAILED'}, Instagram ${conn.ig ? (ig ? 'yes' : 'FAILED') : 'not linked yet'}`;
    if (fb || ig) { mkdirSync(path.dirname(doneFile), { recursive: true }); writeFileSync(doneFile, new Date().toISOString()); res.posts.forEach((p) => used.add(p.url)); mkdirSync(path.dirname(usedFile), { recursive: true }); writeFileSync(usedFile, JSON.stringify([...used].slice(-500), null, 1)); }
    log(`  ${res.status}`);
  } catch (e) {
    res.status = `ERROR: ${e.message}`; log(`  ${res.status}`);
    if (/ETIMEDOUT/.test(e.message) && !retried.has(h) && !existsSync(doneFile)) {
      retried.add(h); queue.push(h); summary.cities.splice(summary.cities.indexOf(res), 1);
      log('  timed out (Mac probably slept): retrying this city once at the end of the run');
    }
  }
}
writeFileSync(path.join(logDir, 'summary.json'), JSON.stringify(summary, null, 1));
if (EMAIL && summary.cities.length) {
  const r = spawnSync('/usr/bin/python3', [path.join(ROOT, 'tools/network/preview-email.py'), path.join(logDir, 'summary.json')], { encoding: 'utf8' });
  log(`\nemail: ${(r.stdout + r.stderr).trim()}`);
}
}
