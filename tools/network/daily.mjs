// Links network daily news posts: Calgary, Edmonton, Montreal (spec: project_specs.md "Links network automation" v2).
// 12-01 REELS ONLY (the owner: "i no longer want posts getting posted. i just want reels for these pages"): a story without its own
// footage, or whose Reel cannot be made, is dropped; no photo carousels. NO REPEATS: network/<h>/recent.json = what each page posted
// in the last 14 days; the writer sees the last 5 days and gate() drops a story whose words overlap one of them (sameStory).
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
// 12-03 ("posts not posting"): the writer returns PICKS stories ranked best first and the first ones that pass every check fill the
// page's slots. Before, it returned exactly 2 and one failed check (photo, Reel, repeat) left a slot empty: 11 of 42 slots in a week.
const PICKS = 5;
const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const LIVE = args.includes('--live'), REUSE = args.includes('--reuse'), EMAIL = !args.includes('--no-email');
const FORCE = args.includes('--force');   // build even if the Worker already holds today's posts for the page
// --picks-only: stop after the writer and the checks (which of the 5 picks pass, and why the others do not). Renders and schedules nothing.
const PICKS_ONLY = args.includes('--picks-only');
// --catchup (11-26, lid closed on battery = the 4:30 run froze and timed out): only cities NOT yet scheduled today (no DONE marker)
const CATCHUP = args.includes('--catchup');
const cities = JSON.parse(readFileSync(path.join(ROOT, 'tools/network/cities.json'), 'utf8'));
const only = opt('--city')?.split(',');
const handles = Object.keys(cities).filter((h) => !only || only.includes(h));
const { unixAt } = await import(path.join(POSTER, 'lib.mjs'));
const { articleMedia } = await import(path.join(ROOT, 'tools/network/media.mjs'));
const { ctvReports, ctvClip } = await import(path.join(ROOT, 'tools/network/ctv.mjs'));
const lastJson = (out) => { try { return JSON.parse(String(out || '').trim().split('\n').pop()); } catch { return null; } };

// Times via macOS `date` (Node's bundled zones are stale for B.C., see poster/lib.mjs)
const tzdate = (tz, fmt, at) => String(execFileSync('date', [...(at ? ['-r', String(Math.floor(at))] : []), fmt], { env: { ...process.env, TZ: tz, LC_ALL: 'C' } })).trim();
const DASH = /[‒–—―]|\s-{1,2}\s/;
const runDate = tzdate('America/Vancouver', '+%F');
const logDir = path.join(ROOT, 'out', runDate, 'network'); mkdirSync(logDir, { recursive: true });
// One log per day, every run ADDED under its own "---- run" line (12-03: a catch-up used to wipe the log of the run before it).
const logFile = path.join(logDir, 'daily.log');
const logLines = [...(existsSync(logFile) ? [readFileSync(logFile, 'utf8').trimEnd(), ''] : []), `---- run ${tzdate('America/Vancouver', '+%H:%M')} (${args.join(' ') || 'preview'})`];
const log = (s) => { console.log(s); logLines.push(s); try { writeFileSync(logFile, logLines.join('\n') + '\n'); } catch {} };   // a full disk must not kill the run through its own log
// DISK SPACE (12-03: the office Mac ran out of room mid-render and the run died after its first Reel). Before a run: under 4 GB free
// = clear downloaded news audio and video older than 2 days (finished Reels are kept); still under 1.5 GB = stop with a clear
// message instead of dying half way through.
export const freeGB = (dir = ROOT) => { try { return Number(String(execFileSync('df', ['-k', dir])).trim().split('\n').pop().split(/\s+/)[3]) / 1048576; } catch { return Infinity; } };
export const clearDownloads = (days, dirs = [path.join(ROOT, 'out'), ...(process.env.EXTRA_CLEAN_DIRS || '').split(':').filter(Boolean)]) => {
  for (const dir of dirs) for (const pat of ['ctv-*.m4a', 'ctv-*.mp4', 'source.mp4', 'reel-raw.mp4']) spawnSync('find', [dir, '-path', '*/network/*', '-name', pat, '-mtime', `+${days}`, '-delete']);
};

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

