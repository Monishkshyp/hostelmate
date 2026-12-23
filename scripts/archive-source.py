#!/usr/bin/env python3
"""Portable source archive; excludes runtime state, secrets, dependencies and Git internals."""
from pathlib import Path
import argparse,os,tarfile
ROOT=Path(__file__).resolve().parent.parent
p=argparse.ArgumentParser();p.add_argument('destination',type=Path);a=p.parse_args()
a.destination.parent.mkdir(parents=True,exist_ok=True)
excluded={'.git','.local','node_modules','dist','backups','__pycache__','.DS_Store'}
# Runtime state and secrets never belong in a source archive, wherever DATA_DIR points.
runtime_names={'pgdata','dev-secret','kiosk-keys.json','pglite.lock'}
data_dir=Path(os.environ['DATA_DIR']).resolve() if os.environ.get('DATA_DIR') else None
def runtime(item):
    if data_dir and (item.resolve()==data_dir or data_dir in item.resolve().parents):return True
    return any(part in runtime_names for part in item.relative_to(ROOT).parts)
with tarfile.open(a.destination,'x:gz') as archive:
    for item in sorted(ROOT.rglob('*')):
        rel=item.relative_to(ROOT)
        if any(part in excluded for part in rel.parts) or item.is_symlink() or runtime(item):continue
        if item.name.startswith('.env') and item.name!='.env.example':continue
        if item.is_file() and not item.name.endswith('.log'):archive.add(item,arcname=str(Path('hostelmate')/rel),recursive=False)
print(a.destination.resolve())
