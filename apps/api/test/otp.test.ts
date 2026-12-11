import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {openDb,migrate,type Db,type Q} from '../src/db.ts';
import {loadConfig} from '../src/config.ts';
import {seedDemo} from '../src/seed.ts';
import {buildApp} from './helpers/browser.ts';
import {hmac} from '../src/crypto.ts';
import {cleanupOtpState,lockOtpSubject} from '../src/otpSecurity.ts';
import {devOutbox,type EmailProvider} from '../src/email.ts';
import {securitySummary} from '../src/monitoring.ts';

const EMAIL='alex@example.com',SECRET='otp-test-only-fictional-secret';
const cfg=loadConfig({env:'test',secret:SECRET,dataDir:'/tmp/hostelmate-otp-unused',devMailboxEnabled:true});
const key=(purpose:string,value:string)=>hmac(SECRET,purpose,value);
const mailCode=async(db:Db,email=EMAIL)=>{
 const row=(await db.query("SELECT body FROM dev_outbox WHERE to_email=$1 AND subject='Your verification code' ORDER BY id DESC LIMIT 1",[email])).rows[0];
 assert.ok(row,'expected a development-only verification message');return row.body.match(/code is (\d{6})/)[1] as string;
};
async function fixture(t:TestContext,provider?:EmailProvider){
 let db:Db,admin:Db|undefined,schema:string|undefined;
 // CI runs this entire file again against pooled PostgreSQL, each test in an isolated schema.
 // Never fall back to DATABASE_URL: these tests must not touch a running application database.
 if(process.env.TEST_POSTGRES_URL){
  admin=await openDb({databaseUrl:process.env.TEST_POSTGRES_URL,dataDir:cfg.dataDir});
  schema='otp_test_'+crypto.randomUUID().replaceAll('-','');
  await admin.exec(`CREATE SCHEMA ${schema}`);
  const url=new URL(process.env.TEST_POSTGRES_URL);url.searchParams.set('options',`-csearch_path=${schema},public`);
  db=await openDb({databaseUrl:url.href,dataDir:cfg.dataDir});
 }else db=await openDb({memory:true,dataDir:cfg.dataDir});
 t.after(async()=>{await db.close();if(admin){try{await admin.exec(`DROP SCHEMA ${schema} CASCADE`);}finally{await admin.close();}}});
 await migrate(db);await seedDemo(db,SECRET);
 const app=await buildApp(cfg,db,provider);t.after(()=>app.close());
 const request=(email:unknown=EMAIL,remoteAddress='127.0.0.1')=>app.inject({method:'POST',url:'/api/auth/otp/request',remoteAddress,payload:{email}});
 const verify=(code:unknown,email:unknown=EMAIL,remoteAddress='127.0.0.1')=>app.inject({method:'POST',url:'/api/auth/otp/verify',remoteAddress,payload:{email,code}});
 return {db,app,request,verify};
}

test('OTP requests hide roster membership; codes are hashed and never accept client roles',async t=>{
 const {db,app,request,verify}=await fixture(t);
 const a=await request(),b=await request('unknown@example.com');assert.equal(a.statusCode,200);assert.deepEqual(a.json(),b.json());
 assert.equal((await db.query("SELECT count(*)::int n FROM email_otps WHERE email='unknown@example.com'")).rows[0].n,0);
 const code=await mailCode(db),stored=(await db.query('SELECT code_hash FROM email_otps WHERE email=$1',[EMAIL])).rows[0].code_hash;
 assert.equal(stored,key('otp:'+EMAIL,code));assert.notEqual(stored,code);
 assert.equal((await verify(code,'sam@example.com')).statusCode,400);
 assert.equal((await verify(Number(code))).statusCode,400);
 assert.equal((await app.inject({method:'POST',url:'/api/auth/otp/verify',payload:{email:'  ALEX@EXAMPLE.COM  ',code,role:'admin',hostelId:'ktm'}})).statusCode,200);
 assert.equal((await db.query('SELECT role FROM accounts WHERE email=$1',[EMAIL])).rows[0].role,'student');
 assert.equal((await verify(code)).statusCode,400);
 for(const email of [null,{},['alex@example.com'],'x'.repeat(255)+'@example.com'])assert.equal((await request(email)).statusCode,400);
});