// SAME STORY CHECK (12-01: Montreal's NDG crash went out 11-30 and again 12-01 from a second clip, Calgary's UCP vote and water main
// twice): share of the distinctive words (5+ letters, accents folded, common words out) the new post has in common with a post from
// the last 5 days. Measured on the live captions 11-24 to 12-01: real repeats 0.29 to 0.53, different stories 0.16 or less.
const STOP = new Set(`about after again against along also although among another because been before being below between both could
during either every first found further having here however including itself later least little might never other others ought shall
should since still their theirs them themselves there these thing those though three through under until upon were what when where
whether which while whose with within without would years people police calgary calgarians edmonton edmontonians montreal montrealais
alberta albertans quebec city says said today saturday sunday monday tuesday wednesday thursday friday morning evening night week
weekend photo video news avec dans pour mais plus selon leurs elles depuis avant apres aussi entre comme cette encore leur sont etait
etre dont lors fait faire trois quatre samedi dimanche lundi mardi mercredi jeudi vendredi matin ville`.split(/\s+/));
const fold = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const keyWords = (s) => new Set((fold(s).match(/[a-z0-9]+/g) || []).filter((w) => w.length >= 5 && !STOP.has(w)));
export const SAME_STORY = 0.25;
export function sameStory(text, recent, today, days = 14) {
  const A = keyWords(text); let best = null;
  for (const r of recent) {
    if (r.date < addDays(today, -days) || r.date > today) continue;
    const B = keyWords(`${r.headline} ${r.caption}`);
    if (Math.min(A.size, B.size) < 8) continue;
    const score = [...A].filter((w) => B.has(w)).length / Math.min(A.size, B.size);
    if (score >= SAME_STORY && (!best || score > best.score)) best = { ...r, score: Math.round(score * 100) / 100 };
  }
  return best;
}

// THE CLAUDE PLAN LIMIT (12-03: Edmonton lost a day to it). The writer, the fact check and the subtitle step all run on the owner's
// own Claude plan. When its 5-hour limit is used up, every one of those calls fails at once. That is not a bad story: nothing is
// dropped and nothing goes out unchecked. The run stops, the page stays not-done, and a catch-up (or the other runner) tries again
// after the reset.
export class LimitError extends Error {}
export const limitIn = (...texts) => (texts.filter(Boolean).join(' ').match(/You've hit your[^"\\]{0,90}/i) || [null])[0];

const decode = (s = '') => s.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/<[^>]+>/g, ' ')
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&apos;|&rsquo;|&lsquo;/g, "'").replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

// Web requests are retried on a fresh connection. After Calgary's long build (~10 min) the pooled connections to CBC and Global
// have gone stale, and the first request on one fails with "fetch failed": Edmonton lost its feeds in every run on 11-26 and 11-27
// while Calgary and Montreal (fresh connections) were fine. 3 tries, 3 s then 6 s apart.
async function getText(url, tries = 3, headers = {}) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0', ...headers }, signal: AbortSignal.timeout(20000) });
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
  // Reels only (12-01): every story stays in the list, with or without a photo, because a CTV report can be the footage for it
  log(`  ${list.length} stories, ${list.filter((x) => x.media.videos.length).length} have their own video`);
  return list.map((x, i) => ({ id: i + 1, ...x }));
}

