import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {openDb,migrate,type Db} from '../src/db.ts';
import {loadConfig} from '../src/config.ts';
import {seedDemo} from '../src/seed.ts';
import {buildApp} from './helpers/browser.ts';
import {hmac,hashPassword} from '../src/crypto.ts';
import {visitorNetwork,collegeNetworks} from '../src/clientNetwork.ts';
import {queuedMail,startMailWorker} from '../src/mailQueue.ts';

const SECRET='campus-network-only-fictional-secret-32b',PW='fictional campus password';
const CAMPUS='198.51.100.10',CAMPUS6='2001:db8:c0::7',HOME='203.0.113.9';
const cfg=loadConfig({env:'test',secret:SECRET,dataDir:'/tmp/campus-network-unused',devMailboxEnabled:true,collegeNetworks:['198.51.100.0/24','2001:db8:c0::/48']});
async function fixture(t:TestContext,over={}){
 const db=await openDb({memory:true,dataDir:cfg.dataDir});t.after(()=>db.close());await migrate(db);await seedDemo(db,SECRET);
 const app=await buildApp({...cfg,...over},db);t.after(()=>app.close());
 const post=(url:string,payload:unknown,remoteAddress:string)=>app.inject({method:'POST',url,remoteAddress,payload:payload as any});
 const otp=async(ip:string,email='alex@example.com')=>(await post('/api/auth/otp/request',{email},ip)).statusCode;
 return {db,post,otp};
}
/** Pretend this network already made `hits` requests in the current window. */
const used=(db:Db,purpose:string,ip:string,hits:number)=>db.query(`INSERT INTO auth_rate_limits(key_hash,hits,window_started,expires_at) VALUES($1,$2,now(),now()+interval '10 minutes')
 ON CONFLICT(key_hash) DO UPDATE SET hits=$2`,[hmac(SECRET,purpose,visitorNetwork(ip)),hits]);

