import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const run=args=>{const r=spawnSync(process.execPath,args,{cwd:root,stdio:'inherit',env:process.env});if(r.status!==0)process.exit(r.status??1)};
const command=process.argv[2];
if(command==='test')run(['--import','tsx','--test',...fs.readdirSync(path.join(root,'apps/api/test')).filter(x=>x.endsWith('.test.ts')).map(x=>'apps/api/test/'+x)]);
else if(command==='build'){run(['node_modules/typescript/bin/tsc','--noEmit','-p','apps/api/tsconfig.json']);run(['node_modules/typescript/bin/tsc','--noEmit','-p','apps/web/tsconfig.json']);run(['node_modules/vite/bin/vite.js','build','apps/web']);const dist=path.join(root,'apps/web/dist');const hash=crypto.createHash('sha256').update(fs.readFileSync(path.join(dist,'index.html'))).digest('hex').slice(0,12);const sw=path.join(dist,'sw.js');fs.writeFileSync(sw,fs.readFileSync(sw,'utf8').replace('hostelmate-shell-v1','hostelmate-shell-'+hash));}
else if(command==='seed'||command==='migrate')run(['--import','tsx','apps/api/src/cli.ts',command]);
else if(command==='start')run(['--import','tsx','apps/api/src/server.ts']);
else{console.error('Usage: node scripts/project.mjs test|build|seed|migrate|start');process.exit(1)}