test('concurrent valid submissions consume one OTP and create exactly one account/session',async t=>{
 const {db,app,request}=await fixture(t);await request();const code=await mailCode(db);
 const second=await buildApp(cfg,db);t.after(()=>second.close());
 const results=await Promise.all(Array.from({length:12},(_,i)=>(i%2?app:second).inject({method:'POST',url:'/api/auth/otp/verify',payload:{email:EMAIL,code}})));
 assert.equal(results.filter(r=>r.statusCode===200).length,1);assert.equal(results.filter(r=>r.statusCode===400).length,11);
 assert.equal(results.filter(r=>r.headers['set-cookie']).length,1);
 assert.equal((await db.query('SELECT count(*)::int n FROM accounts')).rows[0].n,1);
 assert.equal((await db.query('SELECT count(*)::int n FROM sessions')).rows[0].n,1);
 assert.equal((await db.query('SELECT attempts FROM email_otps')).rows[0].attempts,1);
 assert.equal((await db.query("SELECT count(*)::int n FROM dev_outbox WHERE subject='Your verification code'")).rows[0].n,0);
});

test('concurrent wrong and malformed codes cannot exceed five attempts or revive an exhausted OTP',async t=>{
 const {db,request,verify}=await fixture(t);await request();const code=await mailCode(db);
 const wrong=code==='000000'?'000001':'000000';
 const results=await Promise.all(Array.from({length:12},(_,i)=>verify(i%2?wrong:{code})));
 assert.ok(results.every(r=>r.statusCode===400));
 const row=(await db.query('SELECT attempts,consumed_at FROM email_otps')).rows[0];assert.equal(row.attempts,5);assert.ok(row.consumed_at);
 assert.equal((await verify(code)).statusCode,400);assert.equal((await db.query('SELECT count(*)::int n FROM sessions')).rows[0].n,0);
 assert.equal((await db.query('SELECT count(*)::int n FROM dev_outbox')).rows[0].n,0);
});

test('consecutive OTP failures accumulate across reissued codes, lock temporarily, and raise an aggregate alert',async t=>{
 const {db,request,verify}=await fixture(t),wrong='999999';
 for(let issue=0;issue<2;issue++){
  assert.equal((await request()).statusCode,200);const real=await mailCode(db);assert.notEqual(real,wrong);
  for(let i=0;i<5;i++)assert.equal((await verify(wrong)).statusCode,400);
  await db.query('UPDATE auth_rate_limits SET expires_at=clock_timestamp()-interval \'1 second\' WHERE key_hash=$1',[key('otp-request-email',EMAIL)]);
 }
 assert.equal((await request()).statusCode,200);const current=await mailCode(db);
 assert.equal((await verify(current)).statusCode,429,'a correct code must wait through the consecutive-failure lock');
 const summary=await securitySummary(db);assert.ok(summary.alerts.some(a=>a.code==='otp_failures'),JSON.stringify((await db.query('SELECT event,hits FROM security_counters')).rows));
 assert.equal((await db.query('SELECT count(*)::int n FROM sessions')).rows[0].n,0);
});

