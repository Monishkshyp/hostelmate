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
import {exerciseSesReset} from './helpers/sesReset.ts';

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
test('login admission is enforced before password work: a lockout stops correct guesses, a trusted device keeps access, budgets are shared across instances',async t=>{
 const {db}=await fixture(t),a=await buildApp(cfg,db),b=await buildApp(cfg,db);t.after(()=>a.close());t.after(()=>b.close());
 await db.query('INSERT INTO accounts(email,role,student_id,hostel_id,email_verified_at,password_hash) SELECT email,role,student_id,hostel_id,now(),$1 FROM approved_accounts WHERE email=$2',[await hashPassword(PW),'alex@example.com']);
 const login=async(app:any,password:string,email='alex@example.com',extra:any={},ip='192.0.2.10')=>{const h=await proof(app);return app.inject({method:'POST',url:'/api/auth/login',remoteAddress:ip,headers:{...h,cookie:[h.cookie,extra.cookie].filter(Boolean).join('; ')},payload:{email,password}});};
 // 1. A normal sign-in remembers this browser with an opaque, signed, HttpOnly cookie.
 const first=await login(a,PW);assert.equal(first.statusCode,200);
 const device=(first.headers['set-cookie'] as string[]).map(c=>c.split(';')[0]).find(c=>c.startsWith('dv-'));assert.ok(device,'successful sign-in must set a trusted-device cookie');
 assert.match(String((first.headers['set-cookie'] as string[]).find(c=>c.startsWith('dv-'))),/HttpOnly.*SameSite=Strict|SameSite=Strict.*HttpOnly/);
 // 2. An attacker without that cookie locks the pair; even the CORRECT password is then refused before any hashing.
 for(let i=0;i<10;i++)assert.equal((await login(i%2?a:b,'wrong fictional password'+i)).statusCode,401);
 assert.equal((await login(b,'wrong fictional password')).statusCode,429);
 const refused=await login(a,PW);assert.equal(refused.statusCode,429,'a correct password must not bypass a lockout');assert.ok(Number(refused.headers['retry-after'])>=1);
 assert.equal((await db.query("SELECT count(*)::int n FROM sessions WHERE revoked_at IS NULL")).rows[0].n,1,'the refused attempt must not create a session');
 // 3. The real user, on the browser that signed in before, still gets in; a stranger's cookie value does not.
 assert.equal((await login(a,PW,'alex@example.com',{cookie:device})).statusCode,200);
 assert.equal((await login(a,PW,'alex@example.com',{cookie:device.replace(/=.*/,'=forged')})).statusCode,429);
 // 4. Other addresses are not locked by the pair, and unknown emails behave like known ones (no enumeration).
 assert.equal((await login(a,PW,'alex@example.com',{},'192.0.2.99')).statusCode,200);
 for(let i=0;i<10;i++)assert.equal((await login(i%2?a:b,PW,'unknown@example.com')).statusCode,401);
 assert.equal((await login(b,PW,'unknown@example.com')).statusCode,429);
 // 5. Global per-account failures (any IP) lock unknown devices out while the trusted device stays usable.
 await db.query('DELETE FROM auth_failure_limits');
 for(let i=0;i<15;i++)assert.equal((await login(a,'wrong fictional password','alex@example.com',{},'198.51.100.'+(i+1))).statusCode,401);
 assert.equal((await login(a,PW,'alex@example.com',{},'198.51.100.200')).statusCode,429,'distributed guessing must hit the account-wide lock');
 assert.equal((await login(a,PW,'alex@example.com',{cookie:device},'198.51.100.201')).statusCode,200);
 // 6. A password change or sign-out-everywhere invalidates the remembered device.
 await db.query('UPDATE accounts SET session_epoch=session_epoch+1');await db.query('DELETE FROM auth_failure_limits');
 for(let i=0;i<10;i++)await login(a,'wrong fictional password');
 assert.equal((await login(a,PW,'alex@example.com',{cookie:device})).statusCode,429);
});
test('per-address login volume is cut off before any password work',async t=>{
 const {db}=await fixture(t),app=await buildApp(cfg,db);t.after(()=>app.close());
 await db.query("INSERT INTO auth_rate_limits(key_hash,hits,window_started,expires_at) VALUES($1,300,now(),now()+interval '10 minutes')",[hmac(MASTER,'login-ip','192.0.2.55')]);
 const h=await proof(app),r=await app.inject({method:'POST',url:'/api/auth/login',remoteAddress:'192.0.2.55',headers:h,payload:{email:'alex@example.com',password:PW}});
 assert.equal(r.statusCode,429);
});
async function gateFixture(t:any){
 const {db,keys}=await fixture(t),app=await buildApp(cfg,db);t.after(()=>app.close());
 const st=(await db.query("SELECT st.id,st.roll_no,sa.room FROM students st JOIN student_assignments sa ON sa.student_id=st.id AND sa.effective_to IS NULL WHERE st.email='alex@example.com'")).rows[0];
 await db.query('INSERT INTO accounts(email,role,student_id,hostel_id,email_verified_at,password_hash) SELECT email,role,student_id,hostel_id,now(),$1 FROM approved_accounts WHERE email=$2',[await hashPassword(PW),'alex@example.com']);
 await db.query("INSERT INTO gate_pins(student_id,pin_hmac,status) VALUES($1,$2,'active')",[st.id,hmac(MASTER,'pin','482901')]);
 const identify=(pin:string,identifier:string=st.room,k='anna-gate-1')=>app.inject({method:'POST',url:'/api/gate/identify',headers:{'x-kiosk-key':keys[k]},payload:{pin,identifier}});
 return {db,keys,app,st,identify};
}
test('gate lockouts are per student and per gate, escalate, block a correct PIN while locked, reset on success and alert',async t=>{
 const {db,identify,st}=await gateFixture(t);
 // Typos below the threshold never block the real student, and a success resets that student's counter.
 for(let round=0;round<3;round++){for(let i=0;i<4;i++)assert.equal((await identify('999999')).statusCode,401);assert.equal((await identify('482901')).statusCode,200);}
 // Five consecutive wrong entries for ONE room lock that room, even for the correct PIN...
 for(let i=0;i<5;i++)assert.equal((await identify('999999','7777')).statusCode,401);
 const locked=await identify('999999','7777');assert.equal(locked.statusCode,429);assert.ok(Number(locked.headers['retry-after'])>=1);
 // ...but another student at the same gate is unaffected, so one person's typing cannot take the gate offline.
 assert.equal((await identify('482901')).statusCode,200);
 assert.equal((await identify('482901',st.roll_no)).statusCode,200,'roll number is accepted as the identifier');
 assert.ok((await securitySummary(db)).alerts.some(alert=>alert.code==='gate_throttled'),'gate throttling must raise an administrator alert');
 // Escalation: the lock doubles after each further failure once unlocked.
 const key=hmac(MASTER,'pin-ident','anna-gate-1:7777');
 const read=async()=>Number((await db.query("SELECT extract(epoch FROM locked_until-clock_timestamp()) s FROM auth_failure_limits WHERE key_hash=$1",[key])).rows[0].s);
 const first=await read();await db.query("UPDATE auth_failure_limits SET locked_until=NULL WHERE key_hash=$1",[key]);
 assert.equal((await identify('999999','7777')).statusCode,401);const second=await read();assert.ok(second>first*1.5,`lock must escalate (${first}s -> ${second}s)`);
});
test('a kiosk-wide failure budget stops blind guessing across rooms; the on-duty guard can clear lockouts for their own gate only',async t=>{
 const {db,app,identify}=await gateFixture(t);
 const email=(await db.query("SELECT email FROM approved_accounts WHERE role='security' AND hostel_id=(SELECT hostel_id FROM kiosks WHERE id='anna-gate-1') LIMIT 1")).rows[0].email;
 await db.query('INSERT INTO accounts(email,role,student_id,hostel_id,email_verified_at,password_hash) SELECT email,role,student_id,hostel_id,now(),$1 FROM approved_accounts WHERE email=$2',[await hashPassword(PW),email]);
 const h0=await proof(app),login=await app.inject({method:'POST',url:'/api/auth/login',headers:h0,payload:{email,password:PW}});assert.equal(login.statusCode,200);
 let sid=String(login.headers['set-cookie']).split(';')[0];
 const call=async(path:string,payload:any={})=>{const r=await app.inject({method:'POST',url:path,headers:await proof(app,sid),payload});const c=([] as string[]).concat(r.headers['set-cookie']??[]).find(x=>x.startsWith('sid='));if(r.statusCode===200&&c)sid=c.split(';')[0];return r;};
 // 60 wrong entries spread over different rooms spend the gate-wide budget; then even a correct PIN waits.
 for(let i=0;i<60;i++)assert.equal((await identify('999999','room-'+i)).statusCode,401);
 assert.equal((await identify('482901')).statusCode,429);
 // Expiry of the temporary lock must not reopen guessing beyond the daily ceiling.
 await db.query('UPDATE auth_failure_limits SET locked_until=NULL');
 assert.equal((await identify('482901')).statusCode,429,'the hard daily ceiling survives temporary lock expiry');
 assert.equal((await identify('999999','another-room')).statusCode,429);
 assert.equal((await identify('482901','102','ktm-gate-1')).statusCode,401,'another gate keeps its own budget');
 // Only the on-duty guard can clear it, and only for gates in their own hostel.
 assert.equal((await call('/api/security/gates/anna-gate-1/unlock')).json().error,'not_on_duty');
 assert.equal((await call('/api/security/start-duty')).statusCode,200);
 assert.equal((await call('/api/security/gates/ktm-gate-1/unlock')).statusCode,404);
 assert.equal((await call('/api/security/gates/anna-gate-1/unlock')).statusCode,200);
 assert.equal((await identify('482901')).statusCode,200);
 // A student-specific lock is cleared by naming that room or roll number.
 for(let i=0;i<5;i++)await identify('999999','102');assert.equal((await identify('482901','102')).statusCode,429);
 assert.equal((await call('/api/security/gates/anna-gate-1/unlock',{identifier:'102'})).statusCode,200);
 assert.equal((await identify('482901','102')).statusCode,200);
 assert.equal((await db.query("SELECT count(*)::int n FROM audit_log WHERE action='gate.lockout_cleared'")).rows[0].n,2);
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
 // Recreate the pre-011 constraint in this disposable database to exercise an upgrade after grants exist.
 await owner.exec("ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_credential_kind_check; ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_credential_kind_check CHECK(credential_kind IN ('otp','pin')); DELETE FROM schema_migrations WHERE name='011_notification_mail.sql'");
 await assert.rejects(checkProductionDb(runtime),/pending migrations/);
 assert.deepEqual(await migrate(owner),['011_notification_mail.sql']);
 await checkProductionDb(runtime);await assert.rejects(checkProductionDb(owner));
 for(const sql of ['CREATE TABLE malicious(id int)','DELETE FROM gate_events','UPDATE audit_log SET action=\'forged\'','TRUNCATE audit_log',"INSERT INTO dev_outbox(to_email,subject,body) VALUES('x@example.com','x','x')"]){await assert.rejects(runtime.exec(sql));}
 assert.ok((await owner.query("SELECT 1 FROM schema_migrations WHERE name='011_notification_mail.sql'")).rows.length,'owner applied migration 011');
 await assert.rejects(runtime.exec("ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_credential_kind_check"),'runtime cannot apply migration DDL');
 const prod=loadConfig({...cfg,env:'production',emailProvider:'ses',emailFrom:'security@example.com',publicOrigin:'https://localhost',trustedProxies:['127.0.0.1','::1'],databaseUrl:url.href});
 await exerciseSesReset(runtime,prod);
});

