// Usage: node render.mjs posts/<slug>.json
// A post is either one slide (fields at the top level) or a carousel: { "slides": [ {...}, {...} ] }.
// Each slide names its "template" (headline, story, breaking, debate, brief, quote, end).
// Writes out/<date>/<slug>/slide-N-3x4.png (plus -4x5 copies if "boost": true).
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, statSync } from 'node:fs';
import { resolve, dirname, basename } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
// Mac locally; GitHub's Linux runner sets CHROME=google-chrome (and needs --no-sandbox)
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const LINUX = process.platform === 'linux';

const postFile = resolve(process.argv[2] || '');
const post = JSON.parse(readFileSync(postFile, 'utf8'));
const slug = basename(postFile, '.json');
const date = post.date || new Date().toISOString().slice(0, 10);
const outDir = resolve(ROOT, 'out', date, slug);
mkdirSync(outDir, { recursive: true });

if (/[–—]/.test(JSON.stringify(post))) {
  console.error('Refusing: post contains an en or em dash. Rewrite the copy.');
  process.exit(1);
}

const slides = post.slides || [post];
// Another city's page (post.brand, e.g. Surrey Links, added 2026-10-30): swap the Langley Links marks in the template
// (wordmark, stamps, handle, logo). Only the template is changed, never the post's own text.
// Optional b.mark = [big word, spaced word] for the boxed wordmark and b.stamp for "LINKS LANGLEY" stamps
// (Surreylinks, 2026-10-30: its page name puts the city first, so "LINKS SURREY" would be wrong).
const rebrand = (html, b) => html
  .replace(/<b>LINKS<\/b><span>((<i>[A-Z]<\/i>)+)<\/span>/g, (m) => b.mark ? `<b>${b.mark[0]}</b><span>${[...b.mark[1]].map(c => `<i>${c}</i>`).join('')}</span>` : m)
  // b.wm = fact-slide header wordmark [bold word, coloured word] (Coquitlam Links reads city first, 2026-11-03)
  .replace(/LINKS<span>LANGLEY<\/span>/g, (m) => b.wm ? `${b.wm[0]}<span>${b.wm[1]}</span>` : m)
  .replace(/LINKS LANGLEY/g, b.stamp || 'LINKS ' + b.word).replace(/Links Langley/g, b.name)
  // b.accent swaps the Langley teal for the city's colour (Surreylinks = logo red, 2026-10-30)
  // b.bg swaps the fact slides' teal-black for the city's dark (Coquitlam violet-black, 2026-11-03)
  .replace(/#07100F/gi, b.bg || '#07100F').replace(/7, *16, *15/g, b.bg_rgb || '7,16,15')
  .replace(/#6DE8E0/gi, b.accent || '#6DE8E0').replace(/109, *232, *224/g, b.accent_rgb || '109,232,224')
  .replace('</head>', b.accent ? `<style>:root{--teal:${b.accent}!important;--teal-deep:${b.accent_deep}!important}</style>\n</head>` : '</head>')
  .replace(/<i>L<\/i><i>A<\/i><i>N<\/i><i>G<\/i><i>L<\/i><i>E<\/i><i>Y<\/i>/g, [...b.word].map(c => `<i>${c}</i>`).join(''))
  .replace(/@linkslangley/g, '@' + b.handle).replace(/@LINKSLANGLEY/g, '@' + b.handle.toUpperCase())
  .replace(/\.\.\/assets\/logo\.png/g, b.logo)
  .replace(/LANGLEY/g, b.word).replace(/Langley/g, b.word[0] + b.word.slice(1).toLowerCase());
// "square": true = one 1080x1080 image (tweet-square template, added 2026-10-30)
// Surreylinks posts are 1080x1350 (the owner 2026-10-30); "h": 1080 still gives the square version
// "story_frame": true = a native 1080x1920 Instagram Story (story-weather-roads, 2026-11-01)
const sizes = post.story_frame ? [{ name: '9x16', h: 1920 }] : post.square ? [{ name: post.h === 1080 ? '1x1' : post.h === 1440 ? '3x4' : '4x5', h: post.h || 1350 }] : [{ name: '3x4', h: 1440 }];
if (post.boost) sizes.push({ name: '4x5', h: 1350 });

slides.forEach((slide, i) => {
  const raw = readFileSync(resolve(ROOT, 'templates', `${slide.template || 'headline'}.html`), 'utf8');
  const template = post.brand ? rebrand(raw, post.brand) : raw;
  const data = { ...slide };
  // image fields are paths relative to the post file
  for (const k of ['photo', 'head_img', 'forecast_img', 'inset']) {
    if (slide[k]) data[k] = pathToFileURL(resolve(dirname(postFile), slide[k])).href;
  }
  if (post.slides && !slide.count) data.count = `${i + 1}/${slides.length}`;
  if (post.slides && i === slides.length - 1) data.last = true;

  for (const s of sizes) {
    const html = template
      .replace(/--h: 1440px;/, `--h: ${s.h}px;`)
      .replace('</head>', `<style>:root{--h:${s.h}px}</style>\n${post.theme === 'light' ? `<style>${readFileSync(resolve(ROOT, 'templates', 'fact-light.css'), 'utf8')}</style>\n` : ''}</head>`)
      .replace('<script>', `<script>window.POST = ${JSON.stringify(data)};</script>\n<script>`)
      // "story": true (the owner 2026-11-01, morning moves to Instagram Stories): no SWIPE or 2/5, and Stories have replies, not comments
      .replace('</body>', post.story ? `<style>.swipe,.count{display:none!important}</style><script>addEventListener('load',()=>{const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
for(let n;(n=w.nextNode());)n.nodeValue=n.nodeValue.replace(/COMMENT YOUR/g,'REPLY WITH YOUR').replace(/Answer in tomorrow's (morning )?post/g,'Answer with the next riddle')})</script>\n</body>` : '</body>');
    const tmp = resolve(ROOT, 'templates', `_render-${slug}-${process.pid}-${i}.html`);
    writeFileSync(tmp, html);
    const png = resolve(outDir, `slide-${i + 1}-${s.name}.png`);
    // Chrome occasionally fails on a single run; retry up to 3 times before giving up
    const shoot = () => execFileSync(CHROME, [
      '--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files', ...(LINUX ? ['--no-sandbox', '--font-render-hinting=none'] : []),
      '--virtual-time-budget=6000', `--window-size=1080,${s.h}`,
      // overlay templates (morning-game) render with a see-through background
      ...(slide.transparent ? ['--default-background-color=00000000'] : []),
      `--screenshot=${png}`, pathToFileURL(tmp).href,
    ], { stdio: 'ignore', timeout: 45000, killSignal: 'SIGKILL' });   // a hung Chrome counts as a failure
    // Chrome 156 (2026-11-04) sometimes exits non-zero on a "Teardown watchdog" AFTER writing the screenshot: a fresh PNG counts as success
    for (let attempt = 1; ; attempt++) {
      const t0 = Date.now();
      try { shoot(); break; } catch (e) {
        if (existsSync(png) && statSync(png).mtimeMs >= t0 - 1000 && statSync(png).size > 0) break;
        if (attempt >= 3) throw e; console.error(`chrome failed on slide ${i + 1}, retry ${attempt}`);
      }
    }
    rmSync(tmp);
    console.log('wrote', png);
  }
});
