#!/usr/bin/env python3
"""Email the owner the Links network daily preview (images inline, captions, sources, status per page).
python3 tools/network/preview-email.py out/<date>/network/summary.json [--print]
Addresses and the Gmail app password come from the environment (MAIL_FROM, MAIL_TO, MAIL_PASS), never from this file."""
import json, os, smtplib, subprocess, sys, tempfile
from email.mime.image import MIMEImage
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from email.utils import formatdate, make_msgid
from html import escape

FROM, TO = os.environ["MAIL_FROM"], os.environ["MAIL_TO"]
s = json.load(open(sys.argv[1]))
tmp = tempfile.mkdtemp(prefix="links-preview-")
parts, images = [], []
counts = []
for c in s["cities"]:
    counts.append(f"{c['city']} {len(c['posts'])}")
    parts.append(f"<h2 style='font:700 20px Arial;margin:28px 0 4px'>{escape(c['city'])}</h2>"
                 f"<p style='font:14px Arial;color:#555;margin:0 0 12px'>{escape(c['status'] or '')}</p>")
    for p in c["posts"]:
        imgs = []
        for i, f in enumerate([p["png"], p.get("still") or p["png"]]):
            jpg = os.path.join(tmp, f"{p['id']}-{i}.jpg")
            subprocess.run(["sips", "-s", "format", "jpeg", "-s", "formatOptions", "80", "-Z", "720", f, "--out", jpg], capture_output=True)
            cid = make_msgid(domain="links.preview")[1:-1]; images.append((cid, jpg)); imgs.append(cid)
        tag = "REEL with subtitles (still frame shown)" if p.get("reel") else ("slide 2: VIDEO with subtitles" if p.get("video") else "slide 2: white card")
        parts.append(f"<table style='margin:0 0 22px;border-collapse:collapse'><tr>"
                     + "".join(f"<td style='vertical-align:top;padding-right:10px'><img src='cid:{x}' width='220' style='display:block;border-radius:6px'></td>" for x in imgs)
                     + f"<td style='vertical-align:top;font:14px/1.45 Arial;max-width:380px;padding-left:6px'>"
                     f"<b>{escape(p['at'].replace('T', ' at '))}</b> &middot; <span style='color:#777'>{tag}</span><br><br>{escape(p['caption']).replace(chr(10), '<br>')}"
                     f"<br><br><span style='color:#777'>Source: <a href='{escape(p['url'])}'>{escape(p['source'].split(',')[0])}</a></span></td></tr></table>")
    for d in c["dropped"]:
        parts.append(f"<p style='font:13px Arial;color:#a33'>Dropped by the safety check: \"{escape(d['headline'])}\" ({escape('; '.join(d['why']))})</p>")

msg = MIMEMultipart("related")
msg["Subject"] = f"Links daily posts {s['date']}: " + ", ".join(counts) + ("" if s["live"] else " (preview only)")
msg["From"], msg["To"], msg["Date"] = f"Links Network <{FROM}>", TO, formatdate(localtime=True)
intro = ("These go up automatically at the times shown." if s["live"] else "Preview only: nothing was posted.")
msg.attach(MIMEText(f"<div style='max-width:760px'><p style='font:15px Arial'>{intro}</p>{''.join(parts)}</div>", "html"))
for cid, jpg in images:
    if os.path.exists(jpg):
        im = MIMEImage(open(jpg, "rb").read(), "jpeg"); im.add_header("Content-ID", f"<{cid}>"); im.add_header("Content-Disposition", "inline", filename=os.path.basename(jpg)); msg.attach(im)
if "--print" in sys.argv:
    print(msg["Subject"]); print(f"{len(images)} image(s)"); sys.exit(0)
pw = os.environ["MAIL_PASS"].strip().replace(" ", "")
with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=60) as smtp:
    smtp.login(FROM, pw); smtp.sendmail(FROM, [TO], msg.as_string())
print(f"sent: {msg['Subject']}")
