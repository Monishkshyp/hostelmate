import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {loadConfig} from '../src/config.ts';
import {openDb,migrate} from '../src/db.ts';
import {seedDemo} from '../src/seed.ts';
import {hashPassword,hmac} from '../src/crypto.ts';
import {buildApp} from './helpers/browser.ts';
import {exerciseSesReset} from './helpers/sesReset.ts';

const secret='independent-review2-fictional-secret-32-bytes',password='Fictional review2 password';
const cfg=loadConfig({env:'test',secret,dataDir:'/tmp/hostelmate-review2-unused'});
async function fixture(t:TestContext){
 const db=await openDb({memory:true,dataDir:cfg.dataDir});t.after(()=>db.close());await migrate(db);const {kioskKeys}=await seedDemo(db,secret);return {db,keys:kioskKeys};
}
test('SES-configured password recovery delivers OTP and password-change notice through the encrypted queue',async t=>{
 const {db}=await fixture(t);
 const prod=loadConfig({...cfg,env:'production',emailProvider:'ses',emailFrom:'security@example.com',awsRegion:'ap-southeast-2',publicOrigin:'https://localhost',trustedProxies:['127.0.0.1','::1'],databaseUrl:'postgres://unused.example.com/fixture'});
 await exerciseSesReset(db,prod);
});
test('one real room locks without blocking another real room, and an on-duty guard unlock restores access',async t=>{
 const {db,keys}=await fixture(t);
 await db.query('INSERT INTO accounts(email,role,student_id,hostel_id,email_verified_at,password_hash) SELECT email,role,student_id,hostel_id,now(),$1 FROM approved_accounts',[await hashPassword(password)]);
 for(const [email,pin] of [['alex@example.com','482901'],['sam@example.com','381902']])await db.query("INSERT INTO gate_pins(student_id,pin_hmac,status) SELECT student_id,$1,'active' FROM accounts WHERE email=$2",[hmac(secret,'pin',pin),email]);
 const app=await buildApp(cfg,db);t.after(()=>app.close());
 const identify=(pin:string,identifier:string)=>app.inject({method:'POST',url:'/api/gate/identify',headers:{'x-kiosk-key':keys['anna-gate-1']},payload:{pin,identifier}});
 for(let i=0;i<5;i++)assert.equal((await identify('999999','102')).statusCode,401);
 assert.equal((await identify('482901','102')).statusCode,429);
 assert.equal((await identify('381902','110')).statusCode,200,'another room with its own PIN remains usable');
 const login=await app.inject({method:'POST',url:'/api/auth/login',payload:{email:'anna.security@example.com',password}});assert.equal(login.statusCode,200);let cookie=String(login.headers['set-cookie']).split(';')[0];
 const post=async(url:string,payload={})=>{const r=await app.inject({method:'POST',url,payload,headers:{cookie}});const c=([] as string[]).concat(r.headers['set-cookie']??[]).find(c=>c.startsWith('sid='));if(c)cookie=c.split(';')[0];return r;};
 assert.equal((await post('/api/security/gates/anna-gate-1/unlock',{identifier:'102'})).statusCode,403);
 assert.equal((await post('/api/security/start-duty')).statusCode,200);
 assert.equal((await post('/api/security/gates/ktm-gate-1/unlock',{identifier:'102'})).statusCode,404);
 assert.equal((await post('/api/security/gates/anna-gate-1/unlock',{identifier:' 102 '})).statusCode,200);
 assert.equal((await identify('482901','102')).statusCode,200);
 assert.equal((await db.query("SELECT count(*)::int n FROM audit_log WHERE action='gate.lockout_cleared'")).rows[0].n,1);
});
