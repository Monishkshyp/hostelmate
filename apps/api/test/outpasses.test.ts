import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {authorizeFixtureAdmin} from './helpers/admin.ts';
import {buildApp} from './helpers/browser.ts';
import fs from 'node:fs/promises';
import path from 'node:path';
import {loadConfig,ROOT} from '../src/config.ts';
import {migrate,openDb,type Db} from '../src/db.ts';
import {seedDemo} from '../src/seed.ts';
import {hmac} from '../src/crypto.ts';
import {createOutpass} from '../src/outpasses.ts';
import {clock as readClock} from '../src/daily.ts';
import {at,dailyRoster,processDaily} from '../src/daily.ts';

const SECRET='outpass-test-only-secret',DAY='2026-11-27';
let db:Db,app:Awaited<ReturnType<typeof buildApp>>,keys:Record<string,string>,admin:Client,guard:Client,other:Client;
const people:Record<string,{client:Client;id:string;pin:string;roll:string}>={};
class Client{
 cookie='';
 async call(method:string,url:string,payload:any={},headers:any={}){
  const r=await app.inject({method:method as any,url,payload:method==='GET'?undefined:payload,headers:{cookie:this.cookie,...headers}});
  if(r.headers['set-cookie'])this.cookie=String(r.headers['set-cookie']).split(';')[0];
  return {status:r.statusCode,body:JSON.parse(r.body)};
 }
 get=(url:string)=>this.call('GET',url);
 post=(url:string,b:any={},h:any={})=>this.call('POST',url,b,h);
}
const ok=(r:any)=>{assert.equal(r.status,200,JSON.stringify(r.body));return r.body};
async function register(email:string){
 const c=new Client();ok(await c.post('/api/auth/otp/request',{email}));
 const mail=(await db.query('SELECT body FROM dev_outbox WHERE to_email=$1 ORDER BY id DESC LIMIT 1',[email])).rows[0].body;
 ok(await c.post('/api/auth/otp/verify',{email,code:mail.match(/code is (\d{6})/)[1]}));
 ok(await c.post('/api/auth/password',{password:'An outpass demo password'}));await authorizeFixtureAdmin(db,SECRET,c.cookie);return c;
}
const clock=async(time:string,day=DAY)=>ok(await admin.post('/api/admin/demo-clock',{instant:`${day}T${time}+05:30`}));
const details=(more:any={})=>({clientId:randomUUID(),day:DAY,timeOut:'17:00',timeIn:'21:00',contactPhone:'0000000000',destination:'Demo town',purpose:'Shopping',companionName:'',companionPhone:'',...more});
const create=async(name:string,more:any={})=>ok(await people[name].client.post('/api/student/outpasses',details(more))).outpass;
const gate=(hostel='anna')=>({'x-kiosk-key':keys[`${hostel}-gate-1`]});
const ident=(name:string)=>people[name].roll;
async function identify(name:string,hostel='anna'){
 return ok(await new Client().post('/api/gate/identify',{pin:people[name].pin,identifier:ident(name)},gate(hostel)));
}
async function movement(name:string,action:string,outpassId:string,hostel='anna',captureOffset=0){
 const who=await identify(name,hostel),payload=JSON.parse(Buffer.from(who.ticket.split('.')[0],'base64url').toString());
 const body={ticket:who.ticket,action,outpassId,clientEventId:randomUUID(),occurredAt:new Date(payload.iat+captureOffset).toISOString()};
 return {response:await new Client().post('/api/gate/action',body,gate(hostel)),body};
}
before(async()=>{
 const cfg=loadConfig({env:'test',secret:SECRET,dataDir:'/tmp/hostelmate-outpass-test'});
 db=await openDb({memory:true,dataDir:cfg.dataDir});await migrate(db);keys=(await seedDemo(db,SECRET)).kioskKeys;app=await buildApp(cfg,db);
 admin=await register('admin@example.com');guard=await register('anna.security@example.com');other=await register('ktm.security@example.com');
 let n=0;for(const name of ['alex','sam','isha','mira','noah','leo','ava','ben']){
  const client=await register(`${name}@example.com`),id=(await db.query('SELECT id FROM students WHERE email=$1',[`${name}@example.com`])).rows[0].id,roll=(await db.query('SELECT roll_no FROM students WHERE email=$1',[`${name}@example.com`])).rows[0].roll_no,pin=String(100001+n++);
  await db.query(`INSERT INTO gate_pins(student_id,pin_hmac,status) VALUES($1,$2,'active')`,[id,hmac(SECRET,'pin',pin)]);people[name]={client,id,pin,roll};
 }
 await guard.post('/api/security/start-duty');await other.post('/api/security/start-duty');await clock('16:00:00');
});
after(async()=>{await app.close();await db.close()});