function write(h, c, today, cands, ctv = [], recent = []) {
  const last5 = recent.filter((r) => r.date >= addDays(today, -14)).map((r) => ({ date: r.date, headline: r.headline, story: r.caption.slice(0, 400) }));
  const prompt = 'AUTOMATED UNATTENDED RUN: no human is watching and nobody can answer questions. Ignore any standing instructions about specs, ' +
    'approvals, project files, memory or asking first; do only the task below and end with the JSON.\n\n' +
    readFileSync(path.join(ROOT, 'tools/network/prompt.md'), 'utf8')
      .replaceAll('{{HANDLE}}', h).replaceAll('{{CITY}}', c.city).replaceAll('{{PROVINCE}}', c.province).replaceAll('{{TODAY}}', `${longDate(today)} (${today})`).replaceAll('{{YESTERDAY}}', `${LONG_EN[weekday(addDays(today, -1))]} ${addDays(today, -1)}`)
      .replaceAll('{{LANG_NAME}}', c.lang === 'fr' ? 'French (Québec), every headline, hook and caption' : 'English')
      .replaceAll('{{COUNT}}', String(PICKS)).replaceAll('{{SLOTS}}', String(c.slots.length)).replaceAll('{{KEYWORDS}}', c.keywords)
      .replaceAll('{{CTV}}', ctv.length ? JSON.stringify(ctv.map((r) => ({ id: r.id, aired: r.aired, title: r.title, summary: r.summary, seconds: Math.round(r.end - r.start), transcript: r.text })), null, 1) : '(none today)')
      .replaceAll('{{CANDIDATES}}', JSON.stringify(cands.map(({ media, ...x }) => ({ ...x,
        videos: media.videos.map((v) => ({ id: v.id, title: v.title, aired: v.uploaded.slice(0, 10) })) })), null, 1))
      .replaceAll('{{RECENT}}', last5.length ? JSON.stringify(last5, null, 1) : '(nothing yet)');
  const cwd = path.join(os.tmpdir(), `links-writer-${h}`); mkdirSync(cwd, { recursive: true });
  const r = spawnSync(CLAUDE, ['-p', prompt, '--output-format', 'json', '--model', MODEL, '--allowedTools', 'WebFetch', '--max-turns', '30'],
    { cwd, encoding: 'utf8', timeout: Number(process.env.WRITER_TIMEOUT_MS) || 20 * 60 * 1000, maxBuffer: 50e6 });
  if (r.error) throw new Error(`writer did not run: ${r.error.message}`);
  if (limitIn(r.stdout, r.stderr) && !/"is_error":\s*false/.test(r.stdout || '')) throw new LimitError(`CLAUDE LIMIT: ${limitIn(r.stdout, r.stderr)}`);
  let out; try { out = JSON.parse(r.stdout); } catch { throw new Error(`writer output unreadable: ${(r.stderr || r.stdout || '').slice(0, 300)}`); }
  if (out.is_error) throw new Error(`writer error: ${String(out.result || out.subtype).slice(0, 300)}`);
  const t = String(out.result || '');
  return JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
}