test('OTP request and verification daily email caps persist across rolling short windows',async t=>{
 const {db,request,verify}=await fixture(t);
 for(let i=0;i<10;i++){
  assert.equal((await request()).statusCode,200);
  await db.query('UPDATE auth_rate_limits SET expires_at=clock_timestamp()-interval \'1 second\' WHERE key_hash=$1',[key('otp-request-email',EMAIL)]);
 }
 assert.equal((await request()).statusCode,429);
 // A separate email proves the verification cap independently of the request cap.
 const second='sam@example.com';
 for(let batch=0;batch<6;batch++){
  await db.query('UPDATE auth_rate_limits SET expires_at=clock_timestamp()-interval \'1 second\' WHERE key_hash=$1',[key('otp-request-email',second)]);
  assert.equal((await request(second)).statusCode,200);
  for(let i=0;i<5;i++)assert.equal((await verify('999999',second)).statusCode,400);
  await db.query('DELETE FROM auth_failure_limits WHERE key_hash=$1',[key('otp-consecutive',second)]);
 }
 await db.query('UPDATE auth_rate_limits SET expires_at=clock_timestamp()-interval \'1 second\' WHERE key_hash=$1',[key('otp-request-email',second)]);
 assert.equal((await request(second)).statusCode,200);const last=await mailCode(db,second);
 assert.equal((await verify(last,second)).statusCode,429);
 assert.equal((await db.query('SELECT hits FROM auth_rate_limits WHERE key_hash=$1',[key('otp-verify-daily-email',second)])).rows[0].hits,30);
});

test('concurrent resends enforce a shared quota and only the newest code is usable',async t=>{
 const {db,request,verify}=await fixture(t);
 const results=await Promise.all(Array.from({length:10},()=>request()));
 assert.equal(results.filter(r=>r.statusCode===200).length,5);assert.equal(results.filter(r=>r.statusCode===429).length,5);
 const rows=(await db.query('SELECT code_hash,consumed_at FROM email_otps')).rows;
 assert.equal(rows.length,5);assert.equal(rows.filter(r=>!r.consumed_at).length,1);
 assert.equal(new Set(rows.map(r=>r.code_hash)).size,5);
 assert.equal((await db.query('SELECT count(*)::int n FROM dev_outbox')).rows[0].n,1);
 assert.equal((await verify(await mailCode(db))).statusCode,200);
 assert.equal((await request()).statusCode,429);
});

test('a resend rejects a previous code and simultaneous verify/resend cannot leave two live codes',async t=>{
 const {db,request,verify}=await fixture(t);await request();const old=await mailCode(db);await request();
 const newer=await mailCode(db);assert.notEqual(newer,old);assert.equal((await verify(old)).statusCode,400);
 const results=await Promise.all([verify(newer),request()]);assert.equal(results[1].statusCode,200);assert.ok([200,400].includes(results[0].statusCode));
 assert.equal((await verify(newer)).statusCode,400);assert.equal((await verify(await mailCode(db))).statusCode,200);
 assert.equal((await db.query('SELECT count(*)::int n FROM email_otps WHERE consumed_at IS NULL')).rows[0].n,0);
});

test('expired OTPs fail and corrupted stored digests fail closed',async t=>{
 const {db,request,verify}=await fixture(t);await request();const old=await mailCode(db);
 await db.query("UPDATE email_otps SET expires_at=clock_timestamp()-interval '1 second'");assert.equal((await verify(old)).statusCode,400);
 await request();const code=await mailCode(db);await db.query("UPDATE email_otps SET code_hash=$1 WHERE consumed_at IS NULL",['é'.repeat(64)]);
 assert.equal((await verify(code)).statusCode,400);assert.equal((await db.query('SELECT count(*)::int n FROM sessions')).rows[0].n,0);
});

