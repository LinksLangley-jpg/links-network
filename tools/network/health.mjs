// Evening health check for the Links network pages (the owner 11-26: "I want these pages to run themselves").
// Emails the owner ONLY when something needs attention: a post that did not publish, a city with nothing scheduled today, a run error.
// Also deletes downloaded news video/audio older than 7 days (about 200 MB a day otherwise).
//   node tools/network/health.mjs [--print]      (launchd ca.linkslangley.network-health, 8:00 PM)
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const POSTER = process.env.POSTER_DIR || path.join(ROOT, 'poster');
const { readEnv, graph, client } = await import(path.join(POSTER, 'lib.mjs'));
const cities = JSON.parse(readFileSync(path.join(ROOT, 'tools/network/cities.json'), 'utf8'));
const clients = JSON.parse(readFileSync(path.join(POSTER, 'clients.json'), 'utf8'));
const admin = readEnv(path.join(POSTER, '.secrets/admin.env'));
const tzdate = (tz, fmt, at) => String(execFileSync('date', [...(at ? ['-r', String(Math.floor(at))] : []), fmt], { env: { ...process.env, TZ: tz, LC_ALL: 'C' } })).trim();
const now = Date.now() / 1000, issues = [], ok = [];

for (const [h, c] of Object.entries(cities)) {
  const today = tzdate(c.tz, '+%F'), when = (t) => tzdate(c.tz, '+%-I:%M %p', t);
  if (!clients[h]) continue;
  // 1. did today's run schedule anything?
  if (!existsSync(path.join(ROOT, 'network', h, 'done', today))) issues.push(`${c.city}: nothing was scheduled today (see logs/${today}/daily.log)`);
  // 2. Instagram (and Facebook Reels) through the Worker
  try {
    const s = await (await fetch(`${admin.WORKER_URL}/status/${h}`, { headers: { authorization: `Bearer ${admin.ADMIN_KEY}` } })).json();
    if (!s.ready) issues.push(`${c.city}: the poster has no Instagram key`);
    for (const p of s.schedule || []) {
      const st = s.state?.[p.id] || {};
      if (tzdate(c.tz, '+%F', p.at) !== today) continue;   // yesterday's posts still sit in the schedule on a day nothing was loaded: not today's news
      if (p.at > now - 30 * 60) continue;   // not due yet
      if (p.ig !== false && !st.done) issues.push(`${c.city}: Instagram ${p.type} due ${when(p.at)} did NOT publish${st.error ? ` (${st.error})` : ''}`);
      else if (p.ig !== false) ok.push(`${c.city} Instagram ${p.type} ${when(p.at)}`);
      if (p.fb && p.at < now - 60 * 60 && !st.fb_done) issues.push(`${c.city}: Facebook Reel due ${when(p.at)} did NOT publish${st.fb_error ? ` (${st.fb_error})` : ''}`);
    }
  } catch (e) { issues.push(`${c.city}: could not reach the poster (${e.message})`); }
  // 3. Facebook carousels are natively scheduled: ask Facebook whether they went live
  try {
    const dir = client(h).dir, env = readEnv(path.join(dir, '.secrets/meta.env'));
    const posted = existsSync(path.join(dir, 'out/schedule/posted.json')) ? JSON.parse(readFileSync(path.join(dir, 'out/schedule/posted.json'), 'utf8')) : {};
    const sched = existsSync(path.join(dir, 'out/schedule/schedule.json')) ? JSON.parse(readFileSync(path.join(dir, 'out/schedule/schedule.json'), 'utf8')) : { posts: [] };
    for (const p of sched.posts.filter((x) => x.type !== 'reel' && x.date === today && posted[x.id])) {
      const r = await graph('GET', posted[p.id], { fields: 'is_published' }, env.META_PAGE_TOKEN);
      const due = Number(execFileSync('date', ['-j', '-f', '%Y-%m-%dT%H:%M', p.at, '+%s'], { env: { ...process.env, TZ: c.tz } }).toString());
      if (due < now - 30 * 60 && !r.is_published) issues.push(`${c.city}: Facebook post due ${when(due)} is NOT published`);
    }
  } catch (e) { issues.push(`${c.city}: Facebook check failed (${String(e.message).slice(0, 120)})`); }
}
// 4. errors in today's run log (Vancouver date)
const runDay = tzdate('America/Vancouver', '+%F');
const runLog = [path.join(ROOT, 'logs', runDay, 'daily.log'), path.join(ROOT, 'out', runDay, 'network', 'daily.log')].find(existsSync);
// only the LAST run of the day counts (the log keeps every run now): an early error that a catch-up fixed is not news
if (runLog) for (const l of readFileSync(runLog, 'utf8').split(/^---- run .*$/m).pop().split('\n').filter((x) => /ERROR|LOAD FAILED/.test(x))) issues.push(`run log: ${l.trim()}`);
// 5. housekeeping: downloaded news audio/video older than 3 days (finished Reels are kept), here and in any extra folders the
// runner names (EXTRA_CLEAN_DIRS, colon separated). 12-03: the office Mac's disk filled up and a run died half way.
for (const dir of [path.join(ROOT, 'out'), ...(process.env.EXTRA_CLEAN_DIRS || '').split(':').filter(Boolean)])
  for (const pat of ['ctv-*.m4a', 'ctv-*.mp4', 'source.mp4', 'reel-raw.mp4'])
    spawnSync('find', [dir, '-path', '*/network/*', '-name', pat, '-mtime', '+3', '-delete']);
// 6. room to work: a render needs a few GB of free disk
try {
  const freeGB = Number(String(execFileSync('df', ['-k', ROOT])).trim().split('\n').pop().split(/\s+/)[3]) / 1048576;
  if (freeGB < 6) issues.push(`this machine has only ${freeGB.toFixed(1)} GB of free disk: builds can fail when it runs out. Free some space.`);
} catch {}

const body = issues.length ? `Needs attention:\n- ${issues.join('\n- ')}\n\nPublished OK today: ${ok.length ? ok.join(', ') : 'none confirmed'}` : `All good: ${ok.join(', ')}`;
console.log(body);
if (issues.length && !process.argv.includes('--print')) {
  const r = spawnSync('/usr/bin/python3', [path.join(ROOT, 'tools/network/alert-email.py'), `Links network needs attention (${issues.length})`], { input: body, encoding: 'utf8' });
  console.log(r.stdout.trim() || r.stderr.trim());
}