function gate(p, cand, used, today, recent = []) {
  const why = [];
  if (!cand) return ['picked a story that is not in the list'];
  if (p.source?.url && !String(cand.id).startsWith('ctv') && p.source.url.split('?')[0] !== cand.link) why.push('source link does not match the story');
  if (Date.now() - Date.parse(cand.published) > 48 * 3600e3) why.push('story older than 48 hours');
  if (used.has(cand.link)) why.push('already posted');
  if (!Array.isArray(p.headline) || p.headline.length < 2 || p.headline.length > 4) why.push('headline must be 2 to 4 lines');
  else if (p.headline.some((l) => l.replace(/\*/g, '').length > 24)) why.push('a headline line is too long');
  if (p.hook_short && (p.hook_short.length > 60 || DASH.test(p.hook_short))) delete p.hook_short;   // only a fallback: a bad one is dropped, not the story
  if (DASH.test([...(p.headline || []), p.caption, p.hook].join('\n'))) why.push('a dash in the copy');
  if (/#[\p{L}\d]/u.test(p.caption || '')) why.push('hashtag in the caption');
  const words = String(p.caption || '').split(/\s+/).filter(Boolean).length;
  if (words < 40 || words > 170) why.push(`caption is ${words} words`);   // 170: the closing debate question (12-01)
  if (!p.video) why.push('no video (this page posts Reels only)');
  else if (!String(p.video).startsWith('ctv') && !cand.media?.videos.some((v) => String(v.id) === String(p.video))) why.push("video is not one of this story's own videos");
  if (!p.hook || p.hook.length > 100) why.push('Reel hook missing or too long');   // 12-01: 60 to 90, two sentences like @linksvancouver
  if (!/^\d{4}-\d\d-\d\d$/.test(p.event_date || '')) why.push('no event date');
  else { const d = dayWordsProblem([...(p.headline || []), p.caption, p.hook].join(' '), p.event_date, today); if (d) why.push(d); }
  const rep = sameStory(`${(p.headline || []).join(' ')} ${p.caption}`, recent, today);
  if (rep) why.push(`same story as the ${rep.date} post "${rep.headline.slice(0, 60)}" (overlap ${rep.score})`);
  return why;
}

// FACT CHECK (11-26, the owner: "I want these pages to run themselves"; the Grey Cup hook said "won" when Edmonton will HOST):
// a second Claude pass reads every line against the source and returns corrected lines; a story it cannot make true is dropped.
export function factCheck(p, sourceText, lang, recent = [], today = '') {
  const last5 = recent.filter((r) => r.date >= addDays(today, -14)).map((r) => ({ date: r.date, story: r.caption.slice(0, 300) }));
  const fields = { headline: p.headline, caption: p.caption, hook: p.hook || '', ...(p.hook_short ? { hook_short: p.hook_short } : {}) };
  const prompt = `AUTOMATED UNATTENDED RUN: no human can answer questions. Ignore standing instructions about specs, approvals or memory; reply with JSON only.
You are the fact checker for a local news page. Compare EVERY sentence of the post below with the SOURCE. A line passes only if it is
literally true on its own, read by a stranger with no context: no word that changes the meaning ("won" vs "will host", "charged" vs
"convicted", "killed" vs "died"), no number, name, place or date the source does not give, no accusation stated as fact.
ALLOWED even if the source does not use them: local search keywords and city nicknames (YYC, YEG, MTL, Calgarians, Edmontonians,
Montréalais, the city name, well-known area names). They are not factual claims; keep them.
Fix what you can by rewriting the line with the SAME style and length limits (headline lines max 22 characters ALL CAPS with *key words*,
hook max 90 characters, hook_short max 55, no dashes, no emojis, ${lang === 'fr' ? 'in French' : 'in English'}).
Reply ONLY: {"ok": true|false, "problems": ["..."], "fixed": {<only the fields you changed, same shapes>}, "repeat": "<YYYY-MM-DD>" or null}
"ok": false only if the story cannot be told truthfully from the source at all.
"repeat": the date of an ALREADY POSTED item below that is the SAME story as this post, or a follow-up or update of it (same incident,
same project or construction work, same meeting or vote, same court case, same crash or fire), else null. Different events that
only share a topic word (two different crashes, two different council items) are not repeats.
ALREADY POSTED on this page: ${last5.length ? JSON.stringify(last5) : '(nothing)'}
SOURCE: ${String(sourceText || '').slice(0, 6000)}
POST: ${JSON.stringify(fields)}`;
  // 12-03: two tries, then the pick is DROPPED (a backup pick takes its place). Before, a fact check that did not answer let the
  // post through unchecked. A used-up Claude plan stops the whole run instead (LimitError).
  for (let attempt = 1; attempt <= 2; attempt++) {
    const r = spawnSync(CLAUDE, ['-p', prompt, '--output-format', 'json', '--model', MODEL, '--max-turns', '2'], { cwd: os.tmpdir(), encoding: 'utf8', timeout: 600000, maxBuffer: 50e6 });
    if (limitIn(r.stdout, r.stderr) && !/"is_error":\s*false/.test(r.stdout || '')) throw new LimitError(`CLAUDE LIMIT: ${limitIn(r.stdout, r.stderr)}`);
    try { const t = JSON.parse(r.stdout).result; return JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)); } catch {}
  }
  return { ok: false, problems: ['the fact check did not answer twice, so this story was not allowed through unchecked'], fixed: {} };
}

function connection(h) {
  const clients = JSON.parse(readFileSync(path.join(POSTER, 'clients.json'), 'utf8'));
  if (!clients[h]) return { ok: false, why: 'not added to the poster yet (needs its Facebook Page)' };
  const envFile = path.join(clients[h].dir.replace(/^~/, os.homedir()), '.secrets/meta.env');
  const env = existsSync(envFile) ? Object.fromEntries(readFileSync(envFile, 'utf8').split('\n').filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()])) : {};
  if (!env.META_PAGE_TOKEN) return { ok: false, why: 'Facebook Page not connected to the poster yet' };
  return { ok: true, ig: !!env.META_IG_ID, dir: clients[h].dir.replace(/^~/, os.homedir()) };
}

const envFile = (f) => (existsSync(f) ? Object.fromEntries(readFileSync(f, 'utf8').split('\n').filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()])) : {});

