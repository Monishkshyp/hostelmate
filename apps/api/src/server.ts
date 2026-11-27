import { loadConfig } from './config.ts';
import { openDb, migrate } from './db.ts';
import { buildApp } from './app.ts';

const cfg = loadConfig();
const db = await openDb(cfg);
await migrate(db);
const app = await buildApp(cfg, db);
await app.listen({ port: cfg.port, host: process.env.HOST ?? '0.0.0.0' });
console.log(`API on :${cfg.port} (db: ${db.kind}, env: ${cfg.env}, web: ${cfg.webDist ? 'served' : 'not built'})`);
let stopping=false;
for(const sig of ['SIGINT','SIGTERM']) process.on(sig,async()=>{
  if(stopping)return;stopping=true;
  try{await app.close();await db.close();process.exitCode=0;}
  catch(error){console.error('Shutdown failed',error);process.exitCode=1;}
});
