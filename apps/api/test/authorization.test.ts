import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {Secret} from 'otpauth';
import {openDb,migrate,type Db} from '../src/db.ts';
import {loadConfig} from '../src/config.ts';
import {seedDemo} from '../src/seed.ts';
import {buildApp} from './helpers/browser.ts';
import {hashPassword,hmac} from '../src/crypto.ts';
import {encryptMfa,decryptMfa,totp,verifyTotp} from '../src/mfa.ts';
import {authorizeFixtureAdmin} from './helpers/admin.ts';

const MASTER='authorization-test-only-master',PW='Fictional authorization password 2026',ADMIN='admin@example.com',STUDENT='alex@example.com',GUARD='anna.security@example.com';
const cfg=loadConfig({env:'test',secret:MASTER,dataDir:'/tmp/hostelmate-authorization-unused'});
type App=Awaited<ReturnType<typeof buildApp>>;
class Client{
 cookie='';constructor(public app:App){}
 async call(method:string,url:string,payload?:unknown,headers:Record<string,string>={}){
  const r=await this.app.inject({method:method as any,url,payload:payload as any,headers:{cookie:this.cookie,...headers}});
  if(r.headers['set-cookie'])this.cookie=String(r.headers['set-cookie']).split(';')[0];return r;
 }
 get=(url:string,h?:Record<string,string>)=>this.call('GET',url,undefined,h);
 post=(url:string,p:unknown={},h?:Record<string,string>)=>this.call('POST',url,p,h);
}
async function fixture(t:TestContext){
 let db:Db,adminDb:Db|undefined,schema:string|undefined;
 if(process.env.TEST_POSTGRES_URL){
  adminDb=await openDb({databaseUrl:process.env.TEST_POSTGRES_URL,dataDir:cfg.dataDir});schema='authorization_'+crypto.randomUUID().replaceAll('-','');await adminDb.exec(`CREATE SCHEMA ${schema}`);
  const url=new URL(process.env.TEST_POSTGRES_URL);url.searchParams.set('options',`-csearch_path=${schema},public`);db=await openDb({databaseUrl:url.href,dataDir:cfg.dataDir});
 }else db=await openDb({memory:true,dataDir:cfg.dataDir});
 await migrate(db);const {kioskKeys}=await seedDemo(db,MASTER);
 await db.query('INSERT INTO accounts(email,role,student_id,hostel_id,email_verified_at,password_hash) SELECT email,role,student_id,hostel_id,now(),$1 FROM approved_accounts',[await hashPassword(PW)]);
 const app=await buildApp(cfg,db),apps=[app];
 t.after(async()=>{for(const a of apps)await a.close();await db.close();if(adminDb){try{await adminDb.exec(`DROP SCHEMA ${schema} CASCADE`);}finally{await adminDb.close();}}});
 const login=async(email=STUDENT,fixtureMfa=false,target=app)=>{const c=new Client(target);assert.equal((await c.post('/api/auth/login',{email,password:PW})).statusCode,200);if(fixtureMfa)await authorizeFixtureAdmin(db,MASTER,c.cookie);return c;};
 const another=async(hooked:Db=db)=>{const a=await buildApp(cfg,hooked);apps.push(a);return a;};
 const studentId=async(email=STUDENT)=>(await db.query('SELECT id FROM students WHERE email=$1',[email])).rows[0].id as string;
 const proveEmail=async(c:Client)=>{
  assert.equal((await c.post('/api/auth/otp/request',{email:ADMIN})).statusCode,200);
  const mail=(await db.query("SELECT body FROM dev_outbox WHERE to_email=$1 AND subject='Your verification code'",[ADMIN])).rows[0].body;
  assert.equal((await c.post('/api/auth/otp/verify',{email:ADMIN,code:mail.match(/code is (\d{6})/)[1]})).statusCode,200);
 };
 const enrol=async(c:Client)=>{
  await proveEmail(c);assert.equal((await c.post('/api/auth/mfa/password',{password:PW})).statusCode,200);
  const r=await c.post('/api/auth/mfa/enrol');assert.equal(r.statusCode,200);const secret=r.json().secret as string;
  const usedCode=totp(secret).generate();
  const confirmation=await c.post('/api/auth/mfa/confirm',{code:usedCode});assert.equal(confirmation.statusCode,200);
  return {secret,usedCode,recoveryCodes:confirmation.json().recoveryCodes as string[]};
 };
 const gate={'x-kiosk-key':kioskKeys['anna-gate-1']};
 const activePin=async()=>{const id=await studentId();await db.query("INSERT INTO gate_pins(student_id,pin_hmac,status) VALUES($1,$2,'active')",[id,hmac(MASTER,'pin','482901')]);return '482901';};
 return {db,app,login,another,studentId,proveEmail,enrol,gate,otherGate:{'x-kiosk-key':kioskKeys['ktm-gate-1']},activePin};
}

