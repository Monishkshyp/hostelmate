import {authorizeFixtureAdmin} from './helpers/admin.ts';
import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {openDb,migrate,type Db} from '../src/db.ts';
import {loadConfig} from '../src/config.ts';
import {seedDemo} from '../src/seed.ts';
import {hashPassword,hmac,verifyPassword} from '../src/crypto.ts';
import {buildApp} from './helpers/browser.ts';
import {SESSION_POLICY,type Role} from '../src/sessionSecurity.ts';
import {publish} from '../src/bus.ts';

const SECRET='sessions-test-only-secret',PW='Fictional session password 2026';
const STUDENT='alex@example.com',GUARD='anna.security@example.com',ADMIN='admin@example.com';
const cfg=loadConfig({env:'test',secret:SECRET,dataDir:'/tmp/hostelmate-sessions-unused'});
type App=Awaited<ReturnType<typeof buildApp>>;
class Client{
 cookie='';constructor(public app:App){}
 async call(method:string,url:string,payload?:unknown){
  const r=await this.app.inject({method:method as any,url,payload:payload as any,headers:{cookie:this.cookie}});
  if(r.headers['set-cookie'])this.cookie=String(r.headers['set-cookie']).split(';')[0];return r;
 }
 get=(url:string)=>this.call('GET',url);
 post=(url:string,payload:unknown={})=>this.call('POST',url,payload);
}
async function fixture(t:TestContext){
 let db:Db,admin:Db|undefined,schema:string|undefined;
 if(process.env.TEST_POSTGRES_URL){
  admin=await openDb({databaseUrl:process.env.TEST_POSTGRES_URL,dataDir:cfg.dataDir});schema='sessions_test_'+crypto.randomUUID().replaceAll('-','');await admin.exec(`CREATE SCHEMA ${schema}`);
  const url=new URL(process.env.TEST_POSTGRES_URL);url.searchParams.set('options',`-csearch_path=${schema},public`);db=await openDb({databaseUrl:url.href,dataDir:cfg.dataDir});
 }else db=await openDb({memory:true,dataDir:cfg.dataDir});
 await migrate(db);await seedDemo(db,SECRET);
 await db.query('INSERT INTO accounts(email,role,student_id,hostel_id,email_verified_at,password_hash) SELECT email,role,student_id,hostel_id,now(),$1 FROM approved_accounts',[await hashPassword(PW)]);
 const app=await buildApp(cfg,db),apps=[app];
 t.after(async()=>{for(const a of apps)await a.close();await db.close();if(admin){try{await admin.exec(`DROP SCHEMA ${schema} CASCADE`);}finally{await admin.close();}}});
 const login=async(email=STUDENT,target=app)=>{const c=new Client(target);assert.equal((await c.post('/api/auth/login',{email,password:PW})).statusCode,200);await authorizeFixtureAdmin(db,SECRET,c.cookie);return c;};
 const second=async(hooked:Db=db)=>{const a=await buildApp(cfg,hooked);apps.push(a);return a;};
 const accountId=async(email:string)=>(await db.query('SELECT id FROM accounts WHERE email=$1',[email])).rows[0].id as string;
 const session=async(c:Client)=>(await db.query('SELECT * FROM sessions WHERE token_hash=$1',[hmac(SECRET,'session',c.cookie.slice(4))])).rows[0];
 return {db,app,login,second,accountId,session};
}

test('sessions and cookies use role-specific absolute limits and opaque independent tokens',async t=>{
 const {db,app}=await fixture(t);
 for(const [role,email] of Object.entries({student:STUDENT,security:GUARD,mess:'anna.mess@example.com',admin:ADMIN})){
  const response=await app.inject({method:'POST',url:'/api/auth/login',payload:{email,password:PW,sid:'attacker-chosen'}});
  assert.equal(response.statusCode,200);const cookie=String(response.headers['set-cookie']);assert.match(cookie,/HttpOnly/);assert.match(cookie,/SameSite=Lax/);
  assert.match(cookie,new RegExp(`Max-Age=${SESSION_POLICY[role as Role].absoluteMs/1000}(?:;|$)`));
  const row=(await db.query('SELECT s.*,extract(epoch FROM(s.expires_at-s.created_at))*1000 ttl FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE a.email=$1',[email])).rows[0];
  assert.equal(Number(row.ttl),SESSION_POLICY[role as Role].absoluteMs);assert.ok(!cookie.includes(row.token_hash));assert.ok(!cookie.includes('attacker-chosen'));
 }
});

