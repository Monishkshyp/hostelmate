#!/usr/bin/env python3
"""Build a source allowlist artifact. Never archive the working directory wholesale."""
import hashlib,json,pathlib,subprocess,sys,tarfile
root=pathlib.Path(__file__).resolve().parents[3]
out=pathlib.Path(sys.argv[1]).resolve()
if root==out or root in out.parents: raise SystemExit('Release output must be outside the source repository')
out.parent.mkdir(parents=True,exist_ok=True)
files=[root/x for x in ['package.json','package-lock.json','apps/api/package.json','apps/web/package.json','database/runtime-grants.sql','infra/aws/staging/host-install.py']]
for directory in ['apps/api/src','apps/web/dist','database/migrations','database/seeds']:
 files.extend(p for p in (root/directory).rglob('*') if p.is_file())
if not (root/'apps/web/dist/index.html').is_file(): raise SystemExit('Build the web app first')
for p in files:
 if p.is_symlink() or '.env' in p.name or p.name.endswith(('.db','.hmbak','.log')): raise SystemExit('Unsafe archive member')
with tarfile.open(out,'w:gz') as t:
 for p in sorted(set(files)):
  info=t.gettarinfo(str(p),arcname=str(p.relative_to(root)))
  info.uid=info.gid=0;info.uname=info.gname='';info.mode=0o644
  with p.open('rb') as stream:t.addfile(info,stream)
manifest={'commit':subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip(),'sha256':hashlib.sha256(out.read_bytes()).hexdigest(),'files':len(set(files))}
out.with_suffix(out.suffix+'.json').write_text(json.dumps(manifest,indent=2)+'\n')
print(json.dumps(manifest))