test('outpass creation is scoped, retry-safe and does not establish departure; cancel keeps history',async()=>{
 const b=details();
 assert.equal((await new Client().post('/api/student/outpasses',b)).status,401);
 assert.equal((await guard.post('/api/student/outpasses',b)).status,403);
 const first=ok(await people.alex.client.post('/api/student/outpasses',{...b,studentId:people.sam.id,hostelId:'ktm'}));
 assert.equal(first.outpass.studentId,people.alex.id);assert.equal(first.outpass.hostelId,'anna');assert.equal(first.outpass.status,'created');
 assert.equal((await db.query('SELECT count(*)::int n FROM gate_events WHERE outpass_id=$1',[first.outpass.id])).rows[0].n,0);
 assert.equal(ok(await people.alex.client.post('/api/student/outpasses',b)).duplicate,true);
 assert.equal((await people.alex.client.post('/api/student/outpasses',{...b,purpose:'Changed'})).body.error,'outpass_conflict');
 assert.equal((await people.alex.client.post('/api/student/outpasses',details())).body.error,'outpass_open');
 assert.equal((await people.sam.client.post(`/api/student/outpasses/${first.outpass.id}/cancel`)).status,404);
 assert.equal((await people.alex.client.post('/api/student/outpasses/not-a-uuid/cancel')).status,400);
 ok(await people.alex.client.post(`/api/student/outpasses/${first.outpass.id}/cancel`));ok(await people.alex.client.post(`/api/student/outpasses/${first.outpass.id}/cancel`));
 assert.equal(ok(await people.alex.client.get('/api/student/outpasses')).items[0].status,'cancelled');
 assert.ok(!ok(await people.sam.client.get('/api/student/outpasses')).items.length);
});

test('invalid fields and impossible or past timing never create a pass',async()=>{
 for(const extra of [{day:'2026-02-30'},{timeOut:'18:75'},{timeIn:'25:00'},{timeOut:'19:31'},{timeIn:'21:01'},{timeOut:'18:00',timeIn:'17:00'},{contactPhone:'x'},{destination:' '},{companionName:'Someone'},{day:'2026-11-26'}])
  assert.equal((await people.alex.client.post('/api/student/outpasses',details(extra))).status,400,JSON.stringify(extra));
 assert.equal((await db.query(`SELECT count(*)::int n FROM outpasses WHERE student_id=$1 AND status='created'`,[people.alex.id])).rows[0].n,0);
});

