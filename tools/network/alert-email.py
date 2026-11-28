#!/usr/bin/env python3
"""Plain alert email to the owner (MAIL_FROM, MAIL_TO, MAIL_PASS from the environment).  echo "body" | python3 alert-email.py "subject" """
import os, smtplib, sys
from email.mime.text import MIMEText
from email.utils import formatdate
FROM, TO = os.environ["MAIL_FROM"], os.environ["MAIL_TO"]
msg = MIMEText(sys.stdin.read())
msg["Subject"], msg["From"], msg["To"], msg["Date"] = sys.argv[1], f"Links Network <{FROM}>", TO, formatdate(localtime=True)
pw = os.environ["MAIL_PASS"].strip().replace(" ", "")
with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=60) as s:
    s.login(FROM, pw); s.sendmail(FROM, [TO], msg.as_string())
print("alert sent")