test('request and verification throttles survive a disk database/app restart and resends',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'hostelmate-otp-restart-'));
 let db=await openDb({dataDir:dir}),app:Awaited<ReturnType<typeof buildApp>>|undefined;
 t.after(async()=>{await app?.close();await db.close();await fs.rm(dir,{recursive:true,force:true});});
 await migrate(db);await seedDemo(db,SECRET);app=await buildApp(cfg,db);
 const request=()=>app!.inject({method:'POST',url:'/api/auth/otp/request',payload:{email:EMAIL}});
 const verify=()=>app!.inject({method:'POST',url:'/api/auth/otp/verify',payload:{email:EMAIL,code:'invalid'}});
 await request();for(let i=0;i<30;i++)assert.equal((await verify()).statusCode,400);
 await app.close();app=undefined;await db.close();db=await openDb({dataDir:dir});app=await buildApp(cfg,db);
 for(let i=0;i<4;i++)assert.equal((await request()).statusCode,200);
 assert.equal((await request()).statusCode,429);assert.equal((await verify()).statusCode,429);
 const keys=(await db.query('SELECT key_hash FROM auth_rate_limits')).rows;assert.ok(keys.every(r=>/^[a-f0-9]{64}$/.test(r.key_hash)));
 // Expired windows reset; restarting alone never resets them.
 await db.query("UPDATE auth_rate_limits SET expires_at=clock_timestamp()-interval '1 second'");
 assert.equal((await request()).statusCode,200);assert.equal((await verify()).statusCode,400);
});

test('changing emails cannot bypass the persistent IP quota and forwarding headers are not trusted',async t=>{
 const {request,app}=await fixture(t);
 for(let i=0;i<60;i++)assert.equal((await request(`unknown${i}@example.com`)).statusCode,200);
 assert.equal((await request()).statusCode,429);
 assert.equal((await app.inject({method:'POST',url:'/api/auth/otp/request',headers:{'x-forwarded-for':'192.0.2.22'},payload:{email:EMAIL}})).statusCode,429);
 assert.equal((await request(EMAIL,'192.0.2.23')).statusCode,200);
});

test('retention removes expired plaintext codes and old quota/hash rows while preserving active limits',async t=>{
 const {db,request}=await fixture(t);await request();
 await db.query("UPDATE dev_outbox SET created_at=clock_timestamp()-interval '11 minutes'");
 await db.query("INSERT INTO auth_rate_limits VALUES($1,5,clock_timestamp()-interval '2 days',clock_timestamp()-interval '2 days')",['old-quota']);
 await db.query("INSERT INTO email_otps(email,code_hash,expires_at) VALUES($1,$2,clock_timestamp()-interval '2 days')",[EMAIL,'old-digest']);
 await cleanupOtpState(db,cfg.otpTtlMs);
 assert.equal((await db.query('SELECT count(*)::int n FROM dev_outbox')).rows[0].n,0);
 assert.equal((await db.query("SELECT count(*)::int n FROM auth_rate_limits WHERE key_hash='old-quota'")).rows[0].n,0);
 assert.equal((await db.query('SELECT count(*)::int n FROM auth_rate_limits')).rows[0].n,3);
 assert.equal((await db.query('SELECT count(*)::int n FROM email_otps')).rows[0].n,1);
});

test('a failed email write rolls back resend invalidation and quotas',async t=>{
 let fail=false;
 const provider:EmailProvider={async send(q,to,subject,body){if(fail)throw new Error('Test mail failure');await devOutbox.send(q,to,subject,body);}};
 const {db,request,verify}=await fixture(t,provider);await request();const old=await mailCode(db);fail=true;
 assert.equal((await request()).statusCode,500);
 assert.equal((await db.query('SELECT hits FROM auth_rate_limits WHERE key_hash=$1',[key('otp-request-email',EMAIL)])).rows[0].hits,1);
 assert.equal((await verify(old)).statusCode,200);
});

test('OTP consumption, account creation and session insertion roll back together on database failure',async t=>{
 const {db,request,verify}=await fixture(t);await request();const code=await mailCode(db);let fail=true;
 const hooked:Db={...db,tx:fn=>db.tx(q=>fn({...q,query:async(sql,params)=>{
  if(fail&&sql.includes('INSERT INTO sessions')){fail=false;throw new Error('Test session insert failure');}
  return q.query(sql,params);
 }} as Q))};
 const racing=await buildApp(cfg,hooked);t.after(()=>racing.close());
 const r=await racing.inject({method:'POST',url:'/api/auth/otp/verify',payload:{email:EMAIL,code}});assert.equal(r.statusCode,500);assert.equal(r.headers['set-cookie'],undefined);
 assert.equal((await db.query('SELECT count(*)::int n FROM accounts')).rows[0].n,0);
 assert.equal((await db.query('SELECT consumed_at FROM email_otps')).rows[0].consumed_at,null);
 assert.equal((await verify(code)).statusCode,200);
});