test('verified outpass departure replaces an earlier daily return; its on-time return after 8:30 closes follow-up',async()=>{
 const pass=await create('sam',{timeOut:'18:00'});
 await db.query(`INSERT INTO gate_events(client_event_id,kiosk_id,hostel_id,student_id,action,occurred_at) VALUES($1,'anna-gate-1','anna',$2,'IN_HOSTEL',$3)`,[randomUUID(),people.sam.id,at(DAY,'17:00').toISOString()]);
 await clock('17:59:00');assert.equal((await movement('sam','OUTPASS_DEPARTURE',pass.id)).response.body.error,'outpass_window');
 await clock('18:00:00');const departed=ok((await movement('sam','OUTPASS_DEPARTURE',pass.id,'anna',500)).response);assert.equal(departed.event.occurredAt,at(DAY,'18:00').toISOString());
 await clock('20:30:00');let row=(await dailyRoster(db,at(DAY,'20:30'),undefined,people.sam.id)).roster[0];
 assert.equal(row.evening,'outpass');assert.equal(row.needsEveningFollowup,false);assert.equal(row.returnAt,null);
 const who=await identify('sam');assert.equal((await new Client().post('/api/gate/action',{ticket:who.ticket,action:'IN_HOSTEL',clientEventId:randomUUID()},gate())).body.error,'outpass_active');
 assert.equal((await people.sam.client.post(`/api/student/outpasses/${pass.id}/cancel`)).status,409);
 await clock('20:50:00');const returned=ok((await movement('sam','OUTPASS_RETURN',pass.id)).response);assert.equal(returned.event.flags.lateReturn,undefined);
 row=(await dailyRoster(db,at(DAY,'20:50'),undefined,people.sam.id)).roster[0];assert.equal(row.evening,'returned');assert.equal(row.morning,'not_verified');assert.equal(row.departureAt,null);
 const dashboard=ok(await guard.get('/api/security/dashboard'));
 assert.equal(dashboard.outpassCheckins.length,1);assert.ok(dashboard.outpassCheckins.every((e:any)=>e.action==='OUTPASS_RETURN'));
 assert.equal(ok(await other.get('/api/security/dashboard')).outpassCheckins.length,0);
 assert.ok(!ok(await other.get('/api/security/dashboard')).outpasses.some((p:any)=>p.id===pass.id));
});

test('7:30 PM departure and 9 PM return boundaries are inclusive; departure after cutoff is denied',async()=>{
 await clock('19:00:00');const p=await create('isha',{timeOut:'19:30'}),late=await create('mira',{timeOut:'19:30'});
 await clock('19:30:00');ok((await movement('isha','OUTPASS_DEPARTURE',p.id)).response);
 await clock('19:30:01');assert.equal((await movement('mira','OUTPASS_DEPARTURE',late.id)).response.body.error,'outpass_changed'); // Identification no longer offers the expired unused pass.
 assert.equal((await db.query('SELECT status FROM outpasses WHERE id=$1',[late.id])).rows[0].status,'created');
 await clock('21:00:00');assert.equal(ok((await movement('isha','OUTPASS_RETURN',p.id)).response).event.flags.lateReturn,undefined);
});

test('overdue outpasses have separate scoped follow-up; late returns persist once and close overdue notices',async()=>{
 await clock('17:00:00');const p=await create('noah',{timeIn:'20:00'});ok((await movement('noah','OUTPASS_DEPARTURE',p.id)).response);
 await clock('20:01:00');await processDaily(db,at(DAY,'20:01'));
 const row=(await dailyRoster(db,at(DAY,'20:30'),undefined,people.noah.id)).roster[0];assert.equal(row.needsOutpassFollowup,true);assert.equal(row.needsEveningFollowup,false);
 assert.ok(ok(await guard.get('/api/notifications')).items.some((n:any)=>n.kind==='outpass_overdue'));
 assert.ok(!ok(await other.get('/api/notifications')).items.some((n:any)=>n.kind==='outpass_overdue'));
 await clock('22:00:00');const {response,body}=await movement('noah','OUTPASS_RETURN',p.id),r=ok(response);assert.equal(r.event.flags.lateReturn,true);
 assert.equal(ok(await new Client().post('/api/gate/action',body,gate())).duplicate,true);
 assert.equal((await new Client().post('/api/gate/action',{...body,clientEventId:randomUUID()},gate())).body.error,'identification_used');
 assert.equal((await new Client().post('/api/gate/action',{...body,outpassId:randomUUID()},gate())).body.error,'outpass_changed');
 assert.equal((await db.query('SELECT count(*)::int n FROM gate_events WHERE outpass_id=$1 AND action=$2',[p.id,'OUTPASS_RETURN'])).rows[0].n,1);
 assert.equal((await db.query(`SELECT count(*)::int n FROM notifications WHERE dedupe_key LIKE $1 AND resolved_at IS NULL`,[`outpass:${p.id}:overdue:%`])).rows[0].n,0);
 assert.equal(ok(await people.noah.client.get('/api/student/outpasses')).items[0].late,true);
 assert.equal((await dailyRoster(db,at(DAY,'22:00'),undefined,people.noah.id)).roster[0].evening,'returned_late');
});

