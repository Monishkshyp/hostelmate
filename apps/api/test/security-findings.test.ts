import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {openDb,migrate,checkProductionDb,type Db} from '../src/db.ts';
import {loadConfig} from '../src/config.ts';
import {seedDemo} from '../src/seed.ts';
import {buildApp} from './helpers/browser.ts';
import {hashPassword} from '../src/crypto.ts';
import * as push from '../src/push.ts';
import {createNotice} from '../src/daily.ts';
import {movementLock} from '../src/movementLock.ts';
import {bus,type LiveEvent} from '../src/bus.ts';
import {readBackupKey,createBackupKey} from '../src/backup.ts';

const MASTER='findings-test-only-master',PW='Fictional findings password 2026';
const ALEX='alex@example.com',SAM='sam@example.com',AVA='ava@example.com',ANNA_GUARD='anna.security@example.com',KTM_GUARD='ktm.security@example.com',ANNA_MESS='anna.mess@example.com',BUS='transport@example.com';
const cfg=loadConfig({env:'test',secret:MASTER,dataDir:'/tmp/hostelmate-findings-unused'});
class Client{
 cookie='';constructor(public app:Awaited<ReturnType<typeof buildApp>>){}
 async call(method:string,url:string,payload?:unknown){
  const r=await this.app.inject({method:method as any,url,payload:payload as any,headers:{cookie:this.cookie}});
  if(r.headers['set-cookie'])this.cookie=String(r.headers['set-cookie']).split(';')[0];return r;
 }
 get=(u:string)=>this.call('GET',u);post=(u:string,p:unknown={})=>this.call('POST',u,p);
}
async function setup(t:TestContext,existing?:Db){
 let db:Db,adminDb:Db|undefined,schema:string|undefined;
 if(existing)db=existing;
 else if(process.env.TEST_POSTGRES_URL){
  adminDb=await openDb({databaseUrl:process.env.TEST_POSTGRES_URL,dataDir:cfg.dataDir});schema='findings_'+crypto.randomUUID().replaceAll('-','');await adminDb.exec(`CREATE SCHEMA ${schema}`);
  const url=new URL(process.env.TEST_POSTGRES_URL);url.searchParams.set('options',`-csearch_path=${schema},public`);db=await openDb({databaseUrl:url.href,dataDir:cfg.dataDir});
 }else db=await openDb({memory:true,dataDir:cfg.dataDir});
 if(!existing){await migrate(db);await seedDemo(db,MASTER);
  await db.query('INSERT INTO accounts(email,role,student_id,hostel_id,email_verified_at,password_hash) SELECT email,role,student_id,hostel_id,now(),$1 FROM approved_accounts',[await hashPassword(PW)]);}
 const app=await buildApp(cfg,db);
 if(!existing)t.after(async()=>{await app.close();await db.close();if(adminDb){try{await adminDb.exec(`DROP SCHEMA ${schema} CASCADE`);}finally{await adminDb.close();}}});
 const login=async(email:string)=>{const c=new Client(app);assert.equal((await c.post('/api/auth/login',{email,password:PW})).statusCode,200);return c;};
 const onDuty=async(email:string)=>{const c=await login(email);assert.equal((await c.post('/api/security/start-duty')).statusCode,200);return c;};
 const row=async(id:string)=>(await db.query('SELECT * FROM complaints WHERE id=$1',[id])).rows[0];
 const count=async()=>(await db.query('SELECT count(*)::int n FROM complaints')).rows[0].n as number;
 return {db,app,login,onDuty,row,count};
}



// Regression tests for the CodeRabbit security findings of 23 Dec 2026 (F-001…F-011).
function phone(){const ecdh=crypto.createECDH('prime256v1');ecdh.generateKeys();
 return {endpoint:`https://fcm.googleapis.com/fcm/send/${crypto.randomBytes(24).toString('base64url')}`,keys:{p256dh:ecdh.getPublicKey().toString('base64url'),auth:crypto.randomBytes(16).toString('base64url')}};}
const outbox=async(db:Db)=>(await db.query('SELECT count(*)::int n FROM push_outbox')).rows[0].n as number;
const studentId=async(db:Db,email:string)=>(await db.query('SELECT id FROM students WHERE email=$1',[email])).rows[0].id as string;

test('F-001: an anonymous logout announces nothing; a real one names only its account',async t=>{
 const {app,login,db}=await setup(t);const seen:LiveEvent[]=[];const on=(e:LiveEvent)=>{if(e.type==='session')seen.push(e);};bus.on('live',on);t.after(()=>bus.off('live',on));
 const anon=new Client(app);
 for(let i=0;i<5;i++)assert.equal((await anon.post('/api/auth/logout',{})).statusCode,200);
 assert.equal(seen.length,0,'anonymous logouts must not wake every live stream');
 const alex=await login(ALEX);const account=(await db.query('SELECT id FROM accounts WHERE email=$1',[ALEX])).rows[0].id;
 assert.equal((await alex.post('/api/auth/logout',{})).statusCode,200);
 assert.deepEqual(seen.map(e=>e.accountId),[account]);
});