test('one IPv6 /64 is one visitor; IPv4 stays per address',()=>{
 assert.equal(visitorNetwork('2001:db8:1:2::1'),visitorNetwork('2001:DB8:1:2:ffff:0:0:9'));
 assert.equal(visitorNetwork('2001:db8::1'),visitorNetwork('2001:db8:0:0:5::'));
 assert.notEqual(visitorNetwork('2001:db8:1:2::1'),visitorNetwork('2001:db8:1:3::1'));
 assert.notEqual(visitorNetwork('192.0.2.1'),visitorNetwork('192.0.2.2'));
 assert.equal(visitorNetwork('192.0.2.1'),'192.0.2.1','existing IPv4 counters keep their key');
 assert.equal(visitorNetwork('::ffff:192.0.2.1'),'192.0.2.1');
});
test('college ranges match only their own addresses, and nothing matches when unset',()=>{
 const inside=collegeNetworks(cfg.collegeNetworks);
 for(const ip of [CAMPUS,'::ffff:198.51.100.10',CAMPUS6])assert.equal(inside(ip),true,ip);
 for(const ip of [HOME,'198.51.101.1','2001:db8:c1::7','not-an-ip'])assert.equal(inside(ip),false,ip);
 assert.equal(collegeNetworks()(CAMPUS),false);
});
test('college ranges must be public and reasonably narrow; the email rate is bounded',()=>{
 const load=(over:object)=>()=>loadConfig({env:'test',secret:SECRET,...over});
 for(const bad of ['0.0.0.0/0','198.0.0.0/8','2001::/16','198.51.100.0/33','college.example.com','198.51.100.0/24/1'])assert.throws(load({collegeNetworks:[bad]}),/no wider than/,bad);
 for(const bad of ['10.0.0.0/16','192.168.1.0/24','172.16.0.0/16','127.0.0.1','100.64.0.1','fd00::/48','fe80::1','::1'])assert.throws(load({collegeNetworks:[bad]}),/public addresses/,bad);
 for(const good of ['198.51.100.7','198.51.0.0/16','2001:db8::/32'])assert.doesNotThrow(load({collegeNetworks:[good]}));
 for(const bad of [0,-1,1.5,51,NaN])assert.throws(load({emailMaxPerSecond:bad}),/EMAIL_MAX_PER_SECOND/);
});
test('sign-up codes: the college network gets the higher limit, everyone else keeps 60',async t=>{
 const {db,otp}=await fixture(t);
 for(const ip of [CAMPUS,CAMPUS6,HOME])await used(db,'otp-request-ip',ip,60);
 assert.equal(await otp(CAMPUS),200,'the 61st student on campus is served');
 assert.equal(await otp(CAMPUS6),200);
 assert.equal(await otp(HOME),429,'a home network keeps the original limit');
 await used(db,'otp-request-ip',CAMPUS,1500);
 assert.equal(await otp(CAMPUS),429,'the college limit is still a limit');
 assert.equal(await otp(CAMPUS,'unknown@example.com'),429,'approved and unknown emails are refused alike, so the roster stays hidden');
});
test('without a configured college network every limit is unchanged',async t=>{
 const {db,otp}=await fixture(t,{collegeNetworks:undefined});
 await used(db,'otp-request-ip',CAMPUS,59);assert.equal(await otp(CAMPUS),200);assert.equal(await otp(CAMPUS),429);
});
test('changing IPv6 address inside one /64 no longer escapes the limit',async t=>{
 const {db,otp}=await fixture(t);
 await used(db,'otp-request-ip','2001:db8:1:2::1',58);
 assert.equal(await otp('2001:db8:1:2::2','a@example.com'),200);assert.equal(await otp('2001:db8:1:2:9::3','b@example.com'),200);
 assert.equal(await otp('2001:db8:1:2:abcd::4','c@example.com'),429);assert.equal(await otp('2001:db8:1:3::4','d@example.com'),200);
});
test('login and code checks follow the same rule, and per-account locks still apply on campus',async t=>{
 const {db,post}=await fixture(t);
 await db.query('INSERT INTO accounts(email,role,student_id,hostel_id,email_verified_at,password_hash) SELECT email,role,student_id,hostel_id,now(),$1 FROM approved_accounts WHERE email=$2',[await hashPassword(PW),'alex@example.com']);
 const login=async(ip:string,password=PW)=>(await post('/api/auth/login',{email:'alex@example.com',password},ip)).statusCode;
 const verify=async(ip:string)=>(await post('/api/auth/otp/verify',{email:'nobody@example.com',code:'123456'},ip)).statusCode;
 for(const ip of [CAMPUS,HOME]){await used(db,'login-ip',ip,300);await used(db,'otp-verify-ip',ip,200);}
 assert.equal(await login(CAMPUS),200);assert.equal(await login(HOME),429);
 assert.equal(await verify(CAMPUS),400);assert.equal(await verify(HOME),429);
 for(let i=0;i<10;i++)assert.equal(await login(CAMPUS,'wrong fictional password'),401);
 assert.equal(await login(CAMPUS),429,'guessing one person\'s password is locked after ten tries on campus too');
 await used(db,'login-ip',CAMPUS,3000);await used(db,'otp-verify-ip',CAMPUS,3000);
 assert.equal(await verify(CAMPUS),429);
});
test('the email worker keeps to its rate, drains a queue and does not spend slots on replaced codes',async t=>{
 const {db}=await fixture(t),mail=queuedMail(cfg),people=(await db.query('SELECT email FROM approved_accounts ORDER BY email LIMIT 5')).rows.map(r=>r.email as string);
 const queue=async(email:string)=>{await db.query('UPDATE email_otps SET consumed_at=now() WHERE email=$1',[email]);
  await db.query("INSERT INTO email_otps(email,code_hash,expires_at,session_epoch) VALUES($1,'fixture',now()+interval '10 minutes',0)",[email]);await mail.send(db,email,'Your verification code','fictional');};
 assert.equal(people.length,5);for(let i=0;i<3;i++)await queue(people[0]);for(const p of people.slice(1))await queue(p);
 const starts:number[]=[],to:string[]=[];let failures=0;const began=performance.now();
 const stop=startMailWorker(db,SECRET,async m=>{starts.push(performance.now()-began);to.push(m.to);await new Promise(r=>setTimeout(r,120));},()=>{failures++;},10);
 while(to.length<5&&performance.now()-began<8000)await new Promise(r=>setTimeout(r,20));
 await stop();assert.equal(failures,0);assert.deepEqual([...to].sort(),[...people].sort(),'each person gets only the newest code, once');
 assert.ok(starts[4]>=300,'five emails at 10 a second are spread out, not sent together');
 assert.equal((await db.query("SELECT count(*)::int n FROM email_outbox WHERE status='sent'")).rows[0].n,5);
});