test('two concurrent identifications cannot create two departures; a forged or wrong-hostel grant is rejected',async()=>{
 await clock('17:00:00');const p=await create('leo'),one=await identify('leo'),two=await identify('leo');
 const call=(ticket:string)=>new Client().post('/api/gate/action',{ticket,action:'OUTPASS_DEPARTURE',outpassId:p.id,clientEventId:randomUUID()},gate());
 const results=await Promise.all([call(one.ticket),call(two.ticket)]);assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
 assert.equal((await db.query('SELECT count(*)::int n FROM gate_events WHERE outpass_id=$1',[p.id])).rows[0].n,1);
 assert.equal((await new Client().post('/api/gate/identify',{pin:people.leo.pin,identifier:people.leo.roll},gate('ktm'))).status,401);
 const changed=one.ticket.split('.');const payload=JSON.parse(Buffer.from(changed[0],'base64url').toString());payload.outpassId=randomUUID();
 assert.equal((await call(Buffer.from(JSON.stringify(payload)).toString('base64url')+'.'+changed[1])).status,401);
 // A return the following day still records entry and is late; no cutoff blocks return.
 await clock('00:30:00','2026-11-28');assert.equal(ok((await movement('leo','OUTPASS_RETURN',p.id)).response).event.flags.lateReturn,true);
});

test('queued departure uses the signed capture time, not the later upload time; cancelled passes cannot depart',async()=>{
 await clock('19:00:00');const old=ok(await people.mira.client.get('/api/student/outpasses')).items.find((p:any)=>p.status==='created');ok(await people.mira.client.post(`/api/student/outpasses/${old.id}/cancel`));
 const p=await create('mira',{timeOut:'19:00'}),who=await identify('mira'),payload=JSON.parse(Buffer.from(who.ticket.split('.')[0],'base64url').toString());
 payload.iat=Date.now()-600_000;payload.exp=payload.iat+60_000;payload.businessAt=+at(DAY,'19:29');payload.businessFrozen=false;
 const encoded=Buffer.from(JSON.stringify(payload)).toString('base64url'),ticket=encoded+'.'+hmac(SECRET,'ticket',encoded);
 await clock('20:00:00');const b={ticket,action:'OUTPASS_DEPARTURE',outpassId:p.id,clientEventId:randomUUID(),occurredAt:new Date(payload.iat+1000).toISOString(),queued:true};
 const r=ok(await new Client().post('/api/gate/action',b,gate()));assert.equal(r.event.occurredAt,new Date(+at(DAY,'19:29')+1000).toISOString());assert.equal(r.event.flags.offlineQueued,true);
 assert.equal(ok(await new Client().post('/api/gate/action',b,gate())).duplicate,true);
 await clock('16:00:00');const cancelled=await create('alex'),grant=await identify('alex');ok(await people.alex.client.post(`/api/student/outpasses/${cancelled.id}/cancel`));
 await clock('17:00:00');assert.equal((await new Client().post('/api/gate/action',{ticket:grant.ticket,action:'OUTPASS_DEPARTURE',outpassId:cancelled.id,clientEventId:randomUUID()},gate())).body.error,'outpass_state');
});

test('expired unused passes cannot depart and no longer prevent a fresh pass',async()=>{
 await clock('16:00:00');const p=await create('ava',{timeOut:'16:00',timeIn:'17:00'});await clock('18:00:00');
 assert.equal(ok(await people.ava.client.get('/api/student/outpasses')).items[0].status,'expired');assert.equal((await identify('ava','ktm')).outpass,null);
 const next=await create('ava',{timeOut:'18:00'});assert.notEqual(next.id,p.id);
 const row=(await dailyRoster(db,at(DAY,'20:30'),undefined,people.ava.id)).roster[0];assert.equal(row.evening,'not_verified');assert.equal(row.needsEveningFollowup,true);
});