test('server-enforced role limits also bound legacy sessions with a later stored expiry',async t=>{
 const {db,login,session}=await fixture(t);
 for(const [role,email] of Object.entries({student:STUDENT,security:GUARD,mess:'anna.mess@example.com',admin:ADMIN})){
  const c=await login(email),row=await session(c);
  await db.query("UPDATE sessions SET created_at=clock_timestamp()-($2||' milliseconds')::interval,expires_at=clock_timestamp()+interval '30 days',last_seen_at=clock_timestamp() WHERE id=$1",[row.id,String(SESSION_POLICY[role as Role].absoluteMs+1000)]);
  assert.equal((await c.get('/api/me')).statusCode,401);assert.equal((await c.post('/api/auth/activity')).statusCode,401);
 }
});

test('idle expiry uses real interaction time; dashboard polls never refresh it or revive expired sessions',async t=>{
 const {db,login,session}=await fixture(t);
 for(const [role,email] of Object.entries({student:STUDENT,security:GUARD,mess:'anna.mess@example.com',admin:ADMIN})){
  const c=await login(email),row=await session(c);
  await db.query("UPDATE sessions SET last_seen_at=clock_timestamp()-interval '5 minutes' WHERE id=$1",[row.id]);
  const before=(await session(c)).last_seen_at;
  assert.equal((await c.get('/api/me')).statusCode,200);assert.equal((await c.get('/api/me')).statusCode,200);assert.deepEqual((await session(c)).last_seen_at,before);
  assert.equal((await c.post('/api/auth/activity')).statusCode,200);assert.ok(+(await session(c)).last_seen_at>+before);
  await db.query("UPDATE sessions SET last_seen_at=clock_timestamp()-($2||' milliseconds')::interval WHERE id=$1",[row.id,String(SESSION_POLICY[role as Role].idleMs+1000)]);
  assert.equal((await c.post('/api/auth/activity')).statusCode,401);assert.equal((await c.get('/api/me')).statusCode,401);
 }
});

test('taking duty rotates its token and revokes every earlier hostel guard session, including reads',async t=>{
 const {login,app,session}=await fixture(t);const a=await login(GUARD),before=a.cookie;
 assert.equal((await a.post('/api/security/start-duty')).statusCode,200);assert.notEqual(a.cookie,before);
 assert.equal((await app.inject({url:'/api/me',headers:{cookie:before}})).statusCode,401);
 const b=await login(GUARD),standby=await login(GUARD);
 assert.equal((await b.post('/api/security/start-duty')).statusCode,200);
 for(const old of [a,standby]){
  assert.equal((await old.get('/api/security/dashboard')).statusCode,401);assert.equal((await old.post('/api/auth/activity')).statusCode,401);
  assert.equal((await old.post('/api/security/start-duty')).statusCode,401);assert.ok((await session(old)).revoked_at);
 }
 assert.equal((await b.get('/api/me')).json().duty.onDutyHere,true);
});

test('Start duty retries on the current phone preserve the token, deadline and audit record',async t=>{
 const {db,login,session}=await fixture(t);const c=await login(GUARD);await c.post('/api/security/start-duty');const token=c.cookie,row=await session(c);
 // An already-active phone does not need a new sign-in just to retry its acknowledged Start duty action.
 await db.query("UPDATE sessions SET created_at=clock_timestamp()-interval '20 minutes' WHERE id=$1",[row.id]);
 const r=await c.post('/api/security/start-duty');assert.equal(r.statusCode,200);assert.equal(r.json().alreadyOnDuty,true);assert.equal(c.cookie,token);
 assert.deepEqual((await session(c)).expires_at,row.expires_at);assert.equal((await db.query("SELECT count(*)::int n FROM audit_log WHERE action='duty.started'")).rows[0].n,1);
});

