import {authorizeFixtureAdmin} from './helpers/admin.ts';
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {loadConfig} from '../src/config.ts';
import {openDb,migrate,type Db} from '../src/db.ts';
import {seedDemo} from '../src/seed.ts';
import {buildApp} from './helpers/browser.ts';
import {hmac} from '../src/crypto.ts';
import {at,dailyRoster,processDaily,validDay} from '../src/daily.ts';
let db:Db,app:Awaited<ReturnType<typeof buildApp>>,keys:Record<string,string>,alex:string,sam:string,guard:Client,student:Client,admin:Client,other:Client,mess:Client;
const PW='a separate demo password';
class Client{cookie='';async call(method:string,url:string,payload:any={},headers:any={}){const r=await app.inject({method:method as any,url,payload:method==='GET'?undefined:payload,headers:{cookie:this.cookie,...headers}});if(r.headers['set-cookie'])this.cookie=String(r.headers['set-cookie']).split(';')[0];return {status:r.statusCode,body:JSON.parse(r.body)}}get=(u:string)=>this.call('GET',u);post=(u:string,b:any={},h:any={})=>this.call('POST',u,b,h);}
async function register(email:string){const c=new Client();await c.post('/api/auth/otp/request',{email});const mail=(await db.query('SELECT body FROM dev_outbox WHERE to_email=$1 ORDER BY id DESC LIMIT 1',[email])).rows[0].body;assert.equal((await c.post('/api/auth/otp/verify',{email,code:mail.match(/code is (\d{6})/)[1]})).status,200);assert.equal((await c.post('/api/auth/password',{password:PW})).status,200);await authorizeFixtureAdmin(db,'daily-test-secret',c.cookie);return c;}
const setTime=async(t:string)=>{assert.equal((await admin.post('/api/admin/demo-clock',{instant:`2026-11-27T${t}:00+05:30`})).status,200)};
async function event(id:string,action:string,time:string,flags={}){await db.query(`INSERT INTO gate_events(client_event_id,kiosk_id,hostel_id,student_id,assigned_hostel_id,action,occurred_at,flags) VALUES($1,'anna-gate-1','anna',$2,'anna',$3,$4,$5)`,[randomUUID(),id,action,at('2026-11-27',time).toISOString(),JSON.stringify(flags)]);}
before(async()=>{const cfg=loadConfig({env:'test',secret:'daily-test-secret',dataDir:'/tmp/hostelmate-test'});db=await openDb({memory:true,dataDir:cfg.dataDir});await migrate(db);keys=(await seedDemo(db,cfg.secret)).kioskKeys;app=await buildApp(cfg,db);student=await register('alex@example.com');guard=await register('anna.security@example.com');other=await register('ktm.security@example.com');admin=await register('admin@example.com');mess=await register('anna.mess@example.com');await guard.post('/api/security/start-duty');await other.post('/api/security/start-duty');alex=(await db.query("SELECT id FROM students WHERE email='alex@example.com'")).rows[0].id;sam=(await db.query("SELECT id FROM students WHERE email='sam@example.com'")).rows[0].id;});
after(async()=>{await app.close();await db.close()});

test('7:45 reminder deduplication, persisted snooze and hard 8:15 deadline',async()=>{
 await setTime('07:44');assert.equal((await student.get('/api/notifications')).body.items.length,0);
 await setTime('07:45');const n=(await student.get('/api/notifications')).body.items[0];assert.ok(n);
 const snooze=await student.post(`/api/notifications/${n.id}/snooze`);assert.equal(snooze.body.snoozedUntil,at('2026-11-27','07:55').toISOString());assert.equal((await student.get('/api/notifications')).body.items[0].visible,false);
 await setTime('07:56');assert.equal((await student.get('/api/notifications')).body.items[0].visible,true);
 await setTime('08:10');assert.equal((await student.post(`/api/notifications/${n.id}/snooze`)).body.snoozedUntil,at('2026-11-27','08:15').toISOString());
 await processDaily(db,at('2026-11-27','08:10'));assert.equal((await db.query("SELECT count(*)::int n FROM notifications WHERE student_id=$1 AND kind='morning_reminder'",[alex])).rows[0].n,1);
 await setTime('08:15');assert.equal((await student.post(`/api/notifications/${n.id}/snooze`)).status,409);assert.equal((await other.post(`/api/notifications/${n.id}/read`)).status,404);
});

