#!/usr/bin/env python3
"""Portable source archive; excludes runtime state, secrets, dependencies and Git internals."""
from pathlib import Path
import argparse,tarfile
ROOT=Path(__file__).resolve().parent.parent
p=argparse.ArgumentParser();p.add_argument('destination',type=Path);a=p.parse_args()
a.destination.parent.mkdir(parents=True,exist_ok=True)
excluded={'.git','.local','node_modules','dist','backups','__pycache__','.DS_Store'}
with tarfile.open(a.destination,'x:gz') as archive:
    for item in sorted(ROOT.rglob('*')):
        rel=item.relative_to(ROOT)
        if any(part in excluded for part in rel.parts) or item.is_symlink():continue
        if item.name.startswith('.env') and item.name!='.env.example':continue
        if item.is_file() and not item.name.endswith('.log'):archive.add(item,arcname=str(Path('hostelmate')/rel),recursive=False)
print(a.destination.resolve())