test('an old queued departure cannot overwrite a later gate movement',async()=>{
 await clock('17:00:00');const p=await create('alex'),who=await identify('alex'),payload=JSON.parse(Buffer.from(who.ticket.split('.')[0],'base64url').toString());
 payload.iat=Date.now()-600_000;payload.exp=payload.iat+60_000;payload.businessFrozen=false;
 const encoded=Buffer.from(JSON.stringify(payload)).toString('base64url'),ticket=encoded+'.'+hmac(SECRET,'ticket',encoded);
 await db.query(`INSERT INTO gate_events(client_event_id,kiosk_id,hostel_id,student_id,action,occurred_at) VALUES($1,'anna-gate-1','anna',$2,'IN_HOSTEL',$3)`,[randomUUID(),people.alex.id,at(DAY,'18:00').toISOString()]);
 await clock('19:00:00');
 const r=await new Client().post('/api/gate/action',{ticket,action:'OUTPASS_DEPARTURE',outpassId:p.id,clientEventId:randomUUID(),occurredAt:new Date(payload.iat+1000).toISOString(),queued:true},gate());
 assert.equal(r.body.error,'outpass_chronology');assert.equal((await db.query('SELECT status FROM outpasses WHERE id=$1',[p.id])).rows[0].status,'created');
 assert.equal((await db.query('SELECT count(*)::int n FROM gate_events WHERE outpass_id=$1',[p.id])).rows[0].n,0);
});


test('upgrading a staging-shaped database (001-003 and 005-011, without 004) preserves its existing immutable gate records',async()=>{
 const legacy=await openDb({memory:true,dataDir:'/tmp/hostelmate-legacy-upgrade-test'});
 try{
  await legacy.exec('CREATE TABLE schema_migrations(name text PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())');
  for(const name of (await fs.readdir(path.join(ROOT,'database/migrations'))).filter(n=>n.endsWith('.sql')&&n!=='004_outpasses.sql').sort()){
   await legacy.exec(await fs.readFile(path.join(ROOT,'database/migrations',name),'utf8'));
   await legacy.query('INSERT INTO schema_migrations(name) VALUES($1)',[name]);
  }
  await seedDemo(legacy,SECRET);const id=(await legacy.query("SELECT id FROM students WHERE email='alex@example.com'")).rows[0].id;
  const event=(await legacy.query(`INSERT INTO gate_events(client_event_id,kiosk_id,hostel_id,student_id,action,occurred_at) VALUES('legacy-return','anna-gate-1','anna',$1,'IN_HOSTEL',now()) RETURNING id`,[id])).rows[0];
  assert.deepEqual(await migrate(legacy),['004_outpasses.sql']);
  const retained=(await legacy.query('SELECT action,outpass_id FROM gate_events WHERE id=$1',[event.id])).rows[0];assert.equal(retained.action,'IN_HOSTEL');assert.equal(retained.outpass_id,null);
  await assert.rejects(legacy.query("UPDATE gate_events SET action='OUT_COLLEGE' WHERE id=$1",[event.id]),/append-only/);
 }finally{await legacy.close()}
});




test('a round trip with the demo clock still frozen closes the return verification',async()=>{
 await clock('17:00:00');const p=await create('ben');
 ok((await movement('ben','OUTPASS_DEPARTURE',p.id,'ktm')).response);
 ok((await movement('ben','OUTPASS_RETURN',p.id,'ktm')).response);
 const row=(await dailyRoster(db,at(DAY,'17:00'),undefined,people.ben.id)).roster[0];
 assert.equal(row.evening,'returned');assert.equal(row.returnAt,at(DAY,'17:00').toISOString());assert.equal(row.outpass,null);
});