test('8:30 follow-up and staying-back declaration are distinct from absence and approved leave',async()=>{
 await setTime('08:15');let d=(await guard.get('/api/security/dashboard')).body.daily;assert.equal(d.roster.find((r:any)=>r.id===alex).needsMorningFollowup,false);
 await setTime('08:30');assert.equal((await student.post('/api/student/declaration',{reason:'Not attending college today'})).body.timely,true);
 d=(await guard.get('/api/security/dashboard')).body.daily;const r=d.roster.find((r:any)=>r.id===alex);assert.equal(r.morning,'staying_back');assert.equal(r.evening,'not_verified');assert.equal(r.needsMorningFollowup,false);assert.equal(d.roster.find((s:any)=>s.id===sam).needsMorningFollowup,true);
 const sid=(await db.query("SELECT id FROM students WHERE email='ava@example.com'")).rows[0].id;assert.equal((await guard.post(`/api/security/students/${sid}/followup`,{note:'Called'})).status,404);
});

test('late reports remain unverified; evening return cannot fabricate a morning departure',async()=>{
 const late=await register('sam@example.com');await setTime('08:31');assert.equal((await late.post('/api/student/declaration',{reason:'Forgot to notify'})).body.timely,false);
 let r=(await dailyRoster(db,at('2026-11-27','08:31'),undefined,sam)).roster[0];assert.equal(r.morning,'not_verified');
 await event(sam,'IN_HOSTEL','20:20');r=(await dailyRoster(db,at('2026-11-27','20:30'),undefined,sam)).roster[0];assert.equal(r.morning,'not_verified');assert.equal(r.departureAt,null);assert.equal(r.evening,'returned');assert.equal(r.needsMorningFollowup,false);
});

test('evening follow-up, contact notes, and hostel-scoped approved paper leave',async()=>{
 await setTime('19:45');assert.ok((await student.get('/api/notifications')).body.items.some((n:any)=>n.kind==='evening_reminder'));
 await setTime('20:30');let r=(await guard.get('/api/security/dashboard')).body.daily.roster.find((s:any)=>s.id===alex);assert.equal(r.needsEveningFollowup,true);
 await guard.post(`/api/security/students/${alex}/followup`,{note:'Called; student will visit gate'});r=(await guard.get('/api/security/dashboard')).body.daily.roster.find((s:any)=>s.id===alex);assert.equal(r.evening,'not_verified');
 const leave={startsOn:'2026-11-27',endsOn:'2026-11-28',reference:'FORM-DEMO-1',paperChecked:true};assert.equal((await other.post(`/api/security/students/${alex}/approved-leave`,leave)).status,404);assert.equal((await guard.post(`/api/security/students/${alex}/approved-leave`,leave)).status,200);
 r=(await guard.get('/api/security/dashboard')).body.daily.roster.find((s:any)=>s.id===alex);assert.equal(r.onLeave,true);assert.equal(r.needsEveningFollowup,false);
});

test('calendar holiday suppresses morning only; questionable clock events cannot close verification',async()=>{
 assert.equal(validDay('2026-02-30'),false);assert.equal((await admin.post('/api/admin/calendar',{day:'2026-11-30',collegeDay:false,reason:'Holiday'})).status,200);
 const d=await dailyRoster(db,at('2026-11-30','21:00'));assert.equal(d.collegeDay,false);assert.ok(d.roster.every(r=>!r.needsMorningFollowup));assert.ok(d.roster.some(r=>r.needsEveningFollowup));
 const mira=(await db.query("SELECT id FROM students WHERE email='mira@example.com'")).rows[0].id;await event(mira,'IN_HOSTEL','20:00',{reviewRequired:true});assert.equal((await dailyRoster(db,at('2026-11-27','20:30'),undefined,mira)).roster[0].evening,'not_verified');
});

test('mess notices persist, deduplicate and stay within hostel; parcels need no photo or vendor',async()=>{
 await setTime('12:30');const id='mess_demo_001';const out=await mess.post('/api/mess/announce',{meal:'lunch',clientId:id});assert.equal(out.status,200);assert.equal(out.body.recipients,6);assert.equal((await mess.post('/api/mess/announce',{meal:'lunch',clientId:id})).body.duplicate,true);
 assert.equal((await mess.post('/api/mess/announce',{meal:'dinner',clientId:id})).status,409);assert.equal((await mess.post('/api/mess/announce',{meal:'lunch',clientId:'mess_demo_002'})).body.error,'confirm_again');
 const notices=(await db.query("SELECT sa.hostel_id FROM notifications n JOIN student_assignments sa ON sa.student_id=n.student_id WHERE n.kind='mess'")).rows;assert.equal(notices.length,6);assert.ok(notices.every(n=>n.hostel_id==='anna'));assert.equal((await student.post('/api/mess/announce',{meal:'lunch',clientId:'intruder123'})).status,403);
 await guard.post(`/api/security/students/${alex}/parcel`,{clientId:'parcel_001'});await guard.post(`/api/security/students/${alex}/parcel`,{clientId:'parcel_001'});assert.equal((await db.query("SELECT count(*)::int n FROM notifications WHERE kind='parcel' AND student_id=$1",[alex])).rows[0].n,1);
});