test('production rejects the development mailer; an explicit delivery adapter never writes the demo outbox',async t=>{
 const {db}=await fixture(t);const prod=await buildApp({...cfg,env:'production',publicOrigin:'https://localhost',trustedProxies:['127.0.0.1']},db);t.after(()=>prod.close());
 assert.equal((await prod.inject({url:'/api/dev/mailbox?email='+EMAIL})).statusCode,404);
 const denied=await prod.inject({method:'POST',url:'/api/auth/otp/request',payload:{email:EMAIL}});assert.equal(denied.statusCode,503);
 assert.equal((await prod.inject({method:'POST',url:'/api/auth/otp/verify',payload:{email:EMAIL,code:'123456'}})).statusCode,503);
 assert.equal((await db.query('SELECT count(*)::int n FROM email_otps')).rows[0].n,0);assert.equal((await db.query('SELECT count(*)::int n FROM dev_outbox')).rows[0].n,0);
 let message='';const delivery:EmailProvider={async send(_q,_to,_subject,body){message=body;}};
 const configured=await buildApp({...cfg,env:'production',publicOrigin:'https://localhost',trustedProxies:['127.0.0.1']},db,delivery);t.after(()=>configured.close());
 assert.equal((await configured.inject({method:'POST',url:'/api/auth/otp/request',payload:{email:EMAIL}})).statusCode,200);
 const code=message.match(/code is (\d{6})/)![1];const accepted=await configured.inject({method:'POST',url:'/api/auth/otp/verify',payload:{email:EMAIL,code}});
 assert.equal(accepted.statusCode,200);assert.match(String(accepted.headers['set-cookie']),/Secure/);assert.equal((await db.query('SELECT count(*)::int n FROM dev_outbox')).rows[0].n,0);
});

if(process.env.TEST_POSTGRES_URL)test('PostgreSQL lock waits cannot extend OTP expiry beyond wall-clock time',async t=>{
 const {db,request}=await fixture(t);await request();const code=await mailCode(db);
 let attempting!:()=>void;
 const attempted=new Promise<void>(r=>{attempting=r;});
 const hooked:Db={...db,tx:fn=>db.tx(q=>fn({...q,query:async(sql,params)=>{
  if(sql.includes('INSERT INTO otp_subjects'))attempting();
  return q.query(sql,params);
 }} as Q))};
 const verifier=await buildApp(cfg,hooked);t.after(()=>verifier.close());
 let release!:()=>void,locked!:()=>void;
 const ready=new Promise<void>(r=>{locked=r;}),hold=new Promise<void>(r=>{release=r;});
 const blocker=db.tx(async q=>{await lockOtpSubject(q,key('otp-subject',EMAIL));locked();await hold;});
 await ready;
 try{
  // Hold issuance/verification's subject lock while a second pooled connection begins verification.
  const waiting=verifier.inject({method:'POST',url:'/api/auth/otp/verify',payload:{email:EMAIL,code}});
  let timeout:ReturnType<typeof setTimeout>|undefined;
  try{await Promise.race([attempted,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(new Error('Verifier did not reach the subject lock')),5000);})]);}
  finally{clearTimeout(timeout);}
  await db.query("UPDATE email_otps SET expires_at=clock_timestamp()+interval '250 milliseconds'");
  // pg_sleep belongs to this targeted concurrency test, never a production request path.
  await db.query('SELECT pg_sleep(0.5)');release();await blocker;
  assert.equal((await waiting).statusCode,400);assert.equal((await db.query('SELECT count(*)::int n FROM sessions')).rows[0].n,0);
 }finally{release();await blocker;}
});
