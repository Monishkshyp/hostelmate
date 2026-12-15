import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
function run(args,extraEnv={}){
 const result=spawnSync(process.execPath,args,{cwd:root,stdio:'inherit',env:{...process.env,...extraEnv}});
 if(result.error){console.error(result.error.message);process.exit(1);}
 if(result.status!==0)process.exit(result.status??1);
}
// Node 24 ships V8 13.6, whose WebAssembly code GC can free an import wrapper that is still being reused.
// PGlite (WASM Postgres) instances opened and closed by API tests trigger it: the test process aborts with
// "Check failed: jit_page.has_value()" or "end > addr". Fixed in V8 9b8ca54d5a; Node 24 backport is
// nodejs/node#66376 (issue #66366, #67556). The flag is forwarded to every per-file test process and is not
// allowed in NODE_OPTIONS. Remove it once the pinned Node release contains the backport (see docs/DECISIONS.md).
const TEST_NODE_FLAGS=['--no-wasm-code-gc'];
function tests(directories){
 const files=directories.flatMap(directory=>fs.readdirSync(path.join(root,directory)).filter(name=>name.endsWith('.test.ts')).sort().map(name=>`${directory}/${name}`));
 run([...TEST_NODE_FLAGS,'--import','tsx','--test',...files]);
}
function typecheck(){
 for(const config of ['apps/api/tsconfig.json','apps/web/tsconfig.json','apps/web/tsconfig.test.json'])run(['node_modules/typescript/bin/tsc','--noEmit','-p',config]);
}

switch(process.argv[2]){
 case 'test': tests(['apps/api/test','apps/web/test']);break;
 case 'test:api': tests(['apps/api/test']);break;
 case 'test:web': tests(['apps/web/test']);break;
 case 'typecheck': typecheck();break;
 case 'build': {
  typecheck();run(['node_modules/vite/bin/vite.js','build','apps/web']);
  const dist=path.join(root,'apps/web/dist');
  const hash=crypto.createHash('sha256').update(fs.readFileSync(path.join(dist,'index.html'))).digest('hex').slice(0,12);
  const worker=path.join(dist,'sw.js');
  fs.writeFileSync(worker,fs.readFileSync(worker,'utf8').replace('hostelmate-shell-v1','hostelmate-shell-'+hash));
  break;
 }
 case 'seed':case 'migrate':run(['--import','tsx','apps/api/src/cli.ts',process.argv[2]]);break;
 case 'start':run(['--import','tsx','apps/api/src/server.ts']);break;
 case 'dev:api':run(['--import','tsx','--watch','apps/api/src/server.ts'],{APP_ENV:'development',DEV_MAILBOX_ENABLED:'true'});break;
 default:console.error('Usage: node scripts/project.mjs test|test:api|test:web|typecheck|build|seed|migrate|start');process.exit(1);
}