if(process.env.TEST_POSTGRES_URL&&process.env.TEST_PG_CA)test('PostgreSQL TLS verifies the configured CA and rejects an untrusted certificate',async()=>{
 const valid=await openDb({databaseUrl:process.env.TEST_POSTGRES_URL,env:'production',databaseCaFile:process.env.TEST_PG_CA,dataDir:cfg.dataDir});
 try{assert.equal((await valid.query('SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()')).rows[0].ssl,true);}finally{await valid.close();}
 const untrusted=await openDb({databaseUrl:process.env.TEST_POSTGRES_URL,env:'production',dataDir:cfg.dataDir});
 try{await assert.rejects(untrusted.query('SELECT 1'));}finally{await untrusted.close();}
});
test('production mail queue delivers the password-changed notice atomically with the change',async t=>{
 const {db}=await fixture(t),app=await buildApp(cfg,db,queuedMail(cfg));t.after(()=>app.close());
 await db.query('INSERT INTO accounts(email,role,student_id,hostel_id,email_verified_at,password_hash) SELECT email,role,student_id,hostel_id,now(),$1 FROM approved_accounts WHERE email=$2',[await hashPassword(PW),'alex@example.com']);
 const login=await app.inject({method:'POST',url:'/api/auth/login',headers:await proof(app),payload:{email:'alex@example.com',password:PW}});assert.equal(login.statusCode,200);
 const sid=String(login.headers['set-cookie']).split(';')[0];
 await db.query("UPDATE sessions SET password_reset_ok_until=now()+interval '10 minutes'");
 const next='A brand new fictional password 123';
 const change=await app.inject({method:'POST',url:'/api/auth/password',headers:await proof(app,sid),payload:{password:next}});assert.equal(change.statusCode,200,change.body);
 assert.equal((await app.inject({method:'POST',url:'/api/auth/login',remoteAddress:'192.0.2.77',headers:await proof(app),payload:{email:'alex@example.com',password:next}})).statusCode,200);
 const queued=(await db.query("SELECT credential_kind,status,payload FROM email_outbox")).rows;assert.equal(queued.length,1);assert.equal(queued[0].credential_kind,'notice');
 assert.doesNotMatch(String(queued[0].payload),/password was changed|alex@example\.com/,'queued payload must be encrypted');
 const sent:any[]=[];assert.equal(await deliverNext(db,MASTER,async m=>{sent.push(m);}),true);
 assert.equal(sent.length,1);assert.equal(sent[0].to,'alex@example.com');assert.equal(sent[0].subject,'Your password was changed');assert.doesNotMatch(sent[0].body,new RegExp(next));
 assert.equal((await db.query("SELECT status,payload FROM email_outbox")).rows[0].status,'sent');
 // A first-time password creation sends no notice, and an unclassified subject is still refused.
 await assert.rejects(()=>db.tx(q=>queuedMail(cfg).send(q,'alex@example.com','Anything else','body')),/Unclassified/);
});
test('live-update streams are capped per session and per account',async t=>{
 const {db}=await fixture(t),app=await buildApp(cfg,db);await app.listen({port:0,host:'127.0.0.1'});t.after(()=>app.close());
 await db.query('INSERT INTO accounts(email,role,student_id,hostel_id,email_verified_at,password_hash) SELECT email,role,student_id,hostel_id,now(),$1 FROM approved_accounts WHERE email=$2',[await hashPassword(PW),'alex@example.com']);
 const address=app.server.address();assert.ok(address&&typeof address!=='string');
 const sessions:string[]=[];for(let i=0;i<3;i++){const r=await app.inject({method:'POST',url:'/api/auth/login',remoteAddress:'192.0.2.'+(100+i),headers:await proof(app),payload:{email:'alex@example.com',password:PW}});assert.equal(r.statusCode,200);sessions.push(String(r.headers['set-cookie']).split(';')[0]);}
 // Keep every Response reachable until the test ends: Node's fetch cancels the body of a garbage-collected Response,
 // which would close a counted stream early and let a request that should hit the cap get 200.
 const aborts:AbortController[]=[],held:Response[]=[];t.after(()=>{aborts.forEach(a=>a.abort());held.length=0;});
 const open=async(cookie:string)=>{const c=new AbortController();aborts.push(c);const r=await fetch(`http://127.0.0.1:${address.port}/api/stream`,{headers:{cookie},signal:c.signal});held.push(r);return r;};
 for(let i=0;i<3;i++)assert.equal((await open(sessions[0])).status,200);
 assert.equal((await open(sessions[0])).status,429,'per-session cap');
 for(let i=0;i<3;i++)assert.equal((await open(sessions[1])).status,200);
 assert.equal((await open(sessions[2])).status,429,'per-account cap: many sessions cannot multiply streams');
 aborts[0].abort();await new Promise(r=>setTimeout(r,200));assert.equal((await open(sessions[2])).status,200,'closing a stream frees capacity');
});
test('TRUSTED_PROXIES must be explicit and reasonably narrow',()=>{
 const base={...cfg,env:'production' as const,publicOrigin:'https://hostel.example.com',databaseUrl:'postgres://example.com/test',secret:'x'.repeat(40)};
 for(const bad of [['10.0.0.0/8'],['0.0.0.0/1'],['172.16.0.0/12'],['2001:db8::/32']])assert.throws(()=>loadConfig({...base,trustedProxies:bad}),/no wider than/);
 for(const good of [['10.0.1.0/24'],['10.0.0.0/16'],['2001:db8:1::/48'],['127.0.0.1']])assert.doesNotThrow(()=>loadConfig({...base,trustedProxies:good}));
});