test('a stale standby sign-in cannot take duty and an expired duty session is not shown as active',async t=>{
 const {db,login,session}=await fixture(t);const a=await login(GUARD);await a.post('/api/security/start-duty');const b=await login(GUARD),row=await session(b);
 await db.query("UPDATE sessions SET created_at=clock_timestamp()-interval '16 minutes',password_verified_at=clock_timestamp()-interval '16 minutes',mfa_verified_at=clock_timestamp()-interval '16 minutes' WHERE id=$1",[row.id]);
 assert.equal((await b.post('/api/security/start-duty')).json().error,'fresh_auth_required');assert.equal((await a.get('/api/me')).json().duty.onDutyHere,true);
 await db.query("UPDATE sessions SET last_seen_at=clock_timestamp()-interval '3 hours' WHERE id=$1",[(await session(a)).id]);
 assert.equal((await b.get('/api/me')).json().duty.someoneOnDuty,false);
});

test('concurrent takeovers across app instances have one winner and cannot resurrect revoked sessions',async t=>{
 const {db,login,second}=await fixture(t);const a=await login(GUARD);await a.post('/api/security/start-duty');
 const b=await login(GUARD),c=await login(GUARD,await second());
 const results=await Promise.all([b.post('/api/security/start-duty'),c.post('/api/security/start-duty')]);
 assert.deepEqual(results.map(r=>r.statusCode).sort(),[200,401]);const winner=results[0].statusCode===200?b:c,loser=winner===b?c:b;
 assert.equal((await loser.get('/api/me')).statusCode,401);assert.equal((await a.get('/api/me')).statusCode,401);assert.equal((await winner.get('/api/me')).json().duty.onDutyHere,true);
 assert.equal((await db.query("SELECT count(*)::int n FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE a.email=$1 AND s.revoked_at IS NULL",[GUARD])).rows[0].n,1);
});

test('a guard write that passed its pre-handler cannot commit after a takeover',async t=>{
 const {db,login,second}=await fixture(t);const a=await login(GUARD);await a.post('/api/security/start-duty');const b=await login(GUARD);let armed=true;
 const hooked:Db={...db,tx:async fn=>{if(armed){armed=false;assert.equal((await b.post('/api/security/start-duty')).statusCode,200);}return db.tx(fn);}};
 const delayed=await second(hooked),id=(await db.query('SELECT id FROM students WHERE email=$1',[STUDENT])).rows[0].id;
 const r=await delayed.inject({method:'POST',url:`/api/security/students/${id}/followup`,headers:{cookie:a.cookie},payload:{note:'Delayed old-phone note'}});
 assert.equal(r.statusCode,401);assert.equal((await db.query('SELECT count(*)::int n FROM followup_notes')).rows[0].n,0);
});

test('logout clears active duty and remains safe to retry with an expired/revoked token',async t=>{
 const {db,login}=await fixture(t);const c=await login(GUARD);await c.post('/api/security/start-duty');const old=c.cookie;
 assert.equal((await c.post('/api/auth/logout')).statusCode,200);assert.equal((await db.query('SELECT count(*)::int n FROM duty_assignments')).rows[0].n,0);
 c.cookie=old;assert.equal((await c.get('/api/me')).statusCode,401);assert.equal((await c.post('/api/auth/logout')).statusCode,200);
});

