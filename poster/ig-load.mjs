// Load a client's week into the shared Worker so Instagram posts go out on time (Instagram cannot schedule ahead).
// A reel with "fb": true in schedule.json is ALSO published to Facebook by the Worker at its minute (never pre-scheduled:
// Reels scheduled ahead through the API get 0 views). Optional per post: "thumb" (Instagram cover frame, ms), "cover" (jpg for Facebook).
// node ig-load.mjs walnut-grove-pub          -> dry run, changes nothing
// node ig-load.mjs walnut-grove-pub --live   -> uploads media + schedule; the Worker publishes each post at its minute
// node ig-load.mjs walnut-grove-pub --live --today-late -> also sends today's missed posts now
// node ig-load.mjs walnut-grove-pub --status -> what the Worker has published so far
// Photos are converted to JPEG (Instagram rejects PNG). Past posts are skipped. Re-loading replaces the schedule only.
import { readFileSync, existsSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { client, readEnv, unixAt } from './lib.mjs';

const c = client(process.argv[2]);
const LIVE = process.argv.includes('--live');
const TODAY_LATE = process.argv.includes('--today-late'); // a missed post from TODAY goes out within 10 minutes instead of being skipped
const admin = readEnv(path.join(path.dirname(new URL(import.meta.url).pathname), '.secrets/admin.env'));
const W = admin.WORKER_URL, auth = { authorization: `Bearer ${admin.ADMIN_KEY}` };
// Labels via macOS's time-zone rules (Node's copy is stale for Vancouver, see lib.mjs)
const ampm = (s) => String(execFileSync('date', ['-r', String(Math.floor(s)), '+%a %b %-d, %-I:%M %p'], { env: { ...process.env, TZ: 'America/Vancouver' } })).trim();

if (process.argv.includes('--status')) {
  const s = await (await fetch(`${W}/status/${c.name}`, { headers: auth })).json();
  console.log(`Worker has the key: ${s.ready ? 'yes' : 'NO'}\n`);
  for (const p of s.schedule || []) {
    const st = s.state[p.id] || {};
    const what = st.done ? `PUBLISHED ${st.media_id}` : st.expired ? `GAVE UP: ${st.error || 'too late'}` : st.error ? `retrying: ${st.error}` : st.container ? 'prepared, waiting for its minute' : 'waiting';
    if (p.ig !== false) console.log(`${ampm(p.at).padEnd(26)} ${p.type.padEnd(8)} ${what}`);
    if (p.fb) {
      const fb = st.fb_done ? `PUBLISHED ${st.fb_video} (publish time ${st.fb_published}${st.fb_cover ? ', cover ' + st.fb_cover : ''})` : st.fb_failed ? `FAILED: ${st.fb_error}` : st.fb_stage === 'finished' ? 'sent, waiting for Facebook to confirm' : st.fb_error ? `retrying: ${st.fb_error}` : st.fb_stage ? `in progress (${st.fb_stage})` : 'waiting for its minute';
      console.log(`${ampm(p.at).padEnd(26)} ${(p.fb === 'draft' ? 'fb draft' : 'facebook').padEnd(8)} ${fb}`);
    }
  }
  process.exit(0);
}

const sched = JSON.parse(readFileSync(path.join(c.dir, 'out/schedule/schedule.json'), 'utf8'));
const now = Date.now() / 1000, tmp = mkdtempSync(path.join(os.tmpdir(), 'igload-'));
const posts = [], uploads = [];
for (const p of sched.posts) {
  let at = unixAt(p.at, sched.tz);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: sched.tz });
  if (TODAY_LATE && at < now + 5 * 60 && p.date === today) at = Math.floor(now + 5 * 60);
  if (at < now + 5 * 60 - 1) { console.log(`${ampm(at).padEnd(26)} ${p.type.padEnd(8)} skipped: past`); continue; }
  const missing = p.files.filter((f) => !existsSync(f));
  if (missing.length) { console.log(`${ampm(at).padEnd(26)} ${p.type.padEnd(8)} SKIPPED: missing ${missing.map((m) => path.basename(m)).join(', ')}`); continue; }
  const add = (f) => { const name = `${path.basename(path.dirname(f))}-${path.basename(f)}`.replace(/\.png$/i, '.jpg'); uploads.push({ f, name }); return name; };
  const media = p.files.map(add), fb = p.fb && p.type === 'reel' ? p.fb : undefined;
  if (p.cover && !existsSync(p.cover)) throw new Error(`Cover file is missing: ${p.cover}`);
  posts.push({ id: p.id, at, type: p.type, caption: p.caption, media, ...(fb ? { fb } : {}), ...(p.ig === false ? { ig: false } : {}), ...(p.thumb ? { thumb: p.thumb } : {}), ...(p.collab ? { collab: p.collab } : {}), ...(fb && p.cover ? { cover: add(p.cover) } : {}) });
  console.log(`${ampm(at).padEnd(26)} ${p.type.padEnd(8)} ${LIVE ? 'loading' : 'would load'} ${media.length} file(s)${p.ig === false ? ', NOT Instagram' : ''}${fb ? `, + Facebook Reel${fb === 'draft' ? ' (invisible draft)' : ''}` : ''}`);
}
if (!LIVE) { console.log(`\nDRY RUN: ${posts.length} posts. Add --live to load them.`); process.exit(0); }

for (const { f, name } of uploads) {
  let file = f, type = /\.jpe?g$/i.test(f) ? 'image/jpeg' : 'video/mp4';
  if (/\.png$/i.test(f)) {
    file = path.join(tmp, name);
    execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '92', f, '--out', file], { stdio: 'ignore' });
    type = 'image/jpeg';
  }
  const r = await fetch(`${W}/m/${c.name}/${encodeURIComponent(name)}`, { method: 'PUT', headers: { ...auth, 'content-type': type }, body: readFileSync(file) });
  if (!r.ok) throw new Error(`Upload failed for ${name}: ${r.status}`);
}
const page = posts.some((p) => p.fb) ? readEnv(c.envFile).META_PAGE_ID : undefined; // the Page's public id number, not a key
const r = await fetch(`${W}/s/${c.name}`, { method: 'PUT', headers: auth, body: JSON.stringify({ ...(page ? { page } : {}), posts }) });
if (!r.ok) throw new Error(`Schedule upload failed: ${r.status}`);
console.log(`\nLOADED ${posts.length} posts (${uploads.length} files). Check progress: node ig-load.mjs ${c.name} --status`);
