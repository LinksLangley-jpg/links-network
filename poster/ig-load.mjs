// Load a client's week into the shared Worker so Instagram posts go out on time (Instagram cannot schedule ahead).
// A reel with "fb": true in schedule.json is ALSO published to Facebook by the Worker at its minute (never pre-scheduled:
// Reels scheduled ahead through the API get 0 views). Optional per post: "thumb" (Instagram cover frame, ms), "cover" (jpg for Facebook).
// node ig-load.mjs walnut-grove-pub          -> dry run, changes nothing
// node ig-load.mjs walnut-grove-pub --live   -> uploads media + schedule; the Worker publishes each post at its minute
// node ig-load.mjs walnut-grove-pub --live --today-late -> also sends today's missed posts now
// node ig-load.mjs walnut-grove-pub --status -> what the Worker has published so far
// Photos are converted to JPEG (Instagram rejects PNG). Past posts are skipped. Re-loading replaces the schedule only.
//
// 2026-12-03 ("posts not posting"): a load only counts once the Worker ANSWERS that it holds it.
//  - every web call is retried (4 tries, fresh connection; this office Wi-Fi drops connections)
//  - after loading, the schedule and every file are read back from the Worker (/check); anything missing is sent again, 3 rounds
//  - still not confirmed = "NOT LOADED" and exit code 1, so the caller never marks the day done on a load that did not land
//  - each post carries "sig" (a fingerprint of its caption + files): the Worker prepares a re-loaded post again if it changed
import { readFileSync, existsSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { client, readEnv, unixAt } from './lib.mjs';

const c = client(process.argv[2]);
const LIVE = process.argv.includes('--live');
// a missed post from TODAY goes out within 10 minutes instead of being skipped: asked for with --today-late, or always for a
// client marked "late": true in clients.json (the daily news pages: a build that finished after the slot must not lose the post)
const TODAY_LATE = process.argv.includes('--today-late') || c.late === true;
const admin = readEnv(path.join(path.dirname(new URL(import.meta.url).pathname), '.secrets/admin.env'));
const W = admin.WORKER_URL, auth = { authorization: `Bearer ${admin.ADMIN_KEY}` };
// Labels via macOS's time-zone rules (Node's copy is stale for Vancouver, see lib.mjs)
const ampm = (s) => String(execFileSync('date', ['-r', String(Math.floor(s)), '+%a %b %-d, %-I:%M %p'], { env: { ...process.env, TZ: 'America/Vancouver' } })).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (url, init = {}, tries = 4) => {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { ...init, signal: AbortSignal.timeout(300e3) });
      if (r.status >= 500) throw new Error(`HTTP ${r.status}`);
      return r;
    } catch (e) { if (i >= tries) throw e; console.log(`  network ${e.cause?.code || e.message}, retry ${i}`); await sleep(5000 * i); }
  }
};

if (process.argv.includes('--status')) {
  const s = await (await call(`${W}/status/${c.name}`, { headers: auth })).json();
  console.log(`Worker has the key: ${s.ready ? 'yes' : 'NO'}\n`);
  for (const p of s.schedule || []) {
    const st = s.state[p.id] || {};
    const what = st.dup ? `BLOCKED DOUBLE (${st.note})` : st.done ? `PUBLISHED ${st.media_id || ''}${st.note ? ` (${st.note})` : ''}` : st.expired ? `GAVE UP: ${st.error || 'too late'}` : st.error ? `retrying: ${st.error}` : st.container ? 'prepared, waiting for its minute' : 'waiting';
    if (p.ig !== false) console.log(`${ampm(p.at).padEnd(26)} ${p.type.padEnd(8)} ${what}`);
    if (p.fb) {
      const fb = st.fb_done ? `PUBLISHED ${st.fb_video || ''} (publish time ${st.fb_published}${st.fb_cover ? ', cover ' + st.fb_cover : ''}${st.fb_note ? ', ' + st.fb_note : ''})` : st.dup ? 'not sent (blocked double)' : st.fb_failed ? `FAILED: ${st.fb_error}` : st.fb_stage === 'finished' ? 'sent, waiting for Facebook to confirm' : st.fb_error ? `retrying: ${st.fb_error}` : st.fb_stage ? `in progress (${st.fb_stage})` : 'waiting for its minute';
      console.log(`${ampm(p.at).padEnd(26)} ${(p.fb === 'draft' ? 'fb draft' : 'facebook').padEnd(8)} ${fb}`);
    }
  }
  process.exit(0);
}