test('administrator revocation is scoped, audited, and unavailable to other roles',async t=>{
 const {db,login,accountId}=await fixture(t);const admin=await login(ADMIN),a=await login(STUDENT),b=await login(STUDENT),other=await login('sam@example.com'),id=await accountId(STUDENT);
 assert.equal((await a.post(`/api/admin/accounts/${id}/revoke-sessions`,{reason:'Lost phone'})).statusCode,403);
 assert.equal((await admin.post(`/api/admin/accounts/${id}/revoke-sessions`,{reason:''})).statusCode,400);
 assert.equal((await admin.post(`/api/admin/accounts/${id}/revoke-sessions`,{reason:'Lost phone'})).json().revoked,2);
 assert.equal((await a.get('/api/me')).statusCode,401);assert.equal((await b.post('/api/auth/activity')).statusCode,401);assert.equal((await other.get('/api/me')).statusCode,200);
 const audit=(await db.query("SELECT details FROM audit_log WHERE action='auth.sessions_revoked_by_admin'")).rows[0].details;
 assert.equal(audit.targetAccountId,id);assert.equal(audit.reason,'Lost phone');assert.ok(!JSON.stringify(audit).includes(a.cookie.slice(4)));
});

test('administrative and self sign-out-everywhere require recent authentication',async t=>{
 const {db,login,session,accountId}=await fixture(t);const admin=await login(ADMIN),target=await login(STUDENT);
 await db.query("UPDATE sessions SET created_at=clock_timestamp()-interval '16 minutes',password_verified_at=clock_timestamp()-interval '16 minutes',mfa_verified_at=clock_timestamp()-interval '16 minutes' WHERE id=$1",[(await session(admin)).id]);
 assert.equal((await admin.post(`/api/admin/accounts/${await accountId(STUDENT)}/revoke-sessions`,{reason:'Lost phone'})).json().error,'fresh_auth_required');
 assert.equal((await admin.post('/api/auth/logout-all')).json().error,'fresh_auth_required');assert.equal((await target.get('/api/me')).statusCode,200);
 const fresh=await login(ADMIN),another=await login(ADMIN);assert.equal((await fresh.post('/api/auth/logout-all')).statusCode,200);assert.equal((await another.get('/api/me')).statusCode,401);
});

test('revocation clears guard duty and rejects outstanding pre-revocation OTPs',async t=>{
 const {db,login,accountId}=await fixture(t);const guard=await login(GUARD),admin=await login(ADMIN);await guard.post('/api/security/start-duty');
 assert.equal((await guard.post('/api/auth/otp/request',{email:GUARD})).statusCode,200);
 const code=(await db.query("SELECT body FROM dev_outbox WHERE to_email=$1 AND subject='Your verification code'",[GUARD])).rows[0].body.match(/code is (\d{6})/)[1];
 assert.equal((await admin.post(`/api/admin/accounts/${await accountId(GUARD)}/revoke-sessions`,{reason:'Replace lost phone'})).statusCode,200);
 assert.equal((await db.query('SELECT count(*)::int n FROM duty_assignments')).rows[0].n,0);
 assert.equal((await guard.post('/api/auth/otp/verify',{email:GUARD,code})).statusCode,400);
});

test('an in-flight password login cannot bypass sign-out-everywhere with an unchanged password',async t=>{
 const {db,login,second,accountId}=await fixture(t);const admin=await login(ADMIN),id=await accountId(STUDENT);let calls=0;
 const hooked:Db={...db,tx:async fn=>{if(++calls===1){await admin.post(`/api/admin/accounts/${id}/revoke-sessions`,{reason:'Lost phone'});}return db.tx(fn);}};
 const delayed=await second(hooked),r=await delayed.inject({method:'POST',url:'/api/auth/login',payload:{email:STUDENT,password:PW}});
 assert.equal(r.statusCode,401);assert.equal(r.headers['set-cookie'],undefined);assert.equal((await db.query('SELECT count(*)::int n FROM sessions WHERE account_id=$1 AND revoked_at IS NULL',[id])).rows[0].n,0);
 assert.equal((await (await login()).get('/api/me')).statusCode,200); // A genuinely new sign-in remains possible.
});

