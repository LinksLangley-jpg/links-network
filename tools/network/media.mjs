// Real photos + videos from a news article page (spec v2.1). No downloads here, just what the page offers.
//   node tools/network/media.mjs <article url>   -> prints what it found
// articleMedia(url) -> { images: [{ url, caption, credit, w, h }], videos: [{ id, title, mp4 }] }
const UA = { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36' };
const OUTLET = { 'cbc.ca': 'CBC News', 'globalnews.ca': 'Global News', 'lapresse.ca': 'La Presse', 'radio-canada.ca': 'Radio-Canada',
  'newsroom.calgary.ca': 'City of Calgary', 'journaldemontreal.com': 'Journal de Montréal' };
export const outletName = (u) => { const h = new URL(u).hostname.replace(/^(www|ici|mobile)\./, ''); return OUTLET[h] || h; };
const text = (s = '') => String(s).replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;|&#039;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
// Web requests are retried on a fresh connection. After Calgary's long build (~10 min) the pooled connections to CBC and Global
// have gone stale, and the first request on one fails with "fetch failed": Edmonton lost its feeds in every run on 11-26 and 11-27
// while Calgary and Montreal (fresh connections) were fine. 3 tries, 3 s then 6 s apart.
const fetchText = async (u, tries = 3) => {
  for (let i = 1; ; i++) {
    try { return await (await fetch(u, { headers: UA, signal: AbortSignal.timeout(20000) })).text(); }
    catch (e) { if (i >= tries) throw e; await new Promise((res) => setTimeout(res, 3000 * i)); }
  }
};

// Largest version each outlet will serve
export function bigger(u) {
  u = u.replace(/&#038;/g, '&');
  if (/globalnews\.ca\/wp-content/.test(u)) return u.split('?')[0] + '?quality=90&strip=all';
  if (/lpcdn\.ca\/v2\/\d+x\//.test(u)) return u.replace(/\/v2\/\d+x\//, '/v2/1920x/');
  if (/images\.radio-canada\.ca\/q_auto,w_\d+/.test(u)) return u.replace(/w_\d+/, 'w_2000');
  if (/i\.cbc\.ca\/ais\//.test(u)) return u.split('?')[0]; // CBC "full/max" = original
  if (/content\.presspage\.com\/uploads\/\d+\/\d+_/.test(u)) return u.replace(/\/(\d+)_/, '/1920_');
  return u;
}
const isLogo = (u, cap = '') => /logo|icon|avatar|placeholder|default-share|social-share/i.test(u + ' ' + cap) || /\.(png|svg|gif)(\?|$)/i.test(u);

export async function articleMedia(url) {
  const html = await fetchText(url), images = [], seen = new Set();
  let body = '';
  const add = (u, caption = '', credit = '', w = 0, h = 0) => {
    if (!u || !/^https?:/.test(u)) return;
    const big = bigger(u), key = big.split('?')[0];
    if (seen.has(key) || isLogo(big, caption)) return;
    seen.add(key); images.push({ url: big, caption: text(caption), credit: text(credit), w: Number(w) || 0, h: Number(h) || 0 });
  };
  // 1. structured data (schema.org ImageObject), the most reliable source of captions + credits
  const walk = (x) => {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x)) return x.forEach(walk);
    if (x.image) for (const im of [].concat(x.image)) {
      if (typeof im === 'string') add(im);
      else if (im && typeof im === 'object') add(im.contentUrl || im.url, im.caption || im.name, im.creditText || im.copyrightHolder?.name || im.author?.name || '', im.width, im.height);
    }
    if (typeof x.articleBody === 'string' && x.articleBody.length > body.length) body = x.articleBody;
    if (x['@graph']) walk(x['@graph']);
  };
  for (const [, blk] of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)) { try { walk(JSON.parse(blk)); } catch {} }
  // 2. Open Graph fallback
  for (const [, a, b] of html.matchAll(/property="og:image"[^>]*content="([^"]+)"|content="([^"]+)"[^>]*property="og:image"/g)) add(a || b);
  // 3. credits from figcaptions when the structured data had none (e.g. "PHOTO FOURNIE PAR ...", "(Name/CBC)", "Photo : Radio-Canada")
  const caps = [...html.matchAll(/<figcaption[^>]*>([\s\S]*?)<\/figcaption>/g)].map((m) => text(m[1]));
  for (const im of images) {
    if (im.credit) continue;
    const cap = caps.find((c) => im.caption && c.includes(im.caption.slice(0, 30))) || '';
    // only real credit formats: "PHOTO FOURNIE PAR X" / "PHOTO X, LA PRESSE" (capitals), "Photo: X" / "Photo : X", "(X/CBC)", "THE CANADIAN PRESS/X".
    // ("photo of a man looking at a phone" is a description, not a credit: 11-25 Calgary)
    const m = cap.match(/(PHOTO [A-ZÉÈÀÇ][^.]{0,80}|\bPhoto ?: ?[A-ZÉ][^.]{0,60}|\(([^()]{2,60}\/[^()]{2,30})\)|THE CANADIAN PRESS[^.]{0,40})/);
    if (m) im.credit = (m[2] || m[1]).trim();
  }
  for (const im of images) if (!im.credit || /^(photo|image|picture) (of|showing)\b/i.test(im.credit) || im.credit.length > 70) im.credit = outletName(url);
  // 4. Global News videos (the embed page exposes the direct .mp4 + its title)
  const videos = [];
  if (/globalnews\.ca/.test(url)) {
    const ids = [...new Set([...html.matchAll(/data-video-id="(\d+)"/g)].map((m) => m[1]))].slice(0, 4);
    for (const id of ids) {
      try {
        const e = await fetchText(`https://globalnews.ca/video/embed/${id}/`);
        const mp4 = (e.match(/"contentUrl"\s*:\s*"([^"]+\.mp4[^"]*)"/) || e.match(/(https:[^"' ]+\.mp4)/) || [])[1];
        const title = text((e.match(/"name"\s*:\s*"([^"]+)"/) || [])[1] || '');
        const dur = (e.match(/"duration"\s*:\s*"([^"]+)"/) || [])[1] || '';
        const air = Date.parse((e.match(/"airDate"\s*:\s*"([^"]+)"/) || [])[1] || ''); // only a video aired with the story can be used
        const uploaded = air ? new Date(air).toISOString() : '';
        if (mp4) videos.push({ id, title, mp4: mp4.replace(/\\\//g, '/'), duration: dur, uploaded });
      } catch {}
    }
  }
  // the article's words, so the writer does not have to fetch pages that block bots (CBC, City of Calgary, 11-25)
  if (body.length < 400) body = [...html.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)].map((m) => text(m[1])).filter((t) => t.length > 60 && t.length < 1200 && !/cookie|subscribe|newsletter|sign up|sign in|quick links|^menu |preparing your download|sensitive and\/or legal subject matter|©/i.test(t)).join('\n');
  return { images, videos, text: text(body.replace(/\n/g, ' NEWLINE ')).replace(/ NEWLINE /g, '\n').slice(0, 2500) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const m = await articleMedia(process.argv[2]);
  console.log(JSON.stringify(m, null, 1));
}