// REPEAT MEMORY FROM THE LIVE PAGE (12-03). The page itself is the one record every machine shares: whatever posted it (the cloud
// run, the office Mac, a person on a phone), it is on Instagram. Read on every run, 14 days back. This machine's own notes
// (recent.json) only add what is scheduled but not live yet.
async function liveRecent(h, c, today) {
  const conn = connection(h); if (!conn.ok || !conn.ig) return [];
  const env = envFile(path.join(conn.dir, '.secrets/meta.env'));
  const u = new URL(`https://graph.facebook.com/v23.0/${env.META_IG_ID}/media`);
  u.searchParams.set('fields', 'caption,timestamp'); u.searchParams.set('limit', '50'); u.searchParams.set('access_token', env.META_PAGE_TOKEN);
  let j; try { j = JSON.parse(await getText(u.href)); } catch (e) { throw new Error(String(e.message).replace(/access_token=[^&\s]+/g, 'access_token=...')); }
  return (j.data || []).map((m) => {
    const caption = String(m.caption || '').replace(/\n\n(Video|Vidéo|Photo|File photo|Photo d'archives)\s?:[\s\S]*$/, '').trim();
    return { date: tzdate(c.tz, '+%F', Date.parse(String(m.timestamp).replace(/([+-]\d\d)(\d\d)$/, '$1:$2')) / 1000), headline: caption.split(/(?<=[.!?])\s/)[0].slice(0, 120), caption, live: true };
  }).filter((r) => r.caption && r.date >= addDays(today, -14));
}

// ONE RUN PER PAGE PER DAY, WHOEVER GETS THERE FIRST (12-03). The publishing Worker is asked what it already holds: when today's
// slots are loaded (by the cloud run, by the office Mac, by an earlier try) this run leaves the page alone. Post ids are
// date-page-slot, and the Worker publishes each id once, so two machines can never fill the same slot twice.
async function loadedToday(h, today) {
  const admin = envFile(path.join(POSTER, '.secrets/admin.env'));
  if (!admin.WORKER_URL) return 0;
  const s = JSON.parse(await getText(`${admin.WORKER_URL}/status/${h}`, 3, { authorization: `Bearer ${admin.ADMIN_KEY}` }));
  return (s.schedule || []).filter((p) => String(p.id).startsWith(`${today}-${h}-`)).length;
}

if (process.env.DAILY_TEST) { /* imported by test-dates.mjs */ } else {
// one run at a time (a catch-up must never overlap the 4:30 run)
const lock = path.join(logDir, '.lock');
if (existsSync(lock)) { const pid = Number(readFileSync(lock, 'utf8')); try { process.kill(pid, 0); console.log(`another run is going (pid ${pid}), exiting`); process.exit(0); } catch {} }
writeFileSync(lock, String(process.pid));
process.on('exit', () => { try { if (readFileSync(lock, 'utf8') === String(process.pid)) unlinkSync(lock); } catch {} });
let free = freeGB();
if (free < 4) { clearDownloads(2); free = freeGB(); log(`disk: ${free.toFixed(1)} GB free after clearing old downloads`); }
if (free < 1.5) { log(`ERROR: DISK FULL (${free.toFixed(1)} GB free). Nothing was built. Free some space on this machine; a catch-up run tries again.`); process.exit(1); }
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
  if (LIVE && !FORCE) {
    try {
      const n = await loadedToday(h, today);
      if (n) {
        mkdirSync(path.dirname(doneFile), { recursive: true }); if (!existsSync(doneFile)) writeFileSync(doneFile, `${new Date().toISOString()} (the Worker already held ${n} post(s))`);
        log(`\n== ${c.city} (${h}) ${today}: the Worker already holds ${n} post(s) for today, so another run got there first. Nothing to do.`);
        continue;
      }
    } catch (e) { log(`\n  could not ask the Worker what it holds for ${h} (${String(e.message).slice(0, 80)}): carrying on`); }
  }
  const res = { handle: h, city: c.city, lang: c.lang, posts: [], dropped: [], status: '' };
  summary.cities.push(res);
  log(`\n== ${c.city} (${h}) ${today}`);
  try {
    const usedFile = path.join(ROOT, 'network', h, 'used.json');
    const used = new Set(existsSync(usedFile) ? JSON.parse(readFileSync(usedFile, 'utf8')) : []);
    const recentFile = path.join(ROOT, 'network', h, 'recent.json');
    let recent = existsSync(recentFile) ? JSON.parse(readFileSync(recentFile, 'utf8')) : [];
    try {
      const live = await liveRecent(h, c, today), seen = new Set(live.map((r) => fold(r.caption).slice(0, 80)));
      recent = [...live, ...recent.filter((r) => !seen.has(fold(r.caption).slice(0, 80)))];
      log(`  repeat memory: ${live.length} live posts from the last 14 days, ${recent.length - live.length} more from this machine's notes`);
    } catch (e) { log(`  the live page could not be read (${String(e.message).slice(0, 80)}): repeat memory from this machine's notes only`); }
    const work = path.join(ROOT, 'out', today, 'network', h); mkdirSync(work, { recursive: true });
    let cands, picked, ctv = [];
    if (REUSE && existsSync(path.join(work, 'writer.json'))) {
      ({ cands, picked, ctv = [] } = JSON.parse(readFileSync(path.join(work, 'writer.json'), 'utf8'))); log('  reusing writer.json');
    } else {
      cands = await candidates(c, used);
      try { ctv = await ctvReports(c, today, work); log(`  CTV clips: ${ctv.length}${ctv[0] ? ` (newest: ${ctv[0].title})` : ''}`); }
      catch (e) { log(`  CTV clips not used: ${String(e.message).slice(0, 120)}`); }
      if (!ctv.length && !cands.some((x) => x.media.videos.length)) { res.status = 'no footage today (no CTV report, no story video), so no Reel'; log(`  ${res.status}`); continue; }
      log(`  ${cands.length} candidates, writer (${MODEL}) running...`);
      const t0 = Date.now(); picked = write(h, c, today, cands, ctv, recent);
      log(`  writer done in ${Math.round((Date.now() - t0) / 1000)} s: ${picked.posts?.length || 0} post(s)`);
      writeFileSync(path.join(work, 'writer.json'), JSON.stringify({ cands, picked, ctv }, null, 1));
    }
    const fr = c.lang === 'fr';
    let flops = 0;
    for (const [pi, p] of (picked.posts || []).entries()) {
      if (!PICKS_ONLY && res.posts.length >= c.slots.length) { log(`  both slots filled: ${picked.posts.length - pi} backup pick(s) not needed`); break; }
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
      const flop = /flop/i.test(p.why || '');
      if (flop && flops) { drop('a second weak story (one a day at most)'); continue; }
      let why = gate(p, cand, used, today, recent);
      if (why.length) { drop(why); continue; }
      const src = cand.articleFile && existsSync(cand.articleFile) ? readFileSync(cand.articleFile, 'utf8') : `${cand.title}\n${cand.text || cand.summary || ''}`;
      const fc = factCheck(p, src, c.lang, recent, today);
      if (!fc.ok) { drop(`fact check: ${(fc.problems || []).join('; ') || 'cannot be told truthfully'}`); continue; }
      if (/^\d{4}-\d\d-\d\d$/.test(fc.repeat || '')) { drop(`same story as the ${fc.repeat} post (fact checker: repeat or follow-up)`); continue; }
      const fixedKeys = Object.keys(fc.fixed || {}).filter((k) => ['headline', 'caption', 'hook', 'hook_short'].includes(k) && fc.fixed[k]);
      if (fixedKeys.length) {
        for (const k of fixedKeys) p[k] = fc.fixed[k];
        log(`  fact check fixed ${fixedKeys.join(', ')}: ${(fc.problems || []).join('; ').slice(0, 200)}`);
        why = gate(p, cand, used, today, recent);   // the fixed lines must still pass every rule
        if (why.length) { drop(['after fact check', ...why]); continue; }
      }
      if (PICKS_ONLY) {
        log(`  PASSES every check (pick ${pi + 1}${flop ? ', weak story' : ''}): "${p.headline.join(' ').replace(/\*/g, '')}" | video ${p.video} | hook: ${p.hook}`);
        if (flop) flops++; recent.push({ date: today, headline: p.headline.join(' ').replace(/\*/g, ''), caption: p.caption.trim() }); continue;
      }
      const n = res.posts.length + 1, slug = `${today}-${h}-${n}`, dtag = dateTag(today, c.lang);
      const sourceLine = `${p.source?.outlet || cand.outlet}, ${p.source?.author || 'Staff'}, ${cand.published}, ${cand.link}`;
      // THE REEL (Vancouverlinks format, the owner 11-25): reel-card hook header, the story's own video whole, subtitles at the bottom in
      // the city colour. Instagram Reel + Facebook Reel at the slot time (the Worker, "fb": true). Reels only since 12-01: no Reel = dropped.
      const ctvRep = String(p.video || '').startsWith('ctv') ? ctv.find((x) => x.id === p.video) : null;
      const video = ctvRep ? { ctv: ctvRep } : cand.media.videos.find((v) => String(v.id) === String(p.video));
      if (!video) { drop('its video is not in the list'); continue; }
      const vsource = ctvRep ? 'CTV News' : 'Global News';
      let clipSrc = video.mp4;
      if (ctvRep) { try { clipSrc = ctvClip(ctvRep, work); } catch (e) { clipSrc = null; log(`  CTV clip failed: ${e.message}`); } }
      const build = (hook) => !clipSrc ? { stdout: '', stderr: 'no clip' } : spawnSync(process.execPath, [path.join(ROOT, 'tools/network/video-slide.mjs'), h, clipSrc, cand.articleFile || cand.link, path.join(work, `${slug}-video`), dtag],
        { cwd: ROOT, encoding: 'utf8', timeout: 1800000, env: { ...process.env, REEL_HOOK: hook, REEL_STORY: `${p.headline.join(' ').replace(/\*/g, '')}. ${p.caption.trim()}`.slice(0, 900) } });
      let r = build(p.hook);
      // a long hook that runs past the header's 3 lines: build again with the writer's short version instead of losing the story
      if (/longer than 3 lines/.test(r.stderr || '') && p.hook_short) { log(`  hook too long for 3 lines, using the short one: "${p.hook_short}"`); p.hook = p.hook_short; r = build(p.hook); }
      const reel = lastJson(r.stdout);
      if (!reel?.reel && /CLAUDE LIMIT/.test(r.stderr || '')) throw new LimitError(String(r.stderr).trim().split('\n').pop().slice(0, 160));
      if (!reel?.reel) { drop(`Reel could not be made (${String(r.stderr || '').trim().split('\n').pop().slice(0, 120)})`); continue; }
      // THE WORDS ON SCREEN MUST BE THIS STORY (12-03: a Ford recall headline went on footage of a hospital fire, cut from a roundup
      // clip; it was caught by eye 80 minutes before posting). Share of the subtitles' distinctive words that the caption also has:
      // 13 correct Reels measured 0.19 to 1.00, the wrong one 0.00. Under 0.15 = refused, and a backup pick takes the slot.
      try {
        const said = JSON.parse(readFileSync(path.join(work, `${slug}-video`, 'pick.json'), 'utf8')).captions.map((x) => x[2]).join(' ');
        const A = keyWords(`${p.headline.join(' ')} ${p.caption}`), B = keyWords(said);
        const share = [...B].filter((w) => A.has(w)).length / Math.max(1, Math.min(A.size, B.size));
        if (B.size >= 8 && share < 0.15) { drop(`the footage is about something else (its subtitles share ${Math.round(share * 100)}% of their words with the caption)`); continue; }
      } catch {}
      log(`  REEL: ${reel.seconds} s, ${reel.subtitles} subtitles, hook "${p.hook}"`);
      const caption = `${p.caption.trim()}\n\n${fr ? 'Vidéo : ' : 'Video: '}${vsource}`;
      writeFileSync(path.join(path.dirname(reel.file), 'caption.txt'), caption + '\n');
      // slot time in the city's clock; a slot that is under 25 minutes away moves to 25 minutes from now
      // and posts on one page stay at least an hour apart
      let at = `${today}T${c.slots[n - 1]}`;
      const prev = res.posts.length ? unixAt(res.posts.at(-1).at, c.tz) + 3600 : 0;
      const soon = Math.max(Date.now() / 1000 + 25 * 60, prev);
      if (unixAt(at, c.tz) < soon) at = tzdate(c.tz, '+%Y-%m-%dT%H:%M', Math.ceil(soon / 300) * 300);
      if (!at.startsWith(today)) { drop(`too late to post today (would land ${at}) and its date tag says ${today}`); continue; }
      res.posts.push({ id: slug, at, png: reel.still, reel: true, slide2: reel.file, still: reel.still, video: true, files: [reel.file], caption,
        headline: p.headline.join(' ').replace(/\*/g, ''), source: sourceLine, url: cand.link, photo_credit: vsource, story: p.caption.trim() });
      recent.push({ date: today, headline: res.posts.at(-1).headline, caption: p.caption.trim() });   // post 2 can never be post 1 again
      if (flop) flops++;
      log(`  OK ${slug} at ${at}: ${res.posts.at(-1).headline} (REEL)`);
    }
    if (PICKS_ONLY) { res.status = 'picks only: nothing rendered or scheduled'; continue; }
    // schedule for the poster
    const conn = connection(h);
    if (!conn.ok) { res.status = `preview only: ${conn.why}`; log(`  ${res.status}`); continue; }
    if (!res.posts.length) { res.status = 'nothing to post'; continue; }
    const schedDir = path.join(conn.dir, 'out/schedule'); mkdirSync(schedDir, { recursive: true });
    // "expect" tells the cloud alarm which daily slots this page promises, so an empty slot is emailed before its time
    writeFileSync(path.join(schedDir, 'schedule.json'), JSON.stringify({ client: h, tz: c.tz, expect: { tz: c.tz, slots: c.slots },
      posts: res.posts.map((p) => ({ id: p.id, date: today, at: p.at, type: 'reel', fb: true, thumb: 1500, caption: p.caption, files: p.files })) }, null, 1));
    if (!LIVE) { res.status = 'connected, preview only (run with --live to post)'; log(`  ${res.status}`); continue; }
    const run = (script, extra = []) => { const r = spawnSync(process.execPath, [script, h, '--live', ...extra], { cwd: POSTER, encoding: 'utf8', timeout: 1500000 }); log(`  ${script}: ${(r.stdout + r.stderr).trim().split('\n').slice(-6).join(' | ')}`); return r.status === 0; };
    // Reels go to Instagram AND Facebook through the Worker (ig-load). fb-schedule only handles photo posts, which these pages no longer make.
    // --today-late: a slot whose time passed while this run was working goes out in 5 minutes instead of being dropped.
    const fb = run('fb-schedule.mjs'), ig = conn.ig ? run('ig-load.mjs', ['--today-late']) : false;
    // 12-03: DONE only when the Worker CONFIRMED it holds the posts (ig-load exits 1 otherwise). Before, the empty Facebook step
    // counted as success, so a failed Instagram load still marked the page done and no catch-up ever retried it.
    const loaded = conn.ig ? ig : fb;
    res.status = loaded ? `scheduled, and the Worker confirmed it holds ${res.posts.length} of ${c.slots.length} slots` : 'LOAD FAILED: the Worker did not confirm the posts. A catch-up run will try again.';
    if (loaded) { mkdirSync(path.dirname(doneFile), { recursive: true }); writeFileSync(doneFile, new Date().toISOString()); res.posts.forEach((p) => used.add(p.url)); mkdirSync(path.dirname(usedFile), { recursive: true }); writeFileSync(usedFile, JSON.stringify([...used].slice(-500), null, 1));
      writeFileSync(recentFile, JSON.stringify(recent.filter((r) => r.date >= addDays(today, -14)), null, 1)); }
    log(`  ${res.status}`);
  } catch (e) {
    res.status = `ERROR: ${e.message}`; log(`  ${res.status}`);
    if (e instanceof LimitError) { log('  the Claude plan limit is used up: stopping this run. Nothing was dropped; a catch-up run tries again after the reset.'); break; }
    if (/ETIMEDOUT/.test(e.message) && !retried.has(h) && !existsSync(doneFile)) {
      retried.add(h); queue.push(h); summary.cities.splice(summary.cities.indexOf(res), 1);
      log('  timed out (Mac probably slept): retrying this city once at the end of the run');
    }
  }
}
writeFileSync(path.join(logDir, 'summary.json'), JSON.stringify(summary, null, 1));
if (EMAIL && !PICKS_ONLY && summary.cities.length) {
  const r = spawnSync('/usr/bin/python3', [path.join(ROOT, 'tools/network/preview-email.py'), path.join(logDir, 'summary.json')], { encoding: 'utf8' });
  log(`\nemail: ${(r.stdout + r.stderr).trim()}`);
}
}