test('TOTP matches independent RFC 6238 SHA1 vectors and rejects reused/out-of-window counters',()=>{
 const secret=Secret.fromUTF8('12345678901234567890').base32;
 for(const [seconds,code] of [[59,'287082'],[1111111109,'081804'],[2000000000,'279037'],[20000000000,'353130']] as const){
  assert.equal(totp(secret).generate({timestamp:seconds*1000}),code);const counter=verifyTotp(secret,code,-1,seconds*1000);assert.notEqual(counter,null);
  assert.equal(verifyTotp(secret,code,counter!,seconds*1000),null);assert.equal(verifyTotp(secret,code,-1,(seconds+120)*1000),null);
 }
});
test('MFA encryption is randomized, account-bound and rejects a modified ciphertext or master key',()=>{
 const a=encryptMfa(MASTER,'a','fictional-factor-secret'),b=encryptMfa(MASTER,'a','fictional-factor-secret');assert.notEqual(a,b);assert.ok(!a.includes('fictional-factor-secret'));
 assert.equal(decryptMfa(MASTER,'a',a),'fictional-factor-secret');assert.throws(()=>decryptMfa(MASTER,'b',a));assert.throws(()=>decryptMfa('wrong','a',a));
 const parts=a.split('.');parts[2]=Buffer.from('tampered').toString('base64url');assert.throws(()=>decryptMfa(MASTER,'a',parts.join('.')));
});
test('password-only admin sessions cannot read/write administration, inbox or stream; enrolment needs email proof',async t=>{
 const {login,studentId}=await fixture(t);const c=await login(ADMIN);
 assert.equal((await c.get('/api/me')).json().registrationStage,'mfa_setup');
 for(const path of ['/api/admin/overview','/api/notifications','/api/stream'])assert.equal((await c.get(path)).json().error,'mfa_required');
 assert.equal((await c.post('/api/admin/calendar',{day:'2026-11-30',collegeDay:true,reason:'Test'})).statusCode,403);
 assert.equal((await c.post(`/api/admin/students/${await studentId()}/revoke-pin`,{reason:'Test'})).statusCode,403);
 assert.equal((await c.post('/api/auth/mfa/enrol')).statusCode,403);
});
test('real MFA enrolment confirms a session-bound secret, encrypts storage and displays recovery codes only once',async t=>{
 const {db,login,enrol}=await fixture(t);const c=await login(ADMIN),old=c.cookie,{secret,recoveryCodes}=await enrol(c);
 assert.notEqual(c.cookie,old);assert.equal((await c.get('/api/admin/overview')).statusCode,200);assert.equal((await c.get('/api/me')).json().mfa.verified,true);
 const m=(await db.query('SELECT * FROM admin_mfa')).rows[0];assert.ok(!JSON.stringify(m).includes(secret));assert.equal(m.pending_cipher,null);assert.equal(decryptMfa(MASTER,m.account_id,m.secret_cipher),secret);
 assert.equal(recoveryCodes.length,10);assert.equal(new Set(recoveryCodes).size,10);
 const hashes=(await db.query('SELECT code_hash FROM mfa_recovery_codes')).rows;assert.ok(hashes.every(r=>/^[a-f0-9]{64}$/.test(r.code_hash)));
 assert.ok(!JSON.stringify(hashes).includes(recoveryCodes[0].replaceAll('-','')));assert.equal((await c.post('/api/auth/mfa/confirm',{code:totp(secret).generate()})).statusCode,400);
});
test('enrolled admins must prove the authenticator again after login; a used counter cannot be replayed',async t=>{
 const {login,enrol}=await fixture(t);const a=await login(ADMIN),{usedCode,recoveryCodes}=await enrol(a),b=await login(ADMIN);
 assert.equal((await b.get('/api/me')).json().registrationStage,'mfa_verify');assert.equal((await b.get('/api/admin/overview')).statusCode,403);
 assert.equal((await b.post('/api/auth/mfa/verify',{code:usedCode})).statusCode,400);
 assert.equal((await b.post('/api/auth/mfa/verify',{recoveryCode:recoveryCodes[0]})).statusCode,200);assert.equal((await b.get('/api/admin/overview')).statusCode,200);
 const c=await login(ADMIN);assert.equal((await c.post('/api/auth/mfa/verify',{recoveryCode:recoveryCodes[0]})).statusCode,400);
});
test('email OTP/password recovery cannot bypass or replace an existing factor without the authenticator/recovery code',async t=>{
 const {login,enrol,proveEmail}=await fixture(t);const a=await login(ADMIN),{recoveryCodes}=await enrol(a),b=await login(ADMIN);
 await proveEmail(b);assert.equal((await b.post('/api/auth/mfa/enrol')).statusCode,403);
 assert.equal((await b.post('/api/auth/mfa/password',{password:PW})).statusCode,200);assert.equal((await b.post('/api/auth/mfa/enrol')).statusCode,403);
 assert.equal((await b.get('/api/admin/overview')).statusCode,403);
 assert.equal((await b.post('/api/auth/mfa/verify',{recoveryCode:recoveryCodes[1]})).statusCode,200);assert.equal((await b.post('/api/auth/mfa/enrol')).statusCode,200);
});
test('pending enrolment is session-bound and expires; a student cannot provision administrator MFA',async t=>{
 const {db,login,proveEmail}=await fixture(t);const a=await login(ADMIN);await proveEmail(a);await a.post('/api/auth/mfa/password',{password:PW});
 const pending=(await a.post('/api/auth/mfa/enrol')).json();const b=await login(ADMIN);assert.equal((await b.post('/api/auth/mfa/confirm',{code:totp(pending.secret).generate()})).statusCode,400);
 await db.query("UPDATE admin_mfa SET pending_expires_at=clock_timestamp()-interval '1 second'");assert.equal((await a.post('/api/auth/mfa/confirm',{code:totp(pending.secret).generate()})).statusCode,400);
 assert.equal((await (await login()).post('/api/auth/mfa/enrol')).statusCode,403);
});
test('MFA attempts are persistently throttled across application instances without weakening the password session',async t=>{
 const {db,login,enrol,another}=await fixture(t);const a=await login(ADMIN);await enrol(a);const b=await login(ADMIN);
 await db.query("UPDATE auth_rate_limits SET expires_at=clock_timestamp()-interval '1 second'");
 for(let i=0;i<8;i++)assert.equal((await b.post('/api/auth/mfa/verify',{code:'not-a-code'})).statusCode,400);
 const other=new Client(await another());other.cookie=b.cookie;assert.equal((await other.post('/api/auth/mfa/verify',{code:'123456'})).statusCode,429);
 assert.equal((await b.get('/api/me')).statusCode,200);assert.equal((await b.get('/api/admin/overview')).statusCode,403);
});
test('concurrent recovery-code use has one winner; replacing MFA revokes other sessions and old recovery codes',async t=>{
 const {login,enrol}=await fixture(t);const a=await login(ADMIN),{recoveryCodes}=await enrol(a),b=await login(ADMIN),c=await login(ADMIN);
 const results=await Promise.all([b.post('/api/auth/mfa/verify',{recoveryCode:recoveryCodes[0]}),c.post('/api/auth/mfa/verify',{recoveryCode:recoveryCodes[0]})]);assert.deepEqual(results.map(r=>r.statusCode).sort(),[200,400]);
 const winner=results[0].statusCode===200?b:c,newSecret=(await winner.post('/api/auth/mfa/enrol')).json().secret;
 assert.equal((await winner.post('/api/auth/mfa/confirm',{code:totp(newSecret).generate()})).statusCode,200);assert.equal((await a.get('/api/me')).statusCode,401);
 const next=await login(ADMIN);assert.equal((await next.post('/api/auth/mfa/verify',{recoveryCode:recoveryCodes[1]})).statusCode,400);
});

