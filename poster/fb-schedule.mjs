// Push a client's week to Facebook as natively SCHEDULED posts (they show in the Business Suite Planner).
// node fb-schedule.mjs walnut-grove-pub          -> dry run, changes nothing
// node fb-schedule.mjs walnut-grove-pub --live   -> schedules for real
// Carousel = multi-photo post. Reel = Facebook Reel. Already-scheduled posts are skipped (posted.json).
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { client, readEnv, graph, unixAt } from './lib.mjs';

const c = client(process.argv[2]);
const LIVE = process.argv.includes('--live');
const env = readEnv(c.envFile);
if (!env.META_PAGE_ID || !env.META_PAGE_TOKEN) throw new Error('No Page key yet. Run: node token.mjs ' + c.name);
const page = await graph('GET', env.META_PAGE_ID, { fields: 'name' }, env.META_PAGE_TOKEN);
if (page.name !== c.pageName) throw new Error(`Key points at "${page.name}", expected "${c.pageName}". Stopping.`);

const sched = JSON.parse(readFileSync(path.join(c.dir, 'out/schedule/schedule.json'), 'utf8'));
const logFile = path.join(c.dir, 'out/schedule/posted.json');
const done = existsSync(logFile) ? JSON.parse(readFileSync(logFile, 'utf8')) : {};
const soonest = Date.now() / 1000 + 15 * 60; // Facebook needs at least 10 minutes' notice
const token = env.META_PAGE_TOKEN, P = env.META_PAGE_ID;
const blob = (f) => new Blob([readFileSync(f)]);

console.log(`${LIVE ? 'LIVE' : 'DRY RUN'} for ${page.name}\n`);
for (const post of sched.posts) {
  const when = unixAt(post.at, sched.tz);
  const label = `${post.at.replace('T', ' ')}  ${post.type.padEnd(8)}`;
  if (done[post.id]) { console.log(`${label} already scheduled (${done[post.id]})`); continue; }
  if (when < soonest) { console.log(`${label} SKIPPED: too soon or past, post by hand`); continue; }
  // fb_files (Links city carousels, 2026-11-24): what Facebook gets when it differs from Instagram, e.g. a video slide's still frame
  const files = post.fb_files || post.files;
  const missing = files.filter((f) => !existsSync(f));
  if (missing.length) { console.log(`${label} SKIPPED: missing ${missing.map((m) => path.basename(m)).join(', ')}`); continue; }
  if (post.type === 'reel') { console.log(`${label} SKIPPED: a Reel scheduled ahead through the API gets 0 views (proven Nov 2026). Put "fb": true on the post and run ig-load.mjs: the Worker publishes it at its minute`); continue; }
  if (!LIVE) { console.log(`${label} would schedule ${files.length} file(s)`); continue; }

  let id;
  if (post.type === 'carousel' || post.type === 'photo') { // photo = one-image feed post
    const media = [];
    for (const f of files) {
      const fd = new FormData(); fd.set('source', blob(f), path.basename(f)); fd.set('published', 'false'); fd.set('temporary', 'true');
      media.push((await graph('POST', `${P}/photos`, fd, token)).id);
    }
    const params = { message: post.caption, published: 'false', scheduled_publish_time: String(when) };
    media.forEach((m, i) => { params[`attached_media[${i}]`] = JSON.stringify({ media_fbid: m }); });
    id = (await graph('POST', `${P}/feed`, params, token)).id;
  } else {
    const f = post.files[0];
    const start = await graph('POST', `${P}/video_reels`, { upload_phase: 'start' }, token);
    const up = await fetch(start.upload_url, { method: 'POST', body: readFileSync(f),
      headers: { Authorization: `OAuth ${token}`, offset: '0', file_size: String(statSync(f).size) } });
    if (!up.ok) throw new Error(`Reel upload failed: ${up.status}`);
    await graph('POST', `${P}/video_reels`, { upload_phase: 'finish', video_id: start.video_id, video_state: 'SCHEDULED',
      scheduled_publish_time: String(when), description: post.caption }, token);
    id = start.video_id;
  }
  done[post.id] = id; writeFileSync(logFile, JSON.stringify(done, null, 2));
  console.log(`${label} SCHEDULED (${id})`);
}
console.log('\nCheck them in Business Suite > Planner.');
