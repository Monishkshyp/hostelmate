#!/usr/bin/env python3
"""Start/stop only this project's local demo server. Runtime files stay outside Git."""
from pathlib import Path
import argparse, json, os, shutil, signal, subprocess, time, urllib.request
ROOT = Path(__file__).resolve().parent.parent
LOCAL = ROOT / '.local'
PID = LOCAL / 'server.pid'

def running(pid):
    try:
        args = subprocess.check_output(['ps','-p',str(pid),'-o','args='],text=True).strip()
        return 'apps/api/src/server.ts' in args
    except (subprocess.CalledProcessError, ProcessLookupError): return False

parser=argparse.ArgumentParser()
parser.add_argument('action', choices=['start','stop','status'])
parser.add_argument('--lan',action='store_true')
a=parser.parse_args()
port=int(os.environ.get('PORT','3000'))
pid=int(PID.read_text()) if PID.exists() else None
if a.action=='stop':
    if pid and running(pid):
        os.kill(pid,signal.SIGTERM)
        for _ in range(30):
            if not running(pid):break
            time.sleep(.1)
        if running(pid):os.kill(pid,signal.SIGKILL)
    PID.unlink(missing_ok=True)
    print('Local project server stopped.')
elif a.action=='status':
    print(json.dumps({'running':bool(pid and running(pid)),'url':f'http://localhost:{port}'}))
else:
    if pid and running(pid):raise SystemExit('This project server is already running.')
    node=os.environ.get('HOSTELMATE_NODE') or shutil.which('node')
    if not node:raise SystemExit('Install Node.js or set HOSTELMATE_NODE to its executable.')
    LOCAL.mkdir(mode=0o700,exist_ok=True)
    env=os.environ.copy();env['APP_ENV']='development';env.setdefault('DEV_MAILBOX_ENABLED','true');env['HOST']='0.0.0.0' if a.lan else '127.0.0.1'
    with (LOCAL/'server.log').open('ab') as log:
        p=subprocess.Popen([node,'--import','tsx','apps/api/src/server.ts'],cwd=ROOT,env=env,stdin=subprocess.DEVNULL,stdout=log,stderr=log,start_new_session=True)
    PID.write_text(str(p.pid));PID.chmod(0o600)
    for _ in range(40):
        if p.poll() is not None:raise SystemExit('Server exited; see .local/server.log.')
        try:
            response=urllib.request.urlopen(f'http://localhost:{port}/api/health',timeout=1)
            if response.status==200:print(f'Hostel Mate running at http://localhost:{port}');break
        except Exception:time.sleep(.2)
    else:raise SystemExit('Server did not become healthy; see .local/server.log.')
