import {test} from 'node:test';
import assert from 'node:assert/strict';
import {loadConfig} from '../src/config.ts';
import {openDb,migrate,poolOptions,checkProductionDb} from '../src/db.ts';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {buildApp} from '../src/app.ts';
import {buildApp as browserApp} from './helpers/browser.ts';
import {seedDemo} from '../src/seed.ts';
import {hashPassword,hmac,passwordWork,AuthBusyError} from '../src/crypto.ts';
import {queuedMail,deliverNext} from '../src/mailQueue.ts';
import {securitySummary} from '../src/monitoring.ts';
import http from 'node:http';

const MASTER='hardening-only-fictional-secret-32-bytes',PW='Fictional hardening password';
const cfg=loadConfig({env:'test',secret:MASTER,dataDir:'/tmp/hardening-unused',devMailboxEnabled:true});
async function fixture(t:any){const db=await openDb({memory:true,dataDir:cfg.dataDir});await migrate(db);const {kioskKeys}=await seedDemo(db,MASTER);t.after(()=>db.close());return {db,keys:kioskKeys};}
async function proof(app:any,sid=''){
 const r=await app.inject({url:'/api/auth/csrf',headers:{cookie:sid}});assert.equal(r.statusCode,200);
 return {cookie:[sid,String(r.headers['set-cookie']).split(';')[0]].filter(Boolean).join('; '),'x-csrf-token':r.json().token};
}
test('CSRF requires a signed, expiring session-bound cookie/header pair and exact Origin',async t=>{
 const {db}=await fixture(t),app=await buildApp(cfg,db);t.after(()=>app.close());
 const post=(headers:any={},payload:any={email:'alex@example.com',password:PW})=>app.inject({method:'POST',url:'/api/auth/login',headers,payload});
 await db.query('INSERT INTO accounts(email,role,student_id,hostel_id,email_verified_at,password_hash) SELECT email,role,student_id,hostel_id,now(),$1 FROM approved_accounts WHERE email=$2',[await hashPassword(PW),'alex@example.com']);
 assert.equal((await post()).json().error,'csrf_invalid');
 const headers=await proof(app);
 assert.equal((await post({...headers,origin:'https://localhost:80'})).json().error,'bad_origin');
 assert.equal((await post({...headers,'sec-fetch-site':'cross-site'})).statusCode,403);
 assert.equal((await post({...headers,'x-csrf-token':'forged'})).statusCode,403);
 assert.equal((await post({...headers,cookie:headers.cookie+'x'})).statusCode,403);
 const login=await post(headers);assert.equal(login.statusCode,200);const sid=String(login.headers['set-cookie']).split(';')[0];
 const stale=await app.inject({method:'POST',url:'/api/auth/logout',headers:{...headers,cookie:sid+'; '+headers.cookie}});assert.equal(stale.json().error,'csrf_invalid');
 assert.equal((await app.inject({method:'POST',url:'/api/auth/logout',headers:await proof(app,sid)})).statusCode,200);
 const shell=await app.inject('/api/health');assert.deepEqual(shell.json(),{ok:true});assert.match(String(shell.headers['content-security-policy']),/script-src 'self'/);assert.equal(shell.headers['cache-control'],'no-store');
});
test('unset APP_ENV is production-safe; the development mailbox needs explicit dev mode, flag and direct loopback',async t=>{
 const appEnv=process.env.APP_ENV,nodeEnv=process.env.NODE_ENV,secret=process.env.APP_SECRET;delete process.env.APP_ENV;delete process.env.NODE_ENV;delete process.env.APP_SECRET;
 try{assert.throws(()=>loadConfig(),/APP_SECRET is required in production/);process.env.APP_ENV='test';assert.throws(()=>loadConfig(),/APP_SECRET is required in production/);}finally{if(appEnv!==undefined)process.env.APP_ENV=appEnv;else delete process.env.APP_ENV;if(nodeEnv!==undefined)process.env.NODE_ENV=nodeEnv;else delete process.env.NODE_ENV;if(secret!==undefined)process.env.APP_SECRET=secret;else delete process.env.APP_SECRET;}
 const {db}=await fixture(t),base={...cfg,devMailboxEnabled:true};
 const prod=await buildApp({...base,env:'production',publicOrigin:'https://localhost',trustedProxies:['127.0.0.1']},db);t.after(()=>prod.close());
 assert.equal((await prod.inject({url:'/api/dev/mailbox?email=alex%40example.com',remoteAddress:'127.0.0.1',headers:{host:'localhost','x-forwarded-proto':'https'}})).statusCode,404);
 const disabled=await buildApp({...base,env:'development',devMailboxEnabled:false},db);t.after(()=>disabled.close());
 assert.equal((await disabled.inject({url:'/api/dev/mailbox?email=alex%40example.com'})).statusCode,404);
 const enabled=await buildApp({...base,env:'development'},db);t.after(()=>enabled.close());
 await db.query("INSERT INTO dev_outbox(to_email,subject,body) VALUES('alex@example.com','fixture','local only')");
 assert.equal((await enabled.inject({url:'/api/dev/mailbox?email=alex%40example.com',remoteAddress:'192.0.2.4'})).statusCode,404);
 assert.equal((await enabled.inject({url:'/api/dev/mailbox?email=alex%40example.com',remoteAddress:'127.0.0.1',headers:{'x-forwarded-for':'198.51.100.1'}})).statusCode,404);
 assert.equal((await enabled.inject({url:'/api/dev/mailbox?email=alex%40example.com',remoteAddress:'127.0.0.1'})).json().length,1);
 const csrf=await enabled.inject({url:'/api/auth/csrf',remoteAddress:'192.0.2.4'});assert.equal(csrf.json().developmentMailbox,false);
 assert.equal((await enabled.inject({url:'/api/auth/csrf',remoteAddress:'127.0.0.1'})).json().developmentMailbox,true);
 assert.equal((await enabled.inject({url:'/api/auth/csrf',remoteAddress:'127.0.0.1',headers:{'x-forwarded-for':'198.51.100.1'}})).json().developmentMailbox,false);
});
test('production rejects HTTP, unexpected Host and untrusted forwarded HTTPS; trusted proxy preserves secure cookies',async t=>{
 const {db}=await fixture(t),prod={...cfg,env:'production' as const,publicOrigin:'https://hostel.example.com',trustedProxies:['10.10.0.0/24']};
 const app=await buildApp(prod,db);t.after(()=>app.close());
 const get=(remoteAddress:string,host='hostel.example.com')=>app.inject({url:'/api/auth/csrf',remoteAddress,headers:{host,'x-forwarded-proto':'https'}});
 assert.equal((await get('192.0.2.1')).statusCode,426);assert.equal((await get('10.10.0.2','evil.example.com')).statusCode,403);
 const r=await get('10.10.0.2');assert.equal(r.statusCode,200);assert.match(String(r.headers['set-cookie']),/__Host-csrf=.*; Path=\/;.*HttpOnly; Secure; SameSite=Strict/);assert.equal(r.headers['strict-transport-security'],'max-age=31536000');
 const logout=await app.inject({method:'POST',url:'/api/auth/logout',remoteAddress:'10.10.0.2',headers:{host:'hostel.example.com','x-forwarded-proto':'https',cookie:String(r.headers['set-cookie']).split(';')[0],'x-csrf-token':r.json().token},payload:{}});assert.equal(logout.statusCode,200);assert.match(String(logout.headers['set-cookie']),/__Host-sid=.*; Path=\/;.*HttpOnly; Secure; SameSite=Lax/);
 assert.equal((await app.inject('/api/health')).statusCode,200);
 for(const over of [{secret:'short'},{publicOrigin:'http://example.com'},{publicOrigin:'https://example.com/path'},{databaseUrl:undefined},{trustedProxies:['0.0.0.0/0']}])assert.throws(()=>loadConfig({...prod,databaseUrl:'postgres://example.com/test',...over}));
 assert.throws(()=>loadConfig({...prod,databaseUrl:'postgres://example.com/test',trustedProxies:[]}));
 const options=poolOptions({env:'production',databaseUrl:'postgres://example.com/test'});assert.equal((options.ssl as any).rejectUnauthorized,true);
 for(const query of ['sslmode=disable','sslmode=no-verify','sslrootcert=x','options=-csearch_path=evil'])assert.throws(()=>poolOptions({env:'production',databaseUrl:'postgres://example.com/test?'+query}));
  assert.throws(()=>poolOptions({env:'production',databaseUrl:'postgres://[invalid'}),(e:unknown)=>e instanceof Error&&!('input' in e));
});
test('production proxy-hop smoke honors forwarded HTTPS and client IP only from a configured proxy',async t=>{
 const {db}=await fixture(t),prod={...cfg,env:'production' as const,publicOrigin:'https://hostel.example.com',trustedProxies:['127.0.0.1']};
 const app=await buildApp(prod,db);app.get('/fixture-proxy-ip',async req=>({ip:req.ip,protocol:req.protocol}));t.after(()=>app.close());
 await app.listen({port:0,host:'127.0.0.1'});const address=app.server.address();assert.ok(address&&typeof address!=='string');
 const headers={host:'hostel.example.com','x-forwarded-for':'198.51.100.44','x-forwarded-proto':'https'},get=(path:string)=>new Promise<{status:number;headers:http.IncomingHttpHeaders;body:string}>((resolve,reject)=>{
  const request=http.get({host:'127.0.0.1',port:address.port,path,headers},response=>{let body='';response.setEncoding('utf8');response.on('data',chunk=>body+=chunk);response.on('end',()=>resolve({status:response.statusCode??0,headers:response.headers,body}));});request.on('error',reject);
 });
 const observed=await get('/fixture-proxy-ip');assert.deepEqual(JSON.parse(observed.body),{ip:'198.51.100.44',protocol:'https'});
 const csrf=await get('/api/auth/csrf');assert.equal(csrf.status,200);assert.match(String(csrf.headers['set-cookie']),/__Host-csrf=.*Secure/);assert.equal(csrf.headers['strict-transport-security'],'max-age=31536000');
});
test('oversized/malformed bodies and unexpected SQL failures expose no internals',async t=>{
 const {db}=await fixture(t),app=await buildApp(cfg,db);t.after(()=>app.close());app.get('/fixture-failure',async()=>{throw new Error('SELECT private_password FROM accounts; secret-123');});const headers=await proof(app);
 const huge=await app.inject({method:'POST',url:'/api/auth/login',headers,payload:{email:'alex@example.com',password:'x'.repeat(20000)}});assert.equal(huge.statusCode,413);
 const malformed=await app.inject({method:'POST',url:'/api/auth/login',headers:{...headers,'content-type':'application/json'},payload:'{'});assert.equal(malformed.statusCode,400);assert.doesNotMatch(malformed.body,/stack|SyntaxError/);
 const failure=await app.inject('/fixture-failure');assert.equal(failure.statusCode,500);assert.doesNotMatch(failure.body,/SELECT|accounts|secret-123|stack/);
});
test('login budgets survive another app instance and PIN success cannot erase failures',async t=>{
 const {db,keys}=await fixture(t),a=await browserApp(cfg,db),b=await browserApp(cfg,db);t.after(()=>a.close());t.after(()=>b.close());
 for(let i=0;i<10;i++)assert.equal((await (i%2?a:b).inject({method:'POST',url:'/api/auth/login',payload:{email:'unknown@example.com',password:PW}})).statusCode,401);
 assert.equal((await b.inject({method:'POST',url:'/api/auth/login',payload:{email:'unknown@example.com',password:PW}})).statusCode,429);
 assert.equal((await b.inject({method:'POST',url:'/api/auth/login',payload:{email:'unknown@example.com',password:PW},remoteAddress:'192.0.2.4'})).statusCode,401);
 const st=(await db.query("SELECT id FROM students WHERE email='alex@example.com'")).rows[0];
 await db.query('INSERT INTO accounts(email,role,student_id,hostel_id,email_verified_at,password_hash) SELECT email,role,student_id,hostel_id,now(),$1 FROM approved_accounts WHERE email=$2',[await hashPassword(PW),'alex@example.com']);
 for(let i=0;i<10;i++)assert.equal((await b.inject({method:'POST',url:'/api/auth/login',payload:{email:'alex@example.com',password:'wrong fictional password'}})).statusCode,401);
 assert.equal((await b.inject({method:'POST',url:'/api/auth/login',payload:{email:'alex@example.com',password:'wrong fictional password'}})).statusCode,429);
 assert.equal((await b.inject({method:'POST',url:'/api/auth/login',payload:{email:'alex@example.com',password:PW}})).statusCode,200,'valid credentials must remain usable while the pair is locked');
 await db.query("INSERT INTO gate_pins(student_id,pin_hmac,status) VALUES($1,$2,'active')",[st.id,hmac(MASTER,'pin','482901')]);
 const identify=(pin:string,app=a)=>app.inject({method:'POST',url:'/api/gate/identify',headers:{'x-kiosk-key':keys['anna-gate-1']},payload:{pin,identifier:'102'}});
 for(let i=0;i<5;i++){assert.equal((await identify('999999')).statusCode,401);assert.equal((await identify('482901',b)).statusCode,200);}
 assert.equal((await identify('bad',b)).statusCode,401);assert.equal((await identify('482901')).statusCode,429);
 await db.query("UPDATE auth_failure_limits SET expires_at=clock_timestamp()-interval '1 second'");assert.equal((await identify('482901',b)).statusCode,200);
});
test('gate PIN guessing escalates and caps daily failures without blocking a correct PIN',async t=>{
 const {db,keys}=await fixture(t),app=await browserApp(cfg,db);t.after(()=>app.close());const st=(await db.query("SELECT id FROM students WHERE email='alex@example.com'")).rows[0];
 await db.query('INSERT INTO accounts(email,role,student_id,hostel_id,email_verified_at,password_hash) SELECT email,role,student_id,hostel_id,now(),$1 FROM approved_accounts WHERE email=$2',[await hashPassword(PW),'alex@example.com']);
 await db.query("INSERT INTO gate_pins(student_id,pin_hmac,status) VALUES($1,$2,'active')",[st.id,hmac(MASTER,'pin','482901')]);
 const identify=(pin:string)=>app.inject({method:'POST',url:'/api/gate/identify',headers:{'x-kiosk-key':keys['anna-gate-1']},payload:{pin,identifier:'102'}}),lockKey=hmac(MASTER,'pin-lock','anna-gate-1');
 for(let i=0;i<60;i++){assert.equal((await identify('999999')).statusCode,401);await db.query('UPDATE auth_failure_limits SET locked_until=NULL WHERE key_hash=$1',[lockKey]);}
 assert.equal((await db.query('SELECT hits FROM auth_rate_limits WHERE key_hash=$1',[hmac(MASTER,'pin-daily-failures','anna-gate-1')])).rows[0].hits,60);
 assert.equal((await identify('999999')).statusCode,429);
 assert.ok((await securitySummary(db)).alerts.some(alert=>alert.code==='gate_throttled'),'gate throttling must raise an administrator alert');
 await db.query('UPDATE auth_failure_limits SET locked_until=NULL WHERE key_hash=$1',[lockKey]);
 const valid=await identify('482901');assert.equal(valid.statusCode,200,JSON.stringify(valid.json()));
});
test('password work has a bounded queue and recovers capacity after failure',async()=>{
 let release!:()=>void;const hold=new Promise<void>(r=>release=r);
 const work=Array.from({length:25},()=>passwordWork(async()=>{await hold;return true;}));
 const settled=Promise.allSettled(work);release();const results=await settled;
 assert.equal(results.filter(r=>r.status==='rejected'&&r.reason instanceof AuthBusyError).length,5);
 await assert.rejects(passwordWork(async()=>{throw new Error('fixture');}));assert.equal(await passwordWork(async()=>true),true);
});
test('encrypted queue commits with OTP, retries safely, clears sent/stale secrets and recovers leases',async t=>{
 const {db}=await fixture(t),app=await browserApp(cfg,db,queuedMail(cfg));t.after(()=>app.close());
 const request=()=>app.inject({method:'POST',url:'/api/auth/otp/request',payload:{email:'alex@example.com'}});
 assert.equal((await request()).statusCode,200);let row=(await db.query('SELECT * FROM email_outbox')).rows[0];assert.doesNotMatch(row.payload,/alex@example|verification|code is/);assert.equal((await db.query('SELECT * FROM dev_outbox')).rows.length,0);
 let sends=0;await deliverNext(db,MASTER,async()=>{sends++;throw new Error('provider payload must not persist');});
 row=(await db.query('SELECT * FROM email_outbox')).rows[0];assert.equal(row.status,'pending');assert.equal(row.attempts,1);assert.doesNotMatch(JSON.stringify(row),/provider payload/);
 await db.query("UPDATE email_outbox SET available_at=clock_timestamp()-interval '1 second',status='sending',lease_until=clock_timestamp()-interval '1 second'");
 await Promise.all([deliverNext(db,MASTER,async m=>{sends++;assert.match(m.body,/code is \d{6}/);}),deliverNext(db,MASTER,async()=>{sends++;})]);
 assert.equal(sends,2);row=(await db.query('SELECT * FROM email_outbox')).rows[0];assert.equal(row.status,'sent');assert.equal(row.payload,null);
 await request();await request();let delivered=0;await deliverNext(db,MASTER,async()=>{delivered++;});await deliverNext(db,MASTER,async()=>{delivered++;});assert.equal(delivered,1);
 const old=(await db.query("SELECT count(*)::int n FROM email_outbox WHERE status='expired' AND payload IS NULL")).rows[0];assert.equal(old.n,1);
 await db.query("INSERT INTO audit_log(action) VALUES('fixture')");await assert.rejects(db.query('DELETE FROM audit_log'));
});
if(process.env.TEST_POSTGRES_URL)test('PostgreSQL runtime role passes startup checks while DDL, dev mail insertion and history rewrites fail',async t=>{
 const suffix=crypto.randomBytes(8).toString('hex'),name='hardening_'+suffix,role='runtime_'+suffix;
 const admin=await openDb({databaseUrl:process.env.TEST_POSTGRES_URL,dataDir:cfg.dataDir});
 let owner:Awaited<ReturnType<typeof openDb>>|undefined,runtime:typeof owner;
 t.after(async()=>{await runtime?.close();await owner?.close();try{await admin.exec(`DROP DATABASE IF EXISTS ${name}`);await admin.exec(`DROP ROLE IF EXISTS ${role}`);}finally{await admin.close();}});
 await admin.exec(`CREATE DATABASE ${name}`);await admin.exec(`CREATE ROLE ${role} LOGIN PASSWORD 'fictional-ci-runtime-password'`);
 const url=new URL(process.env.TEST_POSTGRES_URL!);url.pathname='/'+name;owner=await openDb({databaseUrl:url.href,dataDir:cfg.dataDir});await migrate(owner);await seedDemo(owner,MASTER);
 const lines=fs.readFileSync(new URL('../../../database/runtime-grants.sql',import.meta.url),'utf8').split('\n').filter(s=>s&&!s.startsWith('--')&&!s.startsWith('\\'));
 for(const line of lines){const statement=line.replaceAll(":'runtime_role'",`'${role}'`);if(statement.endsWith(' \\gexec')){const result=await owner.query(statement.slice(0,-7));await owner.exec(result.rows[0].format);}else await owner.exec(statement);}
 url.username=role;url.password='fictional-ci-runtime-password';runtime=await openDb({databaseUrl:url.href,dataDir:cfg.dataDir});
 await checkProductionDb(runtime);await assert.rejects(checkProductionDb(owner));
 for(const sql of ['CREATE TABLE malicious(id int)','DELETE FROM gate_events','UPDATE audit_log SET action=\'forged\'','TRUNCATE audit_log',"INSERT INTO dev_outbox(to_email,subject,body) VALUES('x@example.com','x','x')"]){await assert.rejects(runtime.exec(sql));}
 const app=await browserApp(cfg,runtime,queuedMail(cfg));t.after(()=>app.close());
 assert.equal((await app.inject({method:'POST',url:'/api/auth/otp/request',payload:{email:'alex@example.com'}})).statusCode,200);
 assert.equal((await runtime.query('SELECT count(*)::int n FROM email_outbox')).rows[0].n,1);
});

if(process.env.TEST_POSTGRES_URL&&process.env.TEST_PG_CA)test('PostgreSQL TLS verifies the configured CA and rejects an untrusted certificate',async()=>{
 const valid=await openDb({databaseUrl:process.env.TEST_POSTGRES_URL,env:'production',databaseCaFile:process.env.TEST_PG_CA,dataDir:cfg.dataDir});
 try{assert.equal((await valid.query('SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()')).rows[0].ssl,true);}finally{await valid.close();}
 const untrusted=await openDb({databaseUrl:process.env.TEST_POSTGRES_URL,env:'production',dataDir:cfg.dataDir});
 try{await assert.rejects(untrusted.query('SELECT 1'));}finally{await untrusted.close();}
});