test('concurrent password resets can use a reset authorization once and rotate the surviving token',async t=>{
 const {db,login}=await fixture(t);const c=await login();await c.post('/api/auth/otp/request',{email:STUDENT});
 const code=(await db.query("SELECT body FROM dev_outbox WHERE to_email=$1 AND subject='Your verification code'",[STUDENT])).rows[0].body.match(/code is (\d{6})/)[1];
 assert.equal((await c.post('/api/auth/otp/verify',{email:STUDENT,code})).statusCode,200);const cookie=c.cookie;
 const values=['First replacement password 2026','Second replacement password 2026'];
 const responses=await Promise.all(values.map(password=>c.app.inject({method:'POST',url:'/api/auth/password',headers:{cookie},payload:{password}})));
 assert.equal(responses.filter(r=>r.statusCode===200).length,1);assert.ok(responses.every(r=>[200,401,403].includes(r.statusCode)));
 const winner=responses.findIndex(r=>r.statusCode===200),stored=(await db.query('SELECT password_hash FROM accounts WHERE email=$1',[STUDENT])).rows[0].password_hash;
 assert.equal(await verifyPassword(values[winner],stored),true);assert.equal((await c.app.inject({url:'/api/me',headers:{cookie}})).statusCode,401);
 c.cookie=String(responses[winner].headers['set-cookie']).split(';')[0];assert.equal((await c.get('/api/me')).statusCode,200);
});

test('disabled accounts and revoked tokens cannot be revived by activity pings',async t=>{
 const {db,login}=await fixture(t);const c=await login();await db.query("UPDATE accounts SET status='disabled' WHERE email=$1",[STUDENT]);
 assert.equal((await c.post('/api/auth/activity')).statusCode,401);assert.equal((await c.get('/api/me')).statusCode,401);
});

test('open streams revalidate on events, close on revocation, and do not keep sessions active',async t=>{
 const {db,app,login,session}=await fixture(t);const c=await login(),admin=await login(ADMIN),row=await session(c);
 await db.query("UPDATE sessions SET last_seen_at=clock_timestamp()-interval '5 minutes' WHERE id=$1",[row.id]);const before=(await session(c)).last_seen_at;
 await app.listen({port:0,host:'127.0.0.1'});const address=app.server.address();assert.ok(address&&typeof address!=='string');
 const controller=new AbortController();t.after(()=>controller.abort());
 const response=await fetch(`http://127.0.0.1:${address.port}/api/stream`,{headers:{cookie:c.cookie},signal:controller.signal});assert.equal(response.status,200);
 const reader=response.body!.getReader();await reader.read();assert.deepEqual((await session(c)).last_seen_at,before);
 await admin.post(`/api/admin/accounts/${row.account_id}/revoke-sessions`,{reason:'Close lost-device stream'});
 let text='',timer:ReturnType<typeof setTimeout>|undefined;
 try{await Promise.race([(async()=>{for(;;){const part=await reader.read();if(part.done)break;text+=new TextDecoder().decode(part.value);}})(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Revoked stream stayed open')),5000);})]);}
 finally{clearTimeout(timer);controller.abort();}
 assert.match(text,/event: session-ended/);assert.equal((await c.get('/api/me')).statusCode,401);
});

test('SSE streams survive the HTTP idle timeout, carry explicit security headers, and cap per-session connections',async t=>{
 const {app,login}=await fixture(t),c=await login();await app.listen({port:0,host:'127.0.0.1'});const address=app.server.address();assert.ok(address&&typeof address!=='string');
 const controllers=Array.from({length:4},()=>new AbortController());t.after(()=>controllers.forEach(x=>x.abort()));
 const url=`http://127.0.0.1:${address.port}/api/stream`,open=(signal:AbortSignal)=>fetch(url,{headers:{cookie:c.cookie},signal});
 const first=await open(controllers[0].signal),second=await open(controllers[1].signal),third=await open(controllers[2].signal);
 for(const response of [first,second,third]){assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'text/event-stream');assert.match(response.headers.get('content-security-policy')??'',/default-src 'self'/);assert.equal(response.headers.get('x-content-type-options'),'nosniff');assert.equal(response.headers.get('x-frame-options'),'DENY');assert.equal(response.headers.get('referrer-policy'),'same-origin');assert.match(response.headers.get('cache-control')??'',/no-store/);}
 assert.equal((await open(controllers[3].signal)).status,429);
 const reader=first.body!.getReader();await reader.read();await new Promise(resolve=>setTimeout(resolve,16_000));
 let settled=false;const pending=reader.read().then(value=>{settled=true;return value;});await new Promise(resolve=>setTimeout(resolve,100));assert.equal(settled,false,'the stream must remain open beyond the previous 10-second socket timeout');
 controllers[1].abort();controllers[2].abort();
 // Once two streams close, the same signed-in session can establish another stream.
 await new Promise(resolve=>setTimeout(resolve,100));const replacement=await open(controllers[3].signal);assert.equal(replacement.status,200);void pending;
});

test('stream rechecks also reject expiry changes made outside this app process',async t=>{
 const {db,app,login,session}=await fixture(t);const c=await login();await app.listen({port:0,host:'127.0.0.1'});const address=app.server.address();assert.ok(address&&typeof address!=='string');
 const controller=new AbortController();t.after(()=>controller.abort());const response=await fetch(`http://127.0.0.1:${address.port}/api/stream`,{headers:{cookie:c.cookie},signal:controller.signal});const reader=response.body!.getReader();await reader.read();
 await db.query("UPDATE sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[(await session(c)).id]);publish({type:'session'});
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{const chunk=await Promise.race([reader.read(),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('Expired stream was not closed')),5000);})]);assert.match(new TextDecoder().decode(chunk.value),/event: session-ended/);}
 finally{clearTimeout(timer);controller.abort();}
});