test('unused passes expire after the departure cutoff; new same-day requests explain closure and future bookings work',async()=>{
 await clock('19:30:00');const body=details({timeOut:'19:30'}),p=ok(await people.ben.client.post('/api/student/outpasses',body)).outpass;
 await clock('19:30:01');
 const expired=ok(await people.ben.client.get('/api/student/outpasses')).items.find((r:any)=>r.id===p.id);assert.equal(expired.status,'expired');
 assert.equal((await identify('ben','ktm')).outpass,null);
 const denied=await people.ben.client.post('/api/student/outpasses',details());assert.equal(denied.status,400);assert.equal(denied.body.error,'departure_closed');assert.match(denied.body.message,/7:30 PM/);
 assert.equal(ok(await people.ben.client.post('/api/student/outpasses',body)).duplicate,true); // Lost-response retry is still safe after closure.
 const future=await create('ben',{day:'2026-11-28'});assert.equal(future.status,'created');assert.equal((await db.query('SELECT status FROM outpasses WHERE id=$1',[p.id])).rows[0].status,'expired');
 assert.equal((await db.query('SELECT count(*)::int n FROM gate_events WHERE outpass_id=$1',[p.id])).rows[0].n,0);
});

test('new backdated departures are rejected at creation, including stale request clocks; existing retries still succeed',async()=>{
 const day='2026-11-28';await clock('15:17:00',day);
 const body=details({day,timeOut:'15:14'}),before=(await db.query('SELECT count(*)::int n FROM outpasses')).rows[0].n;
 const denied=await people.isha.client.post('/api/student/outpasses',body);assert.equal(denied.status,400);assert.equal(denied.body.error,'departure_past');assert.match(denied.body.message,/already passed/);
 assert.equal((await db.query('SELECT count(*)::int n FROM outpasses')).rows[0].n,before);
 const account=(await db.query("SELECT id FROM accounts WHERE email='isha@example.com'")).rows[0].id;
 await assert.rejects(createOutpass(db,people.isha.id,account,body,at(day,'15:13'),q=>readClock(q)),(e:any)=>e.code==='departure_past');
 const valid=details({day,timeOut:'15:18'}),created=ok(await people.isha.client.post('/api/student/outpasses',valid));
 await clock('15:19:00',day);const retry=ok(await people.isha.client.post('/api/student/outpasses',valid));assert.equal(retry.duplicate,true);assert.equal(retry.outpass.id,created.outpass.id);
 ok(await people.isha.client.post(`/api/student/outpasses/${created.outpass.id}/cancel`));
 const tomorrow=await create('isha',{day:'2026-11-29',timeOut:'15:14'});ok(await people.isha.client.post(`/api/student/outpasses/${tomorrow.id}/cancel`));
});

test('upgrading a staging-shaped database (through 012) keeps existing mess announcements as originals',async()=>{
 const legacy=await openDb({memory:true,dataDir:'/tmp/hostelmate-legacy-mess-upgrade-test'});
 try{
  await legacy.exec('CREATE TABLE schema_migrations(name text PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())');
  for(const name of (await fs.readdir(path.join(ROOT,'database/migrations'))).filter(n=>n.endsWith('.sql')&&n<'013').sort()){
   await legacy.exec(await fs.readFile(path.join(ROOT,'database/migrations',name),'utf8'));
   await legacy.query('INSERT INTO schema_migrations(name) VALUES($1)',[name]);
  }
  await legacy.query("INSERT INTO hostels(id,name,has_mess_scope) VALUES('anna','Anna Residency',true)");   // a through-012 database has no transport role yet
  const acct=(await legacy.query("INSERT INTO accounts(email,role,hostel_id,email_verified_at) VALUES('legacy.mess@example.com','mess','anna',now()) RETURNING id")).rows[0].id;
  await legacy.query("INSERT INTO mess_announcements(hostel_id,meal,client_id,created_at,created_by) VALUES('anna','lunch','legacy-mess-0001',now(),$1)",[acct]);
  assert.deepEqual(await migrate(legacy),['013_mess_corrections.sql','014_transport.sql','015_push.sql']);
  const row=(await legacy.query("SELECT kind,corrects_id FROM mess_announcements WHERE client_id='legacy-mess-0001'")).rows[0];assert.equal(row.kind,'announce');assert.equal(row.corrects_id,null);
 }finally{await legacy.close()}
});