test('F-003: push follows the full sign-in rule, including the idle limit and account status',async t=>{
 const {db,login,onDuty}=await setup(t);
 const guard=await onDuty(ANNA_GUARD),alex=await login(ALEX);
 await guard.post('/api/push/subscribe',{subscription:phone()});await alex.post('/api/push/subscribe',{subscription:phone()});
 const security=()=>createNotice(db,{audience:'security',hostelId:'anna',key:`s:${crypto.randomUUID()}`,kind:'evening_summary',title:'Not back',body:'Alex Morgan · Room 102',now:new Date()});
 await security();assert.equal(await outbox(db),1,'an active guard phone is queued');
 // The guard phone has been idle past the 2-hour guard limit: HTTP would sign it out, so push must stop too.
 await db.query(`UPDATE sessions s SET last_seen_at=clock_timestamp()-interval '3 hours' FROM accounts a WHERE a.id=s.account_id AND a.role='security'`);
 let sent=0;const count:push.PushSender=async()=>{sent++;};
 assert.equal(await push.deliverPush(db,count),0);assert.equal(sent,0,'already-queued notice is dropped at send time');
 await security();assert.equal(await outbox(db),0,'nothing new is queued for an idle-expired sign-in');
 // A student whose approval was withdrawn gets nothing either.
 await db.query(`DELETE FROM approved_accounts WHERE email=$1`,[ALEX]);
 await createNotice(db,{audience:'student',studentId:await studentId(db,ALEX),hostelId:'anna',key:'s:x',kind:'transport',title:'Bus',body:'Update',now:new Date()});
 assert.equal(await outbox(db),0);
});

test('F-008: moving a phone to another account drops what was queued for the first',async t=>{
 const {db,login}=await setup(t);
 const alex=await login(ALEX),sam=await login(SAM),p=phone();
 await alex.post('/api/push/subscribe',{subscription:p});
 await createNotice(db,{audience:'student',studentId:await studentId(db,ALEX),hostelId:'anna',key:'q:1',kind:'complaint',title:'Complaint update',body:'Room 102 fan',now:new Date()});
 assert.equal(await outbox(db),1);
 assert.equal((await sam.post('/api/push/subscribe',{subscription:p})).statusCode,200);
 assert.equal(await outbox(db),0,'Alex\'s queued notice must never reach the phone now signed in as Sam');
 const got:string[]=[];assert.equal(await push.deliverPush(db,async(_t,payload)=>{got.push(payload);}),0);assert.equal(got.length,0);
});

test('F-005: the once-a-day gate rule looks at every movement in the day, not just the latest',async()=>{
 const events=['2026-12-10T08:00:00+05:30','2026-12-11T08:00:00+05:30'].map(s=>new Date(s));
 // A stand-in for the database: returns stored movements inside the queried range.
 const q={query:async(_sql:string,[,,from,to]:any[])=>({rows:events.filter(e=>+e>=+new Date(from)&&+e<+new Date(to)).map(e=>({occurred_at:e.toISOString()}))})} as any;
 const lock=async(iso:string)=>(await movementLock(q,'s','OUT_COLLEGE',new Date(iso)))?.toISOString()??null;
 // A delayed upload from earlier on the 10th is refused even though a later (11th) movement exists.
 assert.equal(await lock('2026-12-10T07:00:00+05:30'),new Date('2026-12-11T00:01:00+05:30').toISOString());
 assert.equal(await lock('2026-12-10T18:00:00+05:30'),new Date('2026-12-11T00:01:00+05:30').toISOString());
 assert.equal(await lock('2026-12-11T00:00:30+05:30'),new Date('2026-12-12T00:01:00+05:30').toISOString(),'midnight carry-over and the same day both lock');
 assert.equal(await lock('2026-12-12T00:01:00+05:30'),null,'free again from 00:01');
 assert.equal(await lock('2026-12-09T12:00:00+05:30'),null,'a day with no movement is free');
});

test('F-002: the backup key is checked and read through one open file and never through a symlink',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hm-key-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const real=path.join(dir,'key'),link=path.join(dir,'link');createBackupKey(real);fs.symlinkSync(real,link);
 assert.equal(readBackupKey(real).length,32);
 assert.throws(()=>readBackupKey(link),/owned regular file/);
 fs.writeFileSync(path.join(dir,'short'),Buffer.alloc(16),{mode:0o600});assert.throws(()=>readBackupKey(path.join(dir,'short')));
});