const sched = JSON.parse(readFileSync(path.join(c.dir, 'out/schedule/schedule.json'), 'utf8'));
const now = Date.now() / 1000, tmp = mkdtempSync(path.join(os.tmpdir(), 'igload-'));
const posts = [], uploads = [];
let lastLate = 0;
for (const p of sched.posts) {
  let at = unixAt(p.at, sched.tz);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: sched.tz });
  // a late post goes out in 5 minutes; a second late one on the same page waits an hour behind it
  if (TODAY_LATE && at < now + 5 * 60 && p.date === today) { at = Math.floor(Math.max(now + 5 * 60, lastLate + 3600)); lastLate = at; }
  if (at < now + 5 * 60 - 1) { console.log(`${ampm(at).padEnd(26)} ${p.type.padEnd(8)} skipped: past`); continue; }
  const missing = p.files.filter((f) => !existsSync(f));
  if (missing.length) { console.log(`${ampm(at).padEnd(26)} ${p.type.padEnd(8)} SKIPPED: missing ${missing.map((m) => path.basename(m)).join(', ')}`); continue; }
  const add = (f) => { const name = `${path.basename(path.dirname(f))}-${path.basename(f)}`.replace(/\.png$/i, '.jpg'); uploads.push({ f, name, id: p.id }); return name; };
  const media = p.files.map(add), fb = p.fb && p.type === 'reel' ? p.fb : undefined;
  if (p.cover && !existsSync(p.cover)) throw new Error(`Cover file is missing: ${p.cover}`);
  const sig = createHash('sha1').update([p.type, p.caption, ...p.files.map((f) => createHash('sha1').update(readFileSync(f)).digest('hex'))].join('\n')).digest('hex').slice(0, 16);
  posts.push({ id: p.id, at, type: p.type, caption: p.caption, media, sig, ...(fb ? { fb } : {}), ...(p.ig === false ? { ig: false } : {}), ...(p.thumb ? { thumb: p.thumb } : {}), ...(p.ai ? { ai: true } : {}), ...(p.collab ? { collab: p.collab } : {}), ...(p.allow_dup ? { allow_dup: true } : {}), ...(fb && p.cover ? { cover: add(p.cover) } : {}) });
  console.log(`${ampm(at).padEnd(26)} ${p.type.padEnd(8)} ${LIVE ? 'loading' : 'would load'} ${media.length} file(s)${p.ig === false ? ', NOT Instagram' : ''}${fb ? `, + Facebook Reel${fb === 'draft' ? ' (invisible draft)' : ''}` : ''}`);
}
if (!LIVE) { console.log(`\nDRY RUN: ${posts.length} posts. Add --live to load them.`); process.exit(0); }
// An empty load would wipe whatever the Worker still has waiting, and would look like a successful day to the caller.
if (!posts.length && !process.argv.includes('--allow-empty')) { console.error('\nNOT LOADED: no post in the schedule file can be sent (all past or missing files). The Worker was left as it is.'); process.exit(1); }

const send = async ({ f, name }) => {
  let file = f, type = /\.jpe?g$/i.test(f) ? 'image/jpeg' : 'video/mp4';
  if (/\.png$/i.test(f)) {
    file = path.join(tmp, name);
    execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '92', f, '--out', file], { stdio: 'ignore' });
    type = 'image/jpeg';
  }
  const r = await call(`${W}/m/${c.name}/${encodeURIComponent(name)}`, { method: 'PUT', headers: { ...auth, 'content-type': type }, body: readFileSync(file) });
  if (!r.ok) throw new Error(`Upload failed for ${name}: ${r.status}`);
};
const page = posts.some((p) => p.fb) ? readEnv(c.envFile).META_PAGE_ID : undefined; // the Page's public id number, not a key
const sendSchedule = async () => {
  const r = await call(`${W}/s/${c.name}`, { method: 'PUT', headers: auth, body: JSON.stringify({ ...(page ? { page } : {}), ...(sched.expect ? { expect: sched.expect } : {}), posts }) });
  if (!r.ok) throw new Error(`Schedule upload failed: ${r.status}`);
};

for (const u of uploads) await send(u);
await sendSchedule();
// Read back what the Worker really holds. Anything not confirmed is sent again; three rounds, then this load has FAILED.
let confirmed = false, why = '';
for (let round = 1; round <= 3 && !confirmed; round++) {
  if (round > 1) await sleep(8000);
  const ck = await (await call(`${W}/check/${c.name}`, { headers: auth })).json().catch(() => ({}));
  const have = new Map((ck.posts || []).map((p) => [p.id, p]));
  const bad = posts.filter((p) => !have.has(p.id) || have.get(p.id).sig !== p.sig || have.get(p.id).missing.length);
  if ((ck.posts || []).length === posts.length && !bad.length) { confirmed = true; break; }
  why = bad.map((p) => `${p.id}${have.get(p.id)?.missing?.length ? ` (missing ${have.get(p.id).missing.join(', ')})` : ''}`).join('; ') || 'schedule differs';
  console.log(`  read-back ${round} of 3: not confirmed (${why}), sending again`);
  for (const u of uploads.filter((x) => bad.some((p) => p.id === x.id))) await send(u);
  await sendSchedule();
}
if (!confirmed) { console.error(`\nNOT LOADED: the Worker did not confirm ${why}. Nothing can be trusted to publish; run this again.`); process.exit(1); }
console.log(`\nLOADED ${posts.length} posts (${uploads.length} files), confirmed by the Worker. Check progress: node ig-load.mjs ${c.name} --status`);
