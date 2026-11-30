// Real HTTP, SSE and server-restart verification on a private, disposable local database.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const temp=await fs.mkdtemp(path.join(os.tmpdir(),'hostelmate-http-'));
const env={...process.env,APP_ENV:'development',DEV_MAILBOX_ENABLED:'true',HOST:'127.0.0.1',PORT:'3111',DATA_DIR:temp,APP_SECRET:'disposable-http-test-secret'};
const base='http://127.0.0.1:3111',password='disposable smoke password';let child;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function start(){
 child=spawn(process.execPath,['--import','tsx','apps/api/src/server.ts'],{cwd:root,env,stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',d=>output+=d);child.stderr.on('data',d=>output+=d);
 for(let n=0;n<50;n++){if(child.exitCode!==null)throw new Error('HTTP fixture exited: '+output);if(output.includes('API on :3111')){assert.equal((await fetch(base+'/api/health')).status,200);return;}await delay(100);}
 throw new Error('HTTP fixture timed out');
}
async function stop(){if(!child||child.exitCode!==null)return;const exited=once(child,'exit');child.kill('SIGTERM');let timeout;try{await Promise.race([exited,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(new Error('Server failed graceful shutdown with a live SSE client')),5000)})]);}finally{clearTimeout(timeout)}}
class Client{cookie='';async call(method,url,body,headers={}){let proof={};if(method!=='GET'){const c=await fetch(base+'/api/auth/csrf',{headers:{cookie:this.cookie}});const token=(await c.json()).token;proof={'x-csrf-token':token};const cc=c.headers.get('set-cookie').split(';')[0];proof.cookie=[this.cookie,cc].filter(Boolean).join('; ');}const r=await fetch(base+url,{method,headers:{cookie:this.cookie,...proof,...(body?{'Content-Type':'application/json'}:{}),...headers},body:body?JSON.stringify(body):undefined});const sc=r.headers.get('set-cookie');if(sc)this.cookie=sc.split(';')[0];const data=await r.json();assert.equal(r.ok,true,JSON.stringify(data));return data;}get=u=>this.call('GET',u);post=(u,b={},h={})=>this.call('POST',u,b,h)}
async function register(email){const c=new Client();await c.post('/api/auth/otp/request',{email});const mail=await c.get('/api/dev/mailbox?email='+encodeURIComponent(email));await c.post('/api/auth/otp/verify',{email,code:mail[0].body.match(/code is (\d{6})/)[1]});await c.post('/api/auth/password',{password});return c}
try{
 const seed=spawnSync(process.execPath,['--import','tsx','apps/api/src/cli.ts','seed'],{cwd:root,env,encoding:'utf8'});assert.equal(seed.status,0,seed.stderr);await start();
 const student=await register('alex@example.com'),guard=await register('anna.security@example.com'),mess=await register('anna.mess@example.com');
 await guard.post('/api/security/start-duty');const roster=await guard.get('/api/security/dashboard');const id=roster.roster.find(r=>r.name==='Alex Morgan').id;
 const code=await guard.post(`/api/security/students/${id}/setup-code`,{identityChecked:true});const keys=JSON.parse(await fs.readFile(path.join(temp,'kiosk-keys.json'),'utf8'));const gate={'x-kiosk-key':keys['anna-gate-1']};
 const setup=await student.post('/api/gate/enrol',{code:code.code},gate);await student.post('/api/gate/setup/complete',{ticket:setup.ticket},gate);const pin=(await student.get('/api/dev/mailbox?email=alex%40example.com'))[0].body.match(/PIN is (\d{6})/)[1];
 const stream=await fetch(base+'/api/stream',{headers:{cookie:student.cookie}});const reader=stream.body.getReader();await reader.read();
 await mess.post('/api/mess/announce',{meal:'dinner',clientId:'http_mess_001'});let timeout;try{const item=await Promise.race([reader.read(),new Promise((_,reject)=>{timeout=setTimeout(()=>reject(new Error('No live SSE notification')),3000)})]);assert.match(new TextDecoder().decode(item.value),/data:/);}finally{clearTimeout(timeout)}
 const identity=await student.post('/api/gate/identify',{pin,identifier:'102'},gate);const body={ticket:identity.ticket,action:'IN_HOSTEL',clientEventId:'http_return_001'};await student.post('/api/gate/action',body,gate);assert.equal((await student.post('/api/gate/action',body,gate)).duplicate,true);
 // Outpass over real HTTP. Gate departure/return needs the controllable demo clock (admin MFA), so those movements are
 // covered by apps/api/test/outpasses.test.ts; here we prove the HTTP contract: create, retry, scope, cancel, persistence.
 const future=new Date(Date.now()+3*86400_000+5.5*3600_000).toISOString().slice(0,10);
 const draft={clientId:'http_outpass_001',day:future,timeOut:'17:00',timeIn:'21:00',contactPhone:'0000000000',destination:'Demo town',purpose:'HTTP outpass test'};
 const pass=(await student.post('/api/student/outpasses',draft)).outpass;assert.equal(pass.status,'created');
 assert.equal((await student.post('/api/student/outpasses',draft)).duplicate,true);
 assert.equal((await student.get('/api/student/outpasses')).items.length,1);
 const out=await student.post('/api/gate/identify',{pin,identifier:'102'},gate);assert.equal(out.outpass.id,pass.id);
 await student.post(`/api/student/outpasses/${pass.id}/cancel`,{});assert.equal((await student.get('/api/student/outpasses')).items[0].status,'cancelled');
 await stop();await start();assert.equal((await student.get('/api/me')).email,'alex@example.com');assert.equal((await student.get('/api/student/dashboard')).events.length,1);assert.ok((await student.get('/api/notifications')).items.some(n=>n.kind==='mess'));assert.equal((await guard.get('/api/security/dashboard')).roster.length,6);await stop();console.log('HTTP smoke passed: enrolment, gate, SSE, idempotency and session/data persistence across graceful restart.');
}finally{if(child&&child.exitCode===null){child.kill('SIGKILL');await once(child,'exit');}await fs.rm(temp,{recursive:true,force:true});}
