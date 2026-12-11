import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {hashPassword,verifyPassword,passwordNeedsUpgrade,PASSWORD_MAX_LENGTH} from '../src/crypto.ts';
import {openDb,migrate,type Db} from '../src/db.ts';
import {loadConfig} from '../src/config.ts';
import {seedDemo} from '../src/seed.ts';
import {buildApp} from './helpers/browser.ts';

const PW='A fictional password 2026',salt=crypto.randomBytes(16);
const legacy=`scrypt$16384$8$1$${salt.toString('base64')}$${crypto.scryptSync(PW,salt,64,{N:16384,r:8,p:1}).toString('base64')}`;
let db:Db,app:Awaited<ReturnType<typeof buildApp>>,cookie='';
const cfg=loadConfig({env:'test',dataDir:'/tmp/hostelmate-password-test',secret:'password-test-only-secret'});
before(async()=>{
 db=await openDb({memory:true,dataDir:cfg.dataDir});await migrate(db);await seedDemo(db,cfg.secret);
 await db.query(`INSERT INTO accounts(email,role,student_id,password_hash,email_verified_at) SELECT email,role,student_id,$1,now() FROM approved_accounts WHERE email='alex@example.com'`,[legacy]);
 app=await buildApp(cfg,db);
});
after(async()=>{await app.close();await db.close()});
const login=(password:unknown)=>app.inject({method:'POST',url:'/api/auth/login',payload:{email:'alex@example.com',password}});

test('Argon2id hashes have unique salts and do not normalize or truncate the password',async()=>{
 const pw='  日本語 password 🔐  ',a=await hashPassword(pw),b=await hashPassword(pw);
 assert.match(a,/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);assert.notEqual(a,b);assert.ok(!a.includes(pw));
 assert.equal(await verifyPassword(pw,a),true);assert.equal(await verifyPassword(pw.trim(),a),false);assert.equal(await verifyPassword(pw+'x',a),false);
 assert.equal(passwordNeedsUpgrade(a),false);
});
test('password length is bounded before costly work and malformed stored costs fail closed',async()=>{
 const max='x'.repeat(PASSWORD_MAX_LENGTH),hash=await hashPassword(max);assert.equal(await verifyPassword(max,hash),true);
 assert.equal(await verifyPassword(max+'x',hash),false);await assert.rejects(hashPassword(max+'x'),/length/);
 for(const bad of ['', 'scrypt$999999999$8$1$a$b', 'scrypt$16384$8$1$!!!!$!!!!', '$argon2id$v=19$m=999999999,t=2,p=1$a$b', '$argon2id$v=20$m=19456,t=2,p=1$a$b',hash+'$extra',hash.replace(/\$[^$]+$/,'$!!!!')])
  assert.equal(await verifyPassword(PW,bad),false,bad.slice(0,40));
 assert.equal(await verifyPassword(PW,null),false);
});
test('exact legacy scrypt hashes still verify, without accepting arbitrary work factors',async()=>{
 assert.equal(await verifyPassword(PW,legacy),true);assert.equal(await verifyPassword('wrong',legacy),false);assert.equal(passwordNeedsUpgrade(legacy),true);
 assert.equal(await verifyPassword(PW,legacy.replace('16384','32768')),false);
});
test('wrong login never upgrades a hash; correct login upgrades once and preserves identity',async()=>{
 const before=(await db.query("SELECT id,password_hash FROM accounts WHERE email='alex@example.com'")).rows[0];
 assert.equal((await login('wrong password')).statusCode,401);
 assert.equal((await db.query('SELECT password_hash FROM accounts WHERE id=$1',[before.id])).rows[0].password_hash,legacy);
 const r=await login(PW);assert.equal(r.statusCode,200);cookie=String(r.headers['set-cookie']).split(';')[0];
 const after=(await db.query('SELECT id,password_hash FROM accounts WHERE id=$1',[before.id])).rows[0];assert.equal(after.id,before.id);assert.match(after.password_hash,/^\$argon2id\$/);assert.equal(await verifyPassword(PW,after.password_hash),true);
 assert.equal((await login(PW)).statusCode,200);assert.equal((await db.query("SELECT count(*)::int n FROM audit_log WHERE action='auth.password_hash_upgraded'")).rows[0].n,1);
 assert.equal((await app.inject({url:'/api/me',headers:{cookie}})).statusCode,200);
});
test('oversized and non-string API passwords fail without creating sessions',async()=>{
 const n=(await db.query('SELECT count(*)::int n FROM sessions')).rows[0].n;
 for(const value of ['x'.repeat(201),{password:PW},null,42,[]])assert.equal((await login(value)).statusCode,401);
 assert.equal((await db.query('SELECT count(*)::int n FROM sessions')).rows[0].n,n);
 assert.equal((await app.inject({method:'POST',url:'/api/auth/password',headers:{cookie},payload:{password:{value:PW}}})).statusCode,400);
});
test('verified password replacement stores Argon2id and revokes older sessions',async()=>{
 const denied=await app.inject({method:'POST',url:'/api/auth/password',headers:{cookie},payload:{password:'Replacement password 2026'}});assert.equal(denied.statusCode,403);
 await app.inject({method:'POST',url:'/api/auth/otp/request',payload:{email:'alex@example.com'}});
 const mail=(await db.query("SELECT body FROM dev_outbox WHERE to_email='alex@example.com' ORDER BY id DESC LIMIT 1")).rows[0].body;
 const verified=await app.inject({method:'POST',url:'/api/auth/otp/verify',payload:{email:'alex@example.com',code:mail.match(/code is (\d{6})/)[1]}});
 assert.equal(verified.statusCode,200);const resetCookie=String(verified.headers['set-cookie']).split(';')[0];
 const changed=await app.inject({method:'POST',url:'/api/auth/password',headers:{cookie:resetCookie},payload:{password:'Replacement password 2026'}});assert.equal(changed.statusCode,200);
 assert.equal((await db.query("SELECT count(*)::int n FROM dev_outbox WHERE to_email='alex@example.com' AND subject='Your password was changed'")).rows[0].n,1,'a completed password reset must notify the account email');
 const stored=(await db.query("SELECT password_hash FROM accounts WHERE email='alex@example.com'")).rows[0].password_hash;
 assert.match(stored,/^\$argon2id\$/);assert.equal(await verifyPassword('Replacement password 2026',stored),true);assert.equal(await verifyPassword(PW,stored),false);
 assert.equal((await app.inject({url:'/api/me',headers:{cookie}})).statusCode,401);
});
test('a reset racing verification cannot be overwritten by migration or grant an old-password session',async()=>{
 await db.query("UPDATE accounts SET password_hash=$1 WHERE email='alex@example.com'",[legacy]);
 const replacement=await hashPassword('Replacement password 2026');let armed=true;
 const hooked:Db={...db,tx:async fn=>{
  if(armed){armed=false;await db.query("UPDATE accounts SET password_hash=$1 WHERE email='alex@example.com'",[replacement]);}
  return db.tx(fn);
 }};
 const racing=await buildApp(cfg,hooked);
 try{
  const n=(await db.query('SELECT count(*)::int n FROM sessions')).rows[0].n;
  const r=await racing.inject({method:'POST',url:'/api/auth/login',payload:{email:'alex@example.com',password:PW}});
  assert.equal(r.statusCode,401);assert.equal(r.headers['set-cookie'],undefined);
  assert.equal((await db.query('SELECT count(*)::int n FROM sessions')).rows[0].n,n);
  assert.equal((await db.query("SELECT password_hash FROM accounts WHERE email='alex@example.com'")).rows[0].password_hash,replacement);
 }finally{await racing.close()}
});