test('every registered protected route rejects anonymous callers and all unrelated roles',async t=>{
 const {app,login,studentId}=await fixture(t),id=await studentId();
 const clients={student:await login(),security:await login(GUARD),mess:await login('anna.mess@example.com'),transport:await login('transport@example.com'),admin:await login(ADMIN,true)};
 const source=['app.ts','httpSecurity.ts'].map(f=>fs.readFileSync(new URL('../src/'+f,import.meta.url),'utf8')).join('\n');const routes=[...source.matchAll(/app\.(get|post)\('([^']+)'/g)].map(m=>({method:m[1].toUpperCase(),path:m[2]}));
 assert.ok(routes.length>=40);let protectedCount=0;
 for(const r of routes){
  const role=r.path.startsWith('/api/student/')?'student':r.path.startsWith('/api/security/')?'security':r.path.startsWith('/api/mess/')?'mess':r.path.startsWith('/api/transport/')?(/^\/api\/transport\/(mine|book|cancel)$/.test(r.path)?'student':'transport'):r.path.startsWith('/api/admin/')||r.path.startsWith('/api/auth/mfa/')?'admin':null;
  const allRoles=r.path.startsWith('/api/notifications')||r.path.startsWith('/api/push/')||['/api/me','/api/stream','/api/auth/activity','/api/auth/password','/api/auth/logout-all'].includes(r.path);
  const gate=r.path.startsWith('/api/gate/');if(!role&&!allRoles&&!gate){assert.ok(['/api/health','/api/ready','/api/_ip-probe','/api/auth/csrf','/api/dev/mailbox','/api/auth/otp/request','/api/auth/otp/verify','/api/auth/login','/api/auth/logout'].includes(r.path),'Unclassified route '+r.path);continue;}
  protectedCount++;const url=r.path.replace(':id',r.path.startsWith('/api/admin/gates/')?'anna-gate-1':id);
  const anonymous=await app.inject({method:r.method as any,url,payload:r.method==='POST'?{}:undefined});assert.equal(anonymous.statusCode,401,r.path);
  for(const [candidate,c] of Object.entries(clients))if(gate||(role&&candidate!==role))assert.equal((await c.call(r.method,url,r.method==='POST'?{}:undefined)).statusCode,gate?401:403,`${candidate} -> ${r.path}`);
 }
 assert.ok(protectedCount>=35);
});
test('object IDs, body role/hostel overrides and SQL-like inputs cannot cross hostel or student scopes',async t=>{
 const {db,login,studentId}=await fixture(t),student=await login(),guard=await login(GUARD),otherId=await studentId('ava@example.com');await guard.post('/api/security/start-duty');
 const actions=[['followup',{note:'Test note'}],['approved-leave',{startsOn:'2026-11-30',endsOn:'2026-11-30',reference:'Paper test',paperChecked:true}],['parcel',{clientId:'test_parcel_001'}],['setup-code',{identityChecked:true}]] as const;
 for(const [action,payload] of actions)assert.equal((await guard.post(`/api/security/students/${otherId}/${action}`,{...payload,hostelId:'ktm',role:'admin'})).statusCode,404,action);
 assert.equal((await student.get('/api/admin/overview?role=admin')).statusCode,403);
 assert.equal((await guard.post('/api/security/students/%27%20OR%201%3D1/followup',{note:'Test'})).statusCode,400);
 const before=(await db.query('SELECT count(*)::int n FROM accounts')).rows[0].n;await student.post('/api/auth/otp/request',{email:"' OR 1=1--@example.com"});assert.equal((await db.query('SELECT count(*)::int n FROM accounts')).rows[0].n,before);
});
test('notification read/snooze IDs cannot select another student or hostel audience',async t=>{
 const {db,login,studentId}=await fixture(t),c=await login(),id=await studentId('sam@example.com');
 const notice=(await db.query("INSERT INTO notifications(audience,student_id,hostel_id,dedupe_key,kind,title,body,created_at,due_at) VALUES('student',$1,'anna','private-other','morning_reminder','Private','Private',clock_timestamp(),clock_timestamp()+interval '1 hour') RETURNING id",[id])).rows[0].id;
 assert.equal((await c.post(`/api/notifications/${notice}/read`)).statusCode,404);assert.equal((await c.post(`/api/notifications/${notice}/snooze`)).statusCode,404);assert.equal((await db.query('SELECT count(*)::int n FROM notification_receipts')).rows[0].n,0);
});
test('removing an allowlist entry or disabling a student invalidates existing app and gate access',async t=>{
 const {db,login,activePin,gate}=await fixture(t),c=await login();const pin=await activePin();
 await db.query('DELETE FROM approved_accounts WHERE email=$1',[STUDENT]);assert.equal((await c.get('/api/me')).statusCode,401);assert.equal((await c.post('/api/gate/identify',{pin, identifier:'102'},gate)).statusCode,401);assert.equal((await c.post('/api/auth/login',{email:STUDENT,password:PW})).statusCode,401);
 await db.query('INSERT INTO approved_accounts(email,role,student_id) SELECT email,role,student_id FROM accounts WHERE email=$1',[STUDENT]);assert.equal((await c.get('/api/me')).statusCode,200);await db.query("UPDATE students SET status='checked_out' WHERE email=$1",[STUDENT]);assert.equal((await c.get('/api/me')).statusCode,401);assert.equal((await c.post('/api/gate/identify',{pin, identifier:'102'},gate)).statusCode,401);
});
test('guard allocation changes and admin MFA revocation are rechecked after pre-handlers',async t=>{
 const {db,login,another,studentId}=await fixture(t),guard=await login(GUARD),admin=await login(ADMIN,true),id=await studentId();await guard.post('/api/security/start-duty');
 let armed=true;const hooked:Db={...db,tx:async fn=>{if(armed){armed=false;await db.query("UPDATE student_assignments SET hostel_id='ktm' WHERE student_id=$1 AND effective_to IS NULL",[id]);}return db.tx(fn);}};
 const delayed=await another(hooked),g=new Client(delayed);g.cookie=guard.cookie;assert.equal((await g.post(`/api/security/students/${id}/followup`,{note:'Delayed'})).statusCode,404);
 let revoke=true;const revoked:Db={...db,tx:async fn=>{if(revoke){revoke=false;await db.query('UPDATE admin_mfa SET version=version+1');}return db.tx(fn);}};
 const stale=new Client(await another(revoked));stale.cookie=admin.cookie;assert.equal((await stale.post('/api/admin/calendar',{day:'2026-11-30',collegeDay:true,reason:'Delayed'})).statusCode,403);assert.equal((await db.query('SELECT count(*)::int n FROM calendar_days')).rows[0].n,0);
});

test('gate-key rotation/revocation reject old keys and grants; keys never appear in overview or audits',async t=>{
 const {db,login,activePin,gate}=await fixture(t),admin=await login(ADMIN,true),c=await login(),pin=await activePin();
 const oldTicket=(await c.post('/api/gate/identify',{pin, identifier:'102'},gate)).json().ticket;
 const rotated=await admin.post('/api/admin/gates/anna-gate-1/credential',{action:'rotate',reason:'Replace gate device'});assert.equal(rotated.statusCode,200);const key=rotated.json().pairingKey,h={'x-kiosk-key':key};
 assert.equal((await c.get('/api/gate/status',gate)).statusCode,401);assert.equal((await c.get('/api/gate/status',h)).statusCode,200);
 assert.equal((await c.post('/api/gate/action',{ticket:oldTicket,action:'IN_HOSTEL',clientEventId:'old_epoch_event'},h)).statusCode,401);
 const identity=(await c.post('/api/gate/identify',{pin, identifier:'102'},h)).json();assert.equal((await c.post('/api/gate/action',{ticket:identity.ticket,action:'IN_HOSTEL',clientEventId:'new_epoch_event'},h)).statusCode,200);
 assert.ok(!(await admin.get('/api/admin/overview')).body.includes(key));assert.ok(!JSON.stringify((await db.query('SELECT details FROM audit_log')).rows).includes(key));assert.notEqual((await db.query("SELECT key_hash FROM kiosks WHERE id='anna-gate-1'")).rows[0].key_hash,key);
 assert.equal((await admin.post('/api/admin/gates/anna-gate-1/credential',{action:'revoke',reason:'Lost gate device'})).json().pairingKey,null);assert.equal((await c.get('/api/gate/status',h)).statusCode,401);
});
test('a gate event waiting behind key rotation or PIN revocation cannot commit',async t=>{
 const {db,login,another,activePin,gate,studentId}=await fixture(t),admin=await login(ADMIN,true),c=await login(),pin=await activePin(),id=await studentId();const ticket=(await c.post('/api/gate/identify',{pin, identifier:'102'},gate)).json().ticket;
 let armed=true;const hooked:Db={...db,tx:async fn=>{if(armed){armed=false;await admin.post(`/api/admin/students/${id}/revoke-pin`,{reason:'Lost gate PIN'});}return db.tx(fn);}};
 const delayed=new Client(await another(hooked));assert.equal((await delayed.post('/api/gate/action',{ticket,action:'IN_HOSTEL',clientEventId:'revoked_pin_event'},gate)).statusCode,401);assert.equal((await db.query('SELECT count(*)::int n FROM gate_events')).rows[0].n,0);
 await db.query("UPDATE gate_pins SET status='active' WHERE student_id=$1",[id]);const again=(await c.post('/api/gate/identify',{pin, identifier:'102'},gate)).json().ticket;
 await db.query("UPDATE student_assignments SET hostel_id='ktm' WHERE student_id=$1 AND effective_to IS NULL",[id]);assert.equal((await c.post('/api/gate/action',{ticket:again,action:'IN_HOSTEL',clientEventId:'transferred_event'},gate)).statusCode,404);await db.query("UPDATE student_assignments SET hostel_id='anna' WHERE student_id=$1 AND effective_to IS NULL",[id]);
 let rotate=true;const changed:Db={...db,tx:async fn=>{if(rotate){rotate=false;await admin.post('/api/admin/gates/anna-gate-1/credential',{action:'rotate',reason:'Replace device'});}return db.tx(fn);}};
 const rotated=new Client(await another(changed));assert.equal((await rotated.post('/api/gate/action',{ticket:again,action:'IN_HOSTEL',clientEventId:'revoked_key_event'},gate)).statusCode,401);assert.equal((await db.query('SELECT count(*)::int n FROM gate_events')).rows[0].n,0);
});
test('tampered grants, cross-gate grants and concurrent grant replay cannot forge verification',async t=>{
 const {db,login,activePin,gate,otherGate}=await fixture(t),c=await login(),pin=await activePin(),ticket=(await c.post('/api/gate/identify',{pin, identifier:'102'},gate)).json().ticket;
 assert.equal((await c.post('/api/gate/action',{ticket,action:'IN_HOSTEL',clientEventId:'cross_gate_event'},otherGate)).statusCode,401);
 assert.equal((await c.post('/api/gate/action',{ticket:ticket+'x',action:'IN_HOSTEL',clientEventId:'tampered_event'},gate)).statusCode,401);
 const results=await Promise.all(['same_grant_one','same_grant_two'].map(clientEventId=>c.post('/api/gate/action',{ticket,action:'IN_HOSTEL',clientEventId,queued:true},gate)));
 assert.deepEqual(results.map(r=>r.statusCode).sort(),[200,409]);assert.equal((await db.query('SELECT count(*)::int n FROM gate_events')).rows[0].n,1);
});
