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
import {createRequire} from 'node:module';
import * as push from '../src/push.ts';
import {createNotice} from '../src/daily.ts';

const MASTER='push-test-only-master',PW='Fictional push password 2026';
const ALEX='alex@example.com',SAM='sam@example.com',AVA='ava@example.com',ANNA_GUARD='anna.security@example.com',KTM_GUARD='ktm.security@example.com',ANNA_MESS='anna.mess@example.com',BUS='transport@example.com';
const cfg=loadConfig({env:'test',secret:MASTER,dataDir:'/tmp/hostelmate-push-unused'});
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
  adminDb=await openDb({databaseUrl:process.env.TEST_POSTGRES_URL,dataDir:cfg.dataDir});schema='push_'+crypto.randomUUID().replaceAll('-','');await adminDb.exec(`CREATE SCHEMA ${schema}`);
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


const require_=createRequire(import.meta.url);
/** A fake phone: its own P-256 key pair and auth secret, like a browser's PushSubscription. */
function phone(host='fcm.googleapis.com'){
 const ecdh=crypto.createECDH('prime256v1');ecdh.generateKeys();const auth=crypto.randomBytes(16);
 return {ecdh,auth,subscription:{endpoint:`https://${host}/fcm/send/${crypto.randomBytes(24).toString('base64url')}`,keys:{p256dh:ecdh.getPublicKey().toString('base64url'),auth:auth.toString('base64url')}}};
}
const sent:{endpoint:string;payload:any}[]=[];
const fake:push.PushSender=async(t,p)=>{sent.push({endpoint:t.endpoint,payload:JSON.parse(p)});};
const outbox=async(db:Db)=>(await db.query('SELECT count(*)::int n FROM push_outbox')).rows[0].n as number;
const student=async(db:Db,email:string)=>(await db.query('SELECT id FROM students WHERE email=$1',[email])).rows[0].id as string;

test('VAPID keys are stable per secret and valid P-256 keys',()=>{
 const a=push.vapidKeys('secret-one'),b=push.vapidKeys('secret-one'),c=push.vapidKeys('secret-two');
 assert.deepEqual(a,b);assert.notEqual(a.publicKey,c.publicKey);
 assert.equal(Buffer.from(a.publicKey,'base64url').length,65);assert.equal(Buffer.from(a.privateKey,'base64url').length,32);
 const e=crypto.createECDH('prime256v1');e.setPrivateKey(Buffer.from(a.privateKey,'base64url'));assert.equal(e.getPublicKey().toString('base64url'),a.publicKey);
});

test('only real browser push services and well-formed keys are accepted',()=>{
 const ok=phone().subscription;
 assert.ok(push.validSubscription(ok));
 assert.ok(push.validSubscription({...ok,endpoint:'https://web.push.apple.com/QAbc123'}));
 assert.ok(push.validSubscription({...ok,endpoint:'https://updates.push.services.mozilla.com/wpush/v2/abc'}));
 for(const endpoint of ['http://fcm.googleapis.com/fcm/send/x','https://evil.example.com/x','https://fcm.googleapis.com.evil.com/x','https://fcm.googleapis.com:8443/x','https://user@fcm.googleapis.com/x','https://169.254.169.254/latest','not a url'])
  assert.equal(push.validSubscription({...ok,endpoint}),null,endpoint);
 assert.equal(push.validSubscription({...ok,keys:{...ok.keys,auth:'short'}}),null);
 assert.equal(push.validSubscription({...ok,keys:{...ok.keys,p256dh:crypto.randomBytes(64).toString('base64url')}}),null);
 assert.equal(push.validSubscription(null),null);
});

test('a real encrypted push can be decrypted by the phone and carries a valid VAPID signature',async()=>{
 const keys=push.vapidKeys('round-trip'),p=phone();
 const webpush=(await import('web-push')) as any;
 const req=webpush.generateRequestDetails(p.subscription,JSON.stringify({title:'5:00 PM bus delayed',body:'Now leaving about 5:20 PM.'}),
  {vapidDetails:{subject:'https://hostelmate.example.com',publicKey:keys.publicKey,privateKey:keys.privateKey},TTL:60});
 assert.equal(req.headers['Content-Encoding'],'aes128gcm');
 const ece=require_('http_ece');
 const plain=ece.decrypt(req.body,{version:'aes128gcm',privateKey:p.ecdh,authSecret:p.auth.toString('base64url')});
 assert.deepEqual(JSON.parse(plain.toString()),{title:'5:00 PM bus delayed',body:'Now leaving about 5:20 PM.'});
 const m=/^vapid t=([^,]+), k=(.+)$/.exec(req.headers.Authorization);assert.ok(m,'VAPID header');assert.equal(m![2],keys.publicKey);
 const [h,c,s]=m![1].split('.');const claims=JSON.parse(Buffer.from(c,'base64url').toString());
 assert.equal(claims.aud,'https://fcm.googleapis.com');assert.equal(claims.sub,'https://hostelmate.example.com');
 const pub=crypto.createPublicKey({key:{kty:'EC',crv:'P-256',x:Buffer.from(keys.publicKey,'base64url').subarray(1,33).toString('base64url'),y:Buffer.from(keys.publicKey,'base64url').subarray(33).toString('base64url')},format:'jwk'});
 assert.ok(crypto.verify('sha256',Buffer.from(`${h}.${c}`),{key:pub,dsaEncoding:'ieee-p1363'},Buffer.from(s,'base64url')));
});

