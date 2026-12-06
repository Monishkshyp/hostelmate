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
import {bus,type LiveEvent} from '../src/bus.ts';

const MASTER='transport-test-only-master',PW='Fictional transport password 2026';
const ALEX='alex@example.com',SAM='sam@example.com',AVA='ava@example.com',ANNA_GUARD='anna.security@example.com',KTM_GUARD='ktm.security@example.com',ANNA_MESS='anna.mess@example.com',BUS='transport@example.com';
const cfg=loadConfig({env:'test',secret:MASTER,dataDir:'/tmp/hostelmate-transport-unused'});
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
  adminDb=await openDb({databaseUrl:process.env.TEST_POSTGRES_URL,dataDir:cfg.dataDir});schema='transport_'+crypto.randomUUID().replaceAll('-','');await adminDb.exec(`CREATE SCHEMA ${schema}`);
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

const DAY='2026-12-07';
const setClock=(db:Db,iso:string)=>db.query('INSERT INTO demo_clock(singleton,instant) VALUES(true,$1) ON CONFLICT(singleton) DO UPDATE SET instant=EXCLUDED.instant',[iso]);
const MORNING='2026-12-07T09:00:00+05:30';

test('transport routes reject anonymous callers and wrong roles',async t=>{
 const {login,onDuty,app}=await setup(t);const alex=await login(ALEX),guard=await onDuty(ANNA_GUARD),mess=await login(ANNA_MESS),anon=new Client(app),bus=await login(BUS);
 const id=crypto.randomUUID();
 const student:[string,string][]=[['GET','/api/transport/mine'],['POST','/api/transport/book'],['POST','/api/transport/cancel']];
 const staff:[string,string][]=[['GET','/api/transport/board'],['POST',`/api/transport/trips/${id}/confirm`],['POST',`/api/transport/trips/${id}/cancel`],['POST',`/api/transport/trips/${id}/depart`],['POST',`/api/transport/trips/${id}/arrive`],['POST',`/api/transport/trips/${id}/delay`],['POST',`/api/transport/trips/${id}/limits`],['POST',`/api/transport/requests/${id}/remove`]];
 for(const [m,u] of [...student,...staff]){
  assert.equal((await anon.call(m,u,m==='POST'?{}:undefined)).statusCode,401,'anonymous '+u);
  assert.equal((await mess.call(m,u,m==='POST'?{}:undefined)).statusCode,403,'mess '+u);
  assert.equal((await guard.call(m,u,m==='POST'?{}:undefined)).statusCode,403,'guard '+u);
 }
 for(const [m,u] of student)assert.equal((await bus.call(m,u,m==='POST'?{}:undefined)).statusCode,403,'in-charge on student route '+u);
 for(const [m,u] of staff)assert.equal((await alex.call(m,u,m==='POST'?{}:undefined)).statusCode,403,'student on staff route '+u);
});

test('student reserves, switches and cancels; the drop is always their own hostel',async t=>{
 const {login,db}=await setup(t);await setClock(db,MORNING);const alex=await login(ALEX);
 const view=async()=>(await alex.get('/api/transport/mine')).json();
 let v=await view();assert.equal(v.days[0].date,DAY);assert.equal(v.days[0].label,'Today');assert.equal(v.days[1].label,'Tomorrow');
 const [regular,extra]=v.days[0].trips;assert.equal(regular.kind,'regular');assert.equal(regular.status,'confirmed');assert.equal(extra.status,'open');
 assert.equal((await alex.post('/api/transport/book',{tripId:regular.id})).statusCode,200);
 v=await view();assert.equal(v.hostel,'Anna Residency');assert.equal(v.days[0].trips[0].mine.hostel,'Anna Residency');
 assert.equal((await alex.post('/api/transport/book',{tripId:regular.id})).json().error,'already_booked');assert.equal(v.days[0].trips[0].booked,1);
 // One seat per day: booking another bus moves the seat.
 assert.equal((await alex.post('/api/transport/book',{tripId:extra.id})).statusCode,200);
 v=await view();assert.equal(v.days[0].trips[0].mine,null);assert.equal(v.days[0].trips[0].booked,0);assert.equal(v.days[0].trips[1].mine.hostel,'Anna Residency');
 assert.equal((await db.query(`SELECT count(*)::int n FROM bus_requests WHERE status='booked'`)).rows[0].n,1);
 assert.equal((await alex.post('/api/transport/cancel',{tripId:extra.id})).statusCode,200);
 assert.equal((await alex.post('/api/transport/cancel',{tripId:extra.id})).statusCode,404);
 // Tomorrow is allowed; the day after is not even listed.
 const tomorrow=v.days[1].trips[0];assert.equal((await alex.post('/api/transport/book',{tripId:tomorrow.id})).statusCode,200);
});