test('idle timestamps and revocation persist across a local database/server restart',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'hostelmate-session-restart-'));let db=await openDb({dataDir:dir}),app:App|undefined;
 t.after(async()=>{await app?.close();await db.close();await fs.rm(dir,{recursive:true,force:true});});
 await migrate(db);await seedDemo(db,SECRET);await db.query('INSERT INTO accounts(email,role,hostel_id,email_verified_at,password_hash) SELECT email,role,hostel_id,now(),$1 FROM approved_accounts WHERE email=$2',[await hashPassword(PW),GUARD]);
 app=await buildApp(cfg,db);const c=new Client(app);await c.post('/api/auth/login',{email:GUARD,password:PW});
 await db.query("UPDATE sessions SET last_seen_at=clock_timestamp()-interval '3 hours'");await app.close();app=undefined;await db.close();db=await openDb({dataDir:dir});app=await buildApp(cfg,db);c.app=app;
 assert.equal((await c.get('/api/me')).statusCode,401);assert.equal((await c.post('/api/auth/activity')).statusCode,401);
});

if(process.env.TEST_POSTGRES_URL)test('PostgreSQL lock waits cannot revive a session that expires while taking duty',async t=>{
 const {db,login,second,session,accountId}=await fixture(t);const a=await login(GUARD);await a.post('/api/security/start-duty');const b=await login(GUARD);
 let reached!:()=>void,release!:()=>void,locked!:()=>void;
 const attempted=new Promise<void>(r=>{reached=r;}),hold=new Promise<void>(r=>{release=r;}),ready=new Promise<void>(r=>{locked=r;});
 const hooked:Db={...db,tx:fn=>db.tx(q=>fn({...q,query:async(sql,params)=>{if(sql.includes('SELECT id FROM accounts WHERE id=ANY'))reached();return q.query(sql,params);}}))};
 const waitingApp=await second(hooked),id=await accountId(GUARD);
 const blocker=db.tx(async q=>{await q.query('SELECT id FROM accounts WHERE id=$1 FOR UPDATE',[id]);locked();await hold;});await ready;
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{
  const waiting=waitingApp.inject({method:'POST',url:'/api/security/start-duty',headers:{cookie:b.cookie},payload:{}});
  await Promise.race([attempted,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Takeover never reached account lock')),5000);})]);clearTimeout(timer);
  await db.query("UPDATE sessions SET expires_at=clock_timestamp()+interval '250 milliseconds' WHERE id=$1",[(await session(b)).id]);
  await db.query('SELECT pg_sleep(0.5)');release();await blocker;assert.equal((await waiting).statusCode,401);assert.equal((await a.get('/api/me')).json().duty.onDutyHere,true);
 }finally{clearTimeout(timer);release();await blocker;}
});