test('push routes require sign-in and reject bad subscriptions',async t=>{
 const {app,login}=await setup(t);const anon=new Client(app),alex=await login(ALEX);
 for(const u of ['/api/push/subscribe','/api/push/unsubscribe','/api/push/test'])assert.equal((await anon.post(u,{})).statusCode,401,u);
 assert.equal((await anon.get('/api/push/key')).statusCode,401);
 assert.equal((await alex.get('/api/push/key')).json().publicKey,push.vapidKeys(MASTER).publicKey);
 assert.equal((await alex.post('/api/push/subscribe',{subscription:{...phone().subscription,endpoint:'https://evil.example.com/x'}})).statusCode,400);
 assert.equal((await alex.post('/api/push/test')).statusCode,409,'test before subscribing');
});

test('a student notice reaches only that student\'s phones; a hostel notice reaches only that hostel\'s guards',async t=>{
 const {db,login,onDuty}=await setup(t);sent.length=0;
 const alex=await login(ALEX),sam=await login(SAM),anna=await onDuty(ANNA_GUARD),ktm=await onDuty(KTM_GUARD);
 const pa=phone(),ps=phone(),pg=phone(),pk=phone();
 for(const [c,p] of [[alex,pa],[sam,ps],[anna,pg],[ktm,pk]] as const)assert.equal((await c.post('/api/push/subscribe',{subscription:p.subscription})).statusCode,200);
 const now=new Date();
 await createNotice(db,{audience:'student',studentId:await student(db,ALEX),hostelId:'anna',key:'t:1',kind:'transport',title:'5:00 PM bus confirmed',body:'Your seat is booked.',now});
 await createNotice(db,{audience:'security',hostelId:'anna',key:'t:2',kind:'evening_summary',title:'2 students not back',body:'Alex Morgan · Room 102',now});
 assert.equal(await outbox(db),2);
 assert.equal(await push.deliverPush(db,fake),2);assert.equal(await outbox(db),0);
 assert.deepEqual(sent.map(s=>s.endpoint).sort(),[pa.subscription.endpoint,pg.subscription.endpoint].sort());
 assert.deepEqual(sent.find(s=>s.endpoint===pa.subscription.endpoint)!.payload,{title:'5:00 PM bus confirmed',body:'Your seat is booked.',tag:'hm-transport',url:'/'});
 // The same notice is not queued twice.
 await createNotice(db,{audience:'student',studentId:await student(db,ALEX),hostelId:'anna',key:'t:1',kind:'transport',title:'5:00 PM bus confirmed',body:'Your seat is booked.',now});
 assert.equal(await outbox(db),0);
});

test('signing out stops pushes; a dropped subscription is removed; failures retry then give up',async t=>{
 const {db,login}=await setup(t);sent.length=0;
 const alex=await login(ALEX),sid=await student(db,ALEX),p1=phone();
 await alex.post('/api/push/subscribe',{subscription:p1.subscription});
 const notice=(key:string)=>createNotice(db,{audience:'student',studentId:sid,hostelId:'anna',key,kind:'transport',title:'Bus',body:'Update',now:new Date()});
 // Failing service: retried with back-off, gone after 5 attempts.
 await notice('f:1');let calls=0;
 const failing:push.PushSender=async()=>{calls++;throw new Error('service unavailable');};
 for(let i=0;i<5;i++){await push.deliverPush(db,failing);await db.query('UPDATE push_outbox SET available_at=now()');}
 assert.equal(calls,5);assert.equal(await outbox(db),0);
 // The browser says the subscription no longer exists.
 await notice('g:1');await push.deliverPush(db,async()=>{throw new push.PushGone();});
 assert.equal((await db.query('SELECT count(*)::int n FROM push_subscriptions')).rows[0].n,0);
 // Queued, then signed out before delivery: nothing is sent.
 await alex.post('/api/push/subscribe',{subscription:p1.subscription});await notice('h:1');assert.equal(await outbox(db),1);
 assert.equal((await alex.post('/api/auth/logout')).statusCode,200);
 assert.equal(await push.deliverPush(db,fake),0);assert.equal(sent.length,0);assert.equal(await outbox(db),0);
 assert.equal((await db.query('SELECT count(*)::int n FROM push_subscriptions')).rows[0].n,0);
});

test('a session revoked elsewhere (for example a guard phone takeover) gets nothing',async t=>{
 const {db,login}=await setup(t);sent.length=0;
 const alex=await login(ALEX),p=phone();await alex.post('/api/push/subscribe',{subscription:p.subscription});
 await db.query('UPDATE sessions SET revoked_at=now()');
 await createNotice(db,{audience:'student',studentId:await student(db,ALEX),hostelId:'anna',key:'r:1',kind:'transport',title:'Bus',body:'Update',now:new Date()});
 assert.equal(await outbox(db),0);assert.equal(await push.deliverPush(db,fake),0);
});

test('test notification is limited to 3 per 10 minutes and unsubscribe works',async t=>{
 const {db,login}=await setup(t);
 const alex=await login(ALEX),p=phone();await alex.post('/api/push/subscribe',{subscription:p.subscription});
 for(let i=0;i<3;i++)assert.equal((await alex.post('/api/push/test')).json().queued,1);
 assert.equal((await alex.post('/api/push/test')).statusCode,429);
 assert.equal((await alex.post('/api/push/unsubscribe',{endpoint:p.subscription.endpoint})).statusCode,200);
 assert.equal((await db.query('SELECT count(*)::int n FROM push_subscriptions')).rows[0].n,0);
});

test('the same phone moving to another account is re-bound, never shared',async t=>{
 const {db,login}=await setup(t);
 const alex=await login(ALEX),sam=await login(SAM),p=phone();
 await alex.post('/api/push/subscribe',{subscription:p.subscription});await sam.post('/api/push/subscribe',{subscription:p.subscription});
 const rows=(await db.query('SELECT a.email FROM push_subscriptions s JOIN accounts a ON a.id=s.account_id')).rows;
 assert.deepEqual(rows.map(r=>r.email),[SAM]);
});