test('booking closes 20 minutes before departure and when the bus is full or closed',async t=>{
 const {login,db}=await setup(t);await setClock(db,MORNING);const alex=await login(ALEX),sam=await login(SAM),ava=await login(AVA);
 const trips=(await alex.get('/api/transport/mine')).json().days[0].trips,regular=trips[0],extra=trips[1];
 await db.query('UPDATE bus_trips SET capacity=1 WHERE id=$1',[extra.id]);
 assert.equal((await alex.post('/api/transport/book',{tripId:extra.id})).statusCode,200);
 const full=await sam.post('/api/transport/book',{tripId:extra.id});assert.equal(full.statusCode,409);assert.equal(full.json().error,'full');
 // 3:41 PM is inside the 20-minute cutoff for the 4 PM bus.
 await setClock(db,'2026-12-07T15:41:00+05:30');
 const late=await ava.post('/api/transport/book',{tripId:regular.id});assert.equal(late.statusCode,409);assert.equal(late.json().error,'cutoff');
 await setClock(db,'2026-12-07T15:39:00+05:30');
 assert.equal((await ava.post('/api/transport/book',{tripId:regular.id})).statusCode,200);
 await setClock(db,'2026-12-07T15:45:00+05:30');
 const locked=await ava.post('/api/transport/cancel',{tripId:regular.id});assert.equal(locked.statusCode,409);assert.equal(locked.json().error,'cutoff');
});

test('in-charge sees counts per hostel and rider lists; confirming, delaying and cancelling notify riders',async t=>{
 const {login,db}=await setup(t);await setClock(db,MORNING);const alex=await login(ALEX),sam=await login(SAM),bus=await login(BUS);
 const extra=(await alex.get('/api/transport/mine')).json().days[0].trips[1];
 const ava=await login(AVA);
 await alex.post('/api/transport/book',{tripId:extra.id});await sam.post('/api/transport/book',{tripId:extra.id});
 let b=(await bus.get('/api/transport/board')).json();const t1=b.days[0].trips[1];
 assert.equal(t1.count,2);assert.equal(t1.enough,false);
 const per=(x:any)=>Object.fromEntries(x.byHostel.map((h:any)=>[h.hostelId,h.count]));assert.deepEqual(per(t1),{anna:2,ktm:0});assert.equal(t1.riders.length,2);assert.ok(t1.riders.every((r:any)=>r.hostelId==='anna'&&r.name));
 // A new booking raises the count for that trip and hostel straight away.
 await ava.post('/api/transport/book',{tripId:extra.id});
 b=(await bus.get('/api/transport/board')).json();assert.equal(b.days[0].trips[1].count,3);assert.deepEqual(per(b.days[0].trips[1]),{anna:2,ktm:1});
 assert.deepEqual(b.hostels.map((h:any)=>h.id).sort(),['anna','ktm']);
 const notices=async(email:string)=>(await db.query(`SELECT title,body FROM notifications n JOIN students s ON s.id=n.student_id WHERE s.email=$1 AND n.kind='transport' ORDER BY n.created_at,n.title`,[email])).rows;
 assert.equal((await bus.post(`/api/transport/trips/${extra.id}/depart`)).statusCode,409);   // must be confirmed first
 assert.equal((await bus.post(`/api/transport/trips/${extra.id}/confirm`)).json().notified,3);
 assert.equal((await bus.post(`/api/transport/trips/${extra.id}/delay`,{minutes:20,note:'Waiting for exam to end'})).statusCode,200);
 assert.equal((await bus.post(`/api/transport/trips/${extra.id}/delay`,{minutes:999})).statusCode,400);
 assert.deepEqual((await notices(ALEX)).map(n=>n.title).sort(),['5:00 PM bus confirmed','5:00 PM bus delayed']);
 assert.equal((await bus.post(`/api/transport/trips/${extra.id}/depart`)).statusCode,200);
 assert.equal((await bus.post(`/api/transport/trips/${extra.id}/arrive`)).statusCode,200);
 assert.equal((await bus.post(`/api/transport/trips/${extra.id}/cancel`)).statusCode,409);   // too late to cancel
 assert.ok((await notices(SAM)).some(n=>n.title==='5:00 PM bus has arrived'));
 assert.equal((await alex.post('/api/transport/book',{tripId:extra.id})).statusCode,409);
});

