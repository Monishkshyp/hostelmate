import { loadConfig } from './config.ts';
import { openDb, migrate, checkProductionDb } from './db.ts';
import {queuedMail,sesSender,startMailWorker} from './mailQueue.ts';
import { buildApp } from './app.ts';

const cfg = loadConfig();
const db = await openDb(cfg);
if(cfg.env==='production')await checkProductionDb(db);else await migrate(db);
const mail=cfg.emailProvider==='ses'?sesSender(cfg):null;
const app = await buildApp(cfg, db,mail?queuedMail(cfg):undefined);
if(mail){const stop=startMailWorker(db,cfg.secret,mail.send,()=>app.log.error('Mail worker failed'));app.addHook('onClose',async()=>{await stop();mail.close();});}
await app.listen({ port: cfg.port, host: process.env.HOST ?? (cfg.env === 'development' ? '127.0.0.1' : '0.0.0.0') });
console.log(`API on :${cfg.port} (db: ${db.kind}, env: ${cfg.env}, web: ${cfg.webDist ? 'served' : 'not built'})`);
let stopping=false;
for(const sig of ['SIGINT','SIGTERM']) process.on(sig,async()=>{
  if(stopping)return;stopping=true;
  try{await app.close();await db.close();process.exitCode=0;}
  catch(error){console.error('Shutdown failed',error);process.exitCode=1;}
});
