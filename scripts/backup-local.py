#!/usr/bin/env python3
"""Back up a stopped PGlite demo database, including the secret needed to read its HMAC records."""
from pathlib import Path
import argparse,datetime,os,tarfile,urllib.request
ROOT=Path(__file__).resolve().parent.parent
p=argparse.ArgumentParser();p.add_argument('directory',type=Path);a=p.parse_args()
try:
    response=urllib.request.urlopen(f"http://localhost:{os.environ.get('PORT','3000')}/api/health",timeout=1)
except Exception:response=None
if response is not None:raise SystemExit('Stop the local server before making a database backup.')
if (ROOT/'.local/server.pid').exists():raise SystemExit('Run scripts/local-server.py stop first.')
local=ROOT/'.local'
if not (local/'pgdata').exists():raise SystemExit('No local database to back up.')
a.directory.mkdir(parents=True,mode=0o700,exist_ok=True)
out=a.directory/f"hostelmate-data-{datetime.datetime.now().strftime('%Y%m%d-%H%M%S')}.tar.gz"
with tarfile.open(out,'x:gz') as archive:
    for name in ['pgdata','dev-secret','kiosk-keys.json']:
        if (local/name).exists():archive.add(local/name,arcname=name)
out.chmod(0o600);print(out)