test('guard-issued setup is hostel-bound and single-use; queued events deduplicate and reject conflicting replay',async()=>{
 const gate={'x-kiosk-key':keys['anna-gate-1']},wrong={'x-kiosk-key':keys['ktm-gate-1']};
 assert.equal((await student.post(`/api/security/students/${alex}/setup-code`,{identityChecked:true})).status,403);assert.equal((await guard.post(`/api/security/students/${alex}/setup-code`,{identityChecked:false})).status,400);assert.equal((await other.post(`/api/security/students/${alex}/setup-code`,{identityChecked:true})).status,404);
 const issued=await guard.post(`/api/security/students/${alex}/setup-code`,{identityChecked:true});assert.equal(issued.status,200);assert.equal((await student.post('/api/gate/enrol',{code:issued.body.code},wrong)).status,400);
 const enrol=await student.post('/api/gate/enrol',{code:issued.body.code},gate);assert.equal(enrol.status,200);assert.equal((await student.post('/api/gate/enrol',{code:issued.body.code},gate)).status,400);assert.equal((await student.post('/api/gate/setup/complete',{ticket:enrol.body.ticket},gate)).status,200);
 const pin=(await db.query("SELECT body FROM dev_outbox WHERE to_email='alex@example.com' ORDER BY id DESC LIMIT 1")).rows[0].body.match(/PIN is (\d{6})/)[1];const identify=await student.post('/api/gate/identify',{pin, identifier:'102'},gate);assert.equal(identify.body.mode,'action');
 const body={ticket:identify.body.ticket,action:'OUT_COLLEGE',clientEventId:'offline_capture_001',occurredAt:new Date().toISOString(),queued:true};assert.equal((await student.post('/api/gate/action',body,gate)).status,200);assert.equal((await student.post('/api/gate/action',body,gate)).body.duplicate,true);assert.equal((await student.post('/api/gate/action',{...body,action:'IN_HOSTEL'},gate)).body.error,'event_conflict');assert.equal((await student.post('/api/gate/action',{...body,clientEventId:'future_event_001',occurredAt:new Date(Date.now()+3600_000).toISOString()},gate)).status,401);assert.equal((await new Client().post('/api/gate/action',body)).status,401);assert.equal((await student.post('/api/gate/action',{...body,clientEventId:'replayed_new_id_001'},gate)).body.error,'identification_used');
});

test('delayed upload keeps capture time and is accepted once after the short identification window',async()=>{
 const gate={'x-kiosk-key':keys['anna-gate-1']};
 const pin=(await db.query("SELECT body FROM dev_outbox WHERE to_email='alex@example.com' ORDER BY id DESC LIMIT 1")).rows[0].body.match(/PIN is (\d{6})/)[1];
 const identified=(await student.post('/api/gate/identify',{pin, identifier:'102'},gate)).body;
 // Simulate a server-signed identification minted ten minutes earlier, without a ten-minute test sleep.
 const payload=JSON.parse(Buffer.from(identified.ticket.split('.')[0],'base64url').toString());payload.iat=Date.now()-600_000;payload.exp=payload.iat+60_000;
 const encoded=Buffer.from(JSON.stringify(payload)).toString('base64url'),ticket=encoded+'.'+hmac('daily-test-secret','ticket',encoded);
 const r=await student.post('/api/gate/action',{ticket,action:'IN_HOSTEL',clientEventId:'delayed_return_001',occurredAt:new Date(payload.iat+1000).toISOString(),queued:true},gate);
 assert.equal(r.status,200);assert.equal(r.body.event.flags.offlineQueued,true);assert.ok(r.body.event.flags.uploadDelaySeconds>=598);assert.equal(r.body.event.flags.clockSkewSeconds,undefined);assert.equal(r.body.event.flags.reviewRequired,undefined);
});

test('cross-origin mutations denied and old duty phone cannot write',async()=>{
 assert.equal((await guard.post('/api/security/start-duty',{}, {origin:'https://evil.example'})).status,403);const second=new Client();await second.post('/api/auth/login',{email:'anna.security@example.com',password:PW});await second.post('/api/security/start-duty');assert.equal((await guard.post(`/api/security/students/${alex}/followup`,{note:'Old phone'})).status,401);
});
