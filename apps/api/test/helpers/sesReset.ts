import assert from 'node:assert/strict';
import type {Config} from '../../src/config.ts';
import type {Db} from '../../src/db.ts';
import {hashPassword,verifyPassword} from '../../src/crypto.ts';
import {queuedMail,deliverNext} from '../../src/mailQueue.ts';
import {buildApp} from './browser.ts';

/** Exercise the real OTP/reset endpoints and production queue; only the external SES send is mocked. */
export async function exerciseSesReset(db:Db,cfg:Config){
 assert.equal(cfg.env,'production');assert.equal(cfg.emailProvider,'ses');
 const email='alex@example.com',before='Fictional before reset 2026',after='Fictional after reset 2026';
 await db.query(`INSERT INTO accounts(email,role,student_id,hostel_id,email_verified_at,password_hash)
  SELECT email,role,student_id,hostel_id,now(),$1 FROM approved_accounts WHERE email=$2`,[await hashPassword(before),email]);
 const app=await buildApp(cfg,db,queuedMail(cfg));
 const sid=(r:any)=>{const cookie=([].concat(r.headers['set-cookie']??[]) as string[]).find(c=>c.startsWith('__Host-sid='));assert.ok(cookie);return cookie.split(';')[0];};
 const post=(url:string,payload:any,cookie='')=>app.inject({method:'POST',url,payload,headers:{cookie}});
 const sent:Array<{to:string;subject:string;body:string}>=[];
 try{
  const signedIn=await post('/api/auth/login',{email,password:before});assert.equal(signedIn.statusCode,200,signedIn.body);const old=sid(signedIn);
  const request=await post('/api/auth/otp/request',{email});assert.equal(request.statusCode,200,request.body);
  assert.equal(await deliverNext(db,cfg.secret,async m=>{sent.push(m);}),true);
  assert.equal(sent[0].subject,'Your verification code');assert.equal(sent[0].to,email);
  const code=sent[0].body.match(/code is (\d{6})/);assert.ok(code);
  const proved=await post('/api/auth/otp/verify',{email,code:code[1]});assert.equal(proved.statusCode,200,proved.body);
  const changed=await post('/api/auth/password',{password:after},sid(proved));assert.equal(changed.statusCode,200,changed.body);
  const notice=(await db.query("SELECT status,payload FROM email_outbox WHERE credential_kind='notice'")).rows;
  assert.equal(notice.length,1);assert.equal(notice[0].status,'pending');assert.doesNotMatch(notice[0].payload,/alex@example\.com|password was changed/);
  assert.equal(await deliverNext(db,cfg.secret,async m=>{sent.push(m);}),true);
  assert.equal(sent.length,2);assert.equal(sent[1].to,email);assert.equal(sent[1].subject,'Your password was changed');assert.ok(!sent[1].body.includes(after));
  const delivered=(await db.query("SELECT status,payload FROM email_outbox WHERE credential_kind='notice'")).rows[0];assert.equal(delivered.status,'sent');assert.equal(delivered.payload,null);
  const hash=(await db.query('SELECT password_hash FROM accounts WHERE email=$1',[email])).rows[0].password_hash;
  assert.equal(await verifyPassword(after,hash),true);assert.equal(await verifyPassword(before,hash),false);
  assert.equal((await app.inject({url:'/api/me',headers:{cookie:old}})).statusCode,401,'reset revokes the old session');
  assert.equal((await post('/api/auth/login',{email,password:after})).statusCode,200,'the new password works');
  assert.equal((await db.query('SELECT count(*)::int n FROM dev_outbox')).rows[0].n,0,'SES mode must never write the development mailbox');
 }finally{await app.close();}
}