test('cancelling a bus frees every rider to book another; in-charge can remove one rider and set limits',async t=>{
 const {login,db}=await setup(t);await setClock(db,MORNING);const alex=await login(ALEX),sam=await login(SAM),bus=await login(BUS);
 const trips=(await alex.get('/api/transport/mine')).json().days[0].trips,extra=trips[1],late=trips[2];
 await alex.post('/api/transport/book',{tripId:extra.id});await sam.post('/api/transport/book',{tripId:extra.id});
 const rider=(await bus.get('/api/transport/board')).json().days[0].trips[1].riders[0];
 assert.equal((await bus.post(`/api/transport/requests/${rider.requestId}/remove`)).statusCode,200);
 assert.equal((await bus.post(`/api/transport/trips/${extra.id}/limits`,{capacity:1,minRiders:5})).statusCode,200);
 assert.equal((await bus.post(`/api/transport/trips/${extra.id}/limits`,{capacity:0,minRiders:5})).statusCode,400);
 const cancelled=await bus.post(`/api/transport/trips/${extra.id}/cancel`,{note:'Not enough riders'});assert.equal(cancelled.statusCode,200);assert.equal(cancelled.json().notified,1);
 const row=(await db.query(`SELECT title,body FROM notifications WHERE kind='transport' AND title LIKE '%cancelled'`)).rows[0];assert.match(row.body,/Not enough riders/);
 assert.equal((await db.query(`SELECT count(*)::int n FROM bus_requests WHERE status='booked'`)).rows[0].n,0);
 assert.equal((await alex.post('/api/transport/book',{tripId:late.id})).statusCode,200);
 assert.equal((await sam.post('/api/transport/book',{tripId:late.id})).statusCode,200);
});

test('transport changes are recorded in the audit log and published to live clients',async t=>{
 const {login,db}=await setup(t);await setClock(db,MORNING);const alex=await login(ALEX),bus=await login(BUS);
 const seen:LiveEvent[]=[];const on=(e:LiveEvent)=>{if(e.type==='transport')seen.push(e);};bus_on(on);t.after(()=>bus_off(on));
 const regular=(await alex.get('/api/transport/mine')).json().days[0].trips[0];
 await alex.post('/api/transport/book',{tripId:regular.id});await bus.post(`/api/transport/trips/${regular.id}/delay`,{minutes:10});
 assert.ok(seen.length>=2);
 const actions=(await db.query(`SELECT action FROM audit_log WHERE action LIKE 'transport.%'`)).rows.map(r=>r.action);
 assert.ok(actions.includes('transport.booked')&&actions.includes('transport.trip_delay'));
});
const bus_on=(fn:(e:LiveEvent)=>void)=>bus.on('live',fn),bus_off=(fn:(e:LiveEvent)=>void)=>bus.off('live',fn);
