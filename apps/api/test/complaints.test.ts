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
import {GUARD_TRANSITIONS,STATUSES} from '../src/complaints.ts';

const MASTER='complaints-test-only-master',PW='Fictional complaints password 2026';
const ALEX='alex@example.com',SAM='sam@example.com',AVA='ava@example.com',ANNA_GUARD='anna.security@example.com',KTM_GUARD='ktm.security@example.com',ANNA_MESS='anna.mess@example.com';
const cfg=loadConfig({env:'test',secret:MASTER,dataDir:'/tmp/hostelmate-complaints-unused'});
class Client{
 cookie='';constructor(public app:Awaited<ReturnType<typeof buildApp>>){}
 async call(method:string,url:string,payload?:unknown){
  const r=await this.app.inject({method:method as any,url,payload:payload as any,headers:{cookie:this.cookie}});
  if(r.headers['set-cookie'])this.cookie=String(r.headers['set-cookie']).split(';')[0];return r;
 }
 get=(u:string)=>this.call('GET',u);post=(u:string,p:unknown={})=>this.call('POST',u,p);
}
const rid=()=>'req_'+crypto.randomBytes(8).toString('hex');
const issue=(over:any={})=>({clientId:rid(),category:'Plumbing',title:'Tap leaking in room',description:'The basin tap drips all night.',...over});

async function setup(t:TestContext,existing?:Db){
 let db:Db,adminDb:Db|undefined,schema:string|undefined;
 if(existing)db=existing;
 else if(process.env.TEST_POSTGRES_URL){
  adminDb=await openDb({databaseUrl:process.env.TEST_POSTGRES_URL,dataDir:cfg.dataDir});schema='complaints_'+crypto.randomUUID().replaceAll('-','');await adminDb.exec(`CREATE SCHEMA ${schema}`);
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
const events=(t:TestContext)=>{const seen:LiveEvent[]=[];const on=(e:LiveEvent)=>{if(e.type==='complaint')seen.push(e);};bus.on('live',on);t.after(()=>{bus.off('live',on);});return seen;};

test('every complaints route rejects anonymous callers and wrong roles',async t=>{
 const {login,onDuty}=await setup(t);const alex=await login(ALEX),guard=await onDuty(ANNA_GUARD),mess=await login(ANNA_MESS),anon=new Client((await setup(t)).app);
 const id=crypto.randomUUID();
 const routes:[string,string,'student'|'security'][]=[['GET','/api/student/complaints','student'],['POST','/api/student/complaints','student'],['POST',`/api/student/complaints/${id}/reopen`,'student'],['GET','/api/security/complaints','security'],['POST',`/api/security/complaints/${id}/status`,'security']];
 for(const [m,u,role] of routes){
  assert.equal((await anon.call(m,u,m==='POST'?{}:undefined)).statusCode,401,'anonymous '+u);
  assert.equal((await mess.call(m,u,m==='POST'?{}:undefined)).statusCode,403,'mess '+u);
  const wrong=role==='student'?guard:alex;assert.equal((await wrong.call(m,u,m==='POST'?{}:undefined)).statusCode,403,'wrong role '+u);
 }
});

test('student identity, hostel and room come from the session; bodies cannot override them',async t=>{
 const {login,row,db}=await setup(t);const alex=await login(ALEX);
 const r=await alex.post('/api/student/complaints',{...issue(),studentId:crypto.randomUUID(),hostelId:'ktm',hostel_id:'ktm',room:'999',studentName:'Mallory',status:'Resolved',privateSecurityNote:'x',role:'admin'});
 assert.equal(r.statusCode,201);const c=r.json().complaint,stored=await row(c.id);
 assert.equal(stored.hostel_id,'anna');assert.equal(stored.room,'102');assert.equal(stored.status,'Submitted');assert.equal(stored.private_security_note,null);
 assert.equal(c.studentName,(await db.query('SELECT name FROM students WHERE email=$1',[ALEX])).rows[0].name);assert.equal(c.room,'102');
 assert.ok(!('studentId' in c)&&!('privateSecurityNote' in c),'student view must not expose internal fields');
});

test('server validation rejects malformed input and stores nothing',async t=>{
 const {login,count}=await setup(t);const alex=await login(ALEX);
 const bad:any[]=[{category:'Weather'},{category:undefined},{title:'ab'},{title:'x'.repeat(101)},{title:'   '},{title:{a:1}},{description:'abcd'},{description:'d'.repeat(501)},{description:['x']},{clientId:'short'},{clientId:'has spaces here!!'},{clientId:undefined},{clientId:123456789}];
 for(const o of bad)assert.equal((await alex.post('/api/student/complaints',issue(o))).statusCode,400,JSON.stringify(o));
 assert.ok([400,415].includes((await alex.post('/api/student/complaints','not json object')).statusCode));
 assert.equal(await count(),0);
 const ok=await alex.post('/api/student/complaints',issue({title:'  Fan\u0000  noisy \u0007 now ',description:'Line1\r\n\r\n\r\n\r\nLine2'}));
 assert.equal(ok.statusCode,201);assert.equal(ok.json().complaint.title,'Fan noisy now');assert.equal(ok.json().complaint.description,'Line1\n\nLine2');
});

test('replayed, concurrent and duplicate submissions create exactly one complaint',async t=>{
 const {login,count,db}=await setup(t);const alex=await login(ALEX),sam=await login(SAM),body=issue();
 const first=await alex.post('/api/student/complaints',body),replay=await alex.post('/api/student/complaints',body);
 assert.equal(first.statusCode,201);assert.equal(replay.statusCode,200);assert.equal(replay.json().duplicate,true);assert.equal(replay.json().complaint.id,first.json().complaint.id);
 assert.equal((await alex.post('/api/student/complaints',{...body,title:'A different title'})).statusCode,409,'same request ID, different content');
 assert.equal((await alex.post('/api/student/complaints',issue({title:'TAP LEAKING IN ROOM'}))).statusCode,409,'same open issue, new request ID, case-insensitive');
 assert.equal((await alex.post('/api/student/complaints',issue({category:'Other',title:'tap leaking in room'}))).statusCode,201,'different category is a different issue');
 assert.equal((await sam.post('/api/student/complaints',issue({title:'Tap leaking in room'}))).statusCode,201,'another student may report the same words');
 const racy=issue({title:'Light flickers'}),all=await Promise.all(Array.from({length:6},()=>alex.post('/api/student/complaints',racy)));
 assert.equal(all.filter(r=>r.statusCode===201).length,1);assert.ok(all.every(r=>[200,201].includes(r.statusCode)));
 assert.equal((await db.query("SELECT count(*)::int n FROM complaints WHERE title='Light flickers'")).rows[0].n,1);
 assert.equal(await count(),4);
 await db.query("UPDATE complaints SET status='Resolved' WHERE title='Tap leaking in room' AND category='Plumbing' AND student_id=(SELECT id FROM students WHERE email=$1)",[ALEX]);
 assert.equal((await alex.post('/api/student/complaints',issue({title:'Tap leaking in room'}))).statusCode,201,'a resolved issue may be reported again');
});

test('per-student open and hourly caps limit spam',async t=>{
 const {login,count}=await setup(t);const alex=await login(ALEX);
 for(let i=0;i<5;i++)assert.equal((await alex.post('/api/student/complaints',issue({title:'Issue number '+i}))).statusCode,201);
 const blocked=await alex.post('/api/student/complaints',issue({title:'Issue number 6'}));assert.equal(blocked.statusCode,429);assert.equal(blocked.json().error,'complaint_limit');
 assert.equal(await count(),5);
});

test('students only see their own complaints, never the private note; guards see their own hostel only',async t=>{
 const {login,onDuty,row}=await setup(t);const alex=await login(ALEX),sam=await login(SAM),ava=await login(AVA),anna=await onDuty(ANNA_GUARD),ktm=await onDuty(KTM_GUARD);
 const mine=(await alex.post('/api/student/complaints',issue())).json().complaint,other=(await sam.post('/api/student/complaints',issue({category:'Electrical',title:'Socket sparks'}))).json().complaint,far=(await ava.post('/api/student/complaints',issue({title:'Ktm door stuck',category:'Furniture / Door'}))).json().complaint;
 assert.deepEqual((await alex.get('/api/student/complaints')).json().complaints.map((c:any)=>c.id),[mine.id]);
 const upd=await anna.post(`/api/security/complaints/${mine.id}/status`,{status:'Acknowledged',studentUpdate:'Plumber visits at 5 PM',privateSecurityNote:'Student was rude to plumber last time'});assert.equal(upd.statusCode,200);
 const seen=(await alex.get('/api/student/complaints')).json().complaints[0];
 assert.equal(seen.status,'Acknowledged');assert.equal(seen.studentUpdate,'Plumber visits at 5 PM');
 assert.ok(!JSON.stringify(await (await alex.get('/api/student/complaints')).json()).includes('rude'),'private note leaked to student');
 assert.ok(!JSON.stringify(upd.json()).includes('Mallory'));
 const list=(await anna.get('/api/security/complaints')).json();
 assert.deepEqual(list.complaints.map((c:any)=>c.id).sort(),[mine.id,other.id].sort());assert.ok(list.complaints.find((c:any)=>c.id===mine.id).privateSecurityNote.includes('rude'));
 assert.ok(list.serviceContacts.every((s:any)=>/^\+91 90000 /.test(s.phone)),'fictional contacts only');
 assert.deepEqual((await ktm.get('/api/security/complaints')).json().complaints.map((c:any)=>c.id),[far.id]);
 // cross-hostel / cross-student object access
 assert.equal((await ktm.post(`/api/security/complaints/${mine.id}/status`,{status:'Resolved'})).statusCode,404);
 assert.equal((await anna.post(`/api/security/complaints/${far.id}/status`,{status:'Resolved'})).statusCode,404);
 assert.equal((await sam.post(`/api/student/complaints/${mine.id}/reopen`,{reason:'not mine'})).statusCode,404);
 assert.equal((await ava.post(`/api/student/complaints/${mine.id}/reopen`,{reason:'not mine'})).statusCode,404);
 assert.equal((await anna.post(`/api/security/complaints/not-a-uuid/status`,{status:'Resolved'})).statusCode,400,'malformed ids are rejected by the global id guard');
 assert.equal((await row(mine.id)).status,'Acknowledged');assert.equal((await row(far.id)).status,'Submitted');
 const rows=(await sam.get('/api/student/complaints')).json().complaints;assert.ok(rows.every((c:any)=>c.id===other.id));
});

test('guard writes need the active duty phone; reading does not',async t=>{
 const {login,onDuty,row}=await setup(t);const alex=await login(ALEX),off=await login(ANNA_GUARD);
 const c=(await alex.post('/api/student/complaints',issue())).json().complaint;
 const refused=await off.post(`/api/security/complaints/${c.id}/status`,{status:'Acknowledged'});assert.equal(refused.statusCode,403);assert.equal(refused.json().error,'not_on_duty');
 assert.equal((await row(c.id)).status,'Submitted');assert.equal((await off.get('/api/security/complaints')).statusCode,200);
 assert.equal((await off.post('/api/security/start-duty')).statusCode,200);
 const duty=off;
 assert.equal((await duty.post(`/api/security/complaints/${c.id}/status`,{status:'Acknowledged'})).statusCode,200);
 assert.equal((await onDuty(KTM_GUARD).then(g=>g.post(`/api/security/complaints/${c.id}/status`,{status:'Resolved'}))).statusCode,404,'other hostel on duty still cannot write');
});

test('guard status transitions follow the contract table exactly',async t=>{
 const {login,onDuty,db,row}=await setup(t);const alex=await login(ALEX),guard=await onDuty(ANNA_GUARD);
 const c=(await alex.post('/api/student/complaints',issue())).json().complaint;let checked=0;
 for(const from of STATUSES)for(const to of STATUSES){
  await db.query('UPDATE complaints SET status=$2 WHERE id=$1',[c.id,from]);
  const r=await guard.post(`/api/security/complaints/${c.id}/status`,{status:to}),allowed=(GUARD_TRANSITIONS[from] as readonly string[]).includes(to);
  assert.equal(r.statusCode,allowed?200:409,`${from} -> ${to}`);assert.equal((await row(c.id)).status,allowed?to:from);checked++;
 }
 assert.equal(checked,25);
 assert.equal((await guard.post(`/api/security/complaints/${c.id}/status`,{status:'Escalated'})).statusCode,400);
 assert.equal((await guard.post(`/api/security/complaints/${c.id}/status`,{status:'Acknowledged',studentUpdate:'x'.repeat(501)})).statusCode,400);
 assert.equal((await guard.post(`/api/security/complaints/${c.id}/status`,{status:'Acknowledged',privateSecurityNote:{a:1}})).statusCode,400);
});

test('simultaneous identical guard updates apply once',async t=>{
 const {login,onDuty,db}=await setup(t);const alex=await login(ALEX),guard=await onDuty(ANNA_GUARD);
 const c=(await alex.post('/api/student/complaints',issue())).json().complaint;
 const rs=await Promise.all(Array.from({length:4},()=>guard.post(`/api/security/complaints/${c.id}/status`,{status:'Work in progress'})));
 assert.equal(rs.filter(r=>r.statusCode===200).length,1);assert.ok(rs.every(r=>[200,409].includes(r.statusCode)));
 assert.equal((await db.query("SELECT count(*)::int n FROM audit_log WHERE action='complaint.status'")).rows[0].n,1);
});

test('students reopen only their own resolved complaint, with a reason, once per request',async t=>{
 const {login,onDuty,row,db}=await setup(t);const alex=await login(ALEX),guard=await onDuty(ANNA_GUARD);
 const c=(await alex.post('/api/student/complaints',issue())).json().complaint,url=`/api/student/complaints/${c.id}/reopen`;
 assert.equal((await alex.post(url,{reason:'still broken'})).statusCode,409,'not resolved yet');
 assert.equal((await guard.post(`/api/security/complaints/${c.id}/status`,{status:'Resolved',studentUpdate:'Fixed'})).statusCode,200);
 for(const body of [{},{reason:''},{reason:'   '},{reason:['x']},{reason:'r'.repeat(501)}])assert.equal((await alex.post(url,body)).statusCode,400);
 const ok=await alex.post(url,{reason:'Leaks again after one day'});assert.equal(ok.statusCode,200);assert.equal(ok.json().complaint.status,'Reopen requested');assert.equal(ok.json().complaint.reopenReason,'Leaks again after one day');
 const replay=await alex.post(url,{reason:'Leaks again after one day'});assert.equal(replay.statusCode,200);assert.equal(replay.json().duplicate,true);assert.equal((await row(c.id)).reopen_count,1);
 assert.equal((await alex.post(url,{reason:'A different reason'})).statusCode,409);
 assert.equal((await guard.post(`/api/security/complaints/${c.id}/status`,{status:'Reopen requested'})).statusCode,409,'guards cannot set Reopen requested');
 assert.equal((await guard.post(`/api/security/complaints/${c.id}/status`,{status:'Work in progress'})).statusCode,200);
 // limit of three reopen cycles
 for(let i=2;i<=3;i++){await db.query("UPDATE complaints SET status='Resolved' WHERE id=$1",[c.id]);assert.equal((await alex.post(url,{reason:'Again '+i})).statusCode,200);}
 await db.query("UPDATE complaints SET status='Resolved' WHERE id=$1",[c.id]);const limit=await alex.post(url,{reason:'Fourth time'});assert.equal(limit.statusCode,409);assert.equal(limit.json().error,'reopen_limit');
});

test('reopening cannot create a second open copy of the same issue',async t=>{
 const {login,db}=await setup(t);const alex=await login(ALEX);
 const a=(await alex.post('/api/student/complaints',issue())).json().complaint;await db.query("UPDATE complaints SET status='Resolved' WHERE id=$1",[a.id]);
 assert.equal((await alex.post('/api/student/complaints',issue())).statusCode,201);
 const r=await alex.post(`/api/student/complaints/${a.id}/reopen`,{reason:'It came back'});assert.equal(r.statusCode,409);assert.equal(r.json().error,'duplicate_open');
 assert.equal((await db.query('SELECT status FROM complaints WHERE id=$1',[a.id])).rows[0].status,'Resolved');
});

test('live events go only to the affected student and hostel, and not for replays',async t=>{
 const {login,onDuty}=await setup(t);const seen=events(t),alex=await login(ALEX),guard=await onDuty(ANNA_GUARD);
 const body=issue(),c=(await alex.post('/api/student/complaints',body)).json().complaint;
 assert.equal(seen.length,1);assert.equal(seen[0].hostelId,'anna');assert.ok(seen[0].studentId);
 await alex.post('/api/student/complaints',body);assert.equal(seen.length,1,'replay must not re-publish');
 await guard.post(`/api/security/complaints/${c.id}/status`,{status:'Resolved'});assert.equal(seen.length,2);
 await guard.post(`/api/security/complaints/${c.id}/status`,{status:'Resolved'});assert.equal(seen.length,2,'rejected transition must not publish');
 await alex.post(`/api/student/complaints/${c.id}/reopen`,{reason:'Back again'});assert.equal(seen.length,3);
 assert.ok(seen.every(e=>e.hostelId==='anna'&&e.studentId===seen[0].studentId));
});

test('notices and audit records exist, and private notes never reach notices or the audit log',async t=>{
 const {login,onDuty,db}=await setup(t);const alex=await login(ALEX),guard=await onDuty(ANNA_GUARD);
 const c=(await alex.post('/api/student/complaints',issue())).json().complaint;
 await guard.post(`/api/security/complaints/${c.id}/status`,{status:'Acknowledged',studentUpdate:'Visible to student',privateSecurityNote:'SECRET-HANDOFF-TEXT'});
 const notes=(await db.query("SELECT audience,body FROM notifications WHERE kind='complaint' ORDER BY created_at,id")).rows;
 assert.ok(notes.some(n=>n.audience==='security')&&notes.some(n=>n.audience==='student'&&n.body.includes('Visible to student')));
 assert.ok(!JSON.stringify(notes).includes('SECRET-HANDOFF-TEXT'));
 const audits=(await db.query("SELECT action,details FROM audit_log WHERE action LIKE 'complaint.%' ORDER BY id")).rows;
 assert.deepEqual(audits.map(a=>a.action),['complaint.submitted','complaint.status']);assert.ok(!JSON.stringify(audits).includes('SECRET-HANDOFF-TEXT'));
 const inbox=(await alex.get('/api/notifications')).json();assert.ok(!JSON.stringify(inbox).includes('SECRET-HANDOFF-TEXT'));
});

test('complaints and guard updates persist across a database restart',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hostelmate-complaints-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 let db=await openDb({dataDir:dir});await migrate(db);await seedDemo(db,MASTER);
 await db.query('INSERT INTO accounts(email,role,student_id,hostel_id,email_verified_at,password_hash) SELECT email,role,student_id,hostel_id,now(),$1 FROM approved_accounts',[await hashPassword(PW)]);
 let s=await setup(t,db);const alex=await s.login(ALEX),guard=await s.onDuty(ANNA_GUARD);
 const c=(await alex.post('/api/student/complaints',issue())).json().complaint;
 assert.equal((await guard.post(`/api/security/complaints/${c.id}/status`,{status:'Acknowledged',studentUpdate:'Noted',privateSecurityNote:'Handoff'})).statusCode,200);
 await s.app.close();await db.close();
 db=await openDb({dataDir:dir});t.after(async()=>{await db.close();});
 s=await setup(t,db);const again=await s.login(ALEX),back=(await again.get('/api/student/complaints')).json().complaints;
 assert.equal(back.length,1);assert.equal(back[0].status,'Acknowledged');assert.equal(back[0].studentUpdate,'Noted');assert.equal((await s.row(c.id)).private_security_note,'Handoff');
 const dupe=await again.post('/api/student/complaints',{...issue(),clientId:(await s.row(c.id)).client_id});assert.equal(dupe.statusCode,200,'request IDs are remembered across restarts');
 await s.app.close();
});

if(process.env.TEST_POSTGRES_URL)test('complaints upgrade: migration 012 needs grants re-applied, then works under the restricted runtime role',async t=>{
 const suffix=crypto.randomBytes(8).toString('hex'),name='complaints_rt_'+suffix,role='cruntime_'+suffix,rolePw='fictional-ci-runtime-password';
 const admin=await openDb({databaseUrl:process.env.TEST_POSTGRES_URL!,dataDir:cfg.dataDir});
 let owner:Db|undefined,runtime:Db|undefined,app:Awaited<ReturnType<typeof buildApp>>|undefined;
 t.after(async()=>{await app?.close();await runtime?.close();await owner?.close();try{await admin.exec(`DROP DATABASE IF EXISTS ${name}`);await admin.exec(`DROP ROLE IF EXISTS ${role}`);}finally{await admin.close();}});
 await admin.exec(`CREATE DATABASE ${name}`);await admin.exec(`CREATE ROLE ${role} LOGIN PASSWORD '${rolePw}'`);
 const url=new URL(process.env.TEST_POSTGRES_URL!);url.pathname='/'+name;owner=await openDb({databaseUrl:url.href,dataDir:cfg.dataDir});await migrate(owner);await seedDemo(owner,MASTER);
 await owner.query('INSERT INTO accounts(email,role,student_id,hostel_id,email_verified_at,password_hash) SELECT email,role,student_id,hostel_id,now(),$1 FROM approved_accounts',[await hashPassword(PW)]);
 const grants=async(withComplaints=true)=>{const lines=fs.readFileSync(new URL('../../../database/runtime-grants.sql',import.meta.url),'utf8').split('\n').map(l=>withComplaints?l:l.replace(',complaints,',',')).filter(s=>s&&!s.startsWith('--')&&!s.startsWith('\\'));
  for(const line of lines){const statement=line.replaceAll(":'runtime_role'",`'${role}'`);if(statement.endsWith(' \\gexec')){const result=await owner!.query(statement.slice(0,-7));await owner!.exec(result.rows[0].format);}else await owner!.exec(statement);}};
 // Put the database in the state staging is in today: migrations through 011, grants applied, no complaints table.
 await owner.exec("DROP TABLE complaints; DELETE FROM schema_migrations WHERE name='012_complaints.sql'");await grants(false);
 url.username=role;url.password=rolePw;runtime=await openDb({databaseUrl:url.href,dataDir:cfg.dataDir});
 await assert.rejects(checkProductionDb(runtime),/pending migrations/);
 assert.deepEqual(await migrate(owner),['012_complaints.sql']);
 // New table exists but the runtime role has no rights on it until the grants script is re-run by the owner.
 await assert.rejects(runtime.query('SELECT 1 FROM complaints'),/permission denied/);
 await grants();await checkProductionDb(runtime);await assert.rejects(checkProductionDb(owner));
 await assert.rejects(runtime.exec('DROP TABLE complaints'));await assert.rejects(runtime.exec('TRUNCATE complaints'),/permission denied|must be owner/);
 // The whole student/guard flow runs with only the restricted role.
 app=await buildApp(cfg,runtime);
 const login=async(email:string)=>{const c=new Client(app!);assert.equal((await c.post('/api/auth/login',{email,password:PW})).statusCode,200);return c;};
 const alex=await login(ALEX),guard=await login(ANNA_GUARD);assert.equal((await guard.post('/api/security/start-duty')).statusCode,200);
 const made=await alex.post('/api/student/complaints',issue());assert.equal(made.statusCode,201);
 const id=made.json().complaint.id;
 assert.equal((await guard.post(`/api/security/complaints/${id}/status`,{status:'Acknowledged',privateSecurityNote:'internal'})).statusCode,200);
 assert.equal((await guard.post(`/api/security/complaints/${id}/status`,{status:'Resolved'})).statusCode,200);
 assert.equal((await alex.post(`/api/student/complaints/${id}/reopen`,{reason:'Again'})).statusCode,200);
 assert.equal((await alex.get('/api/student/complaints')).json().complaints[0].status,'Reopen requested');
});

test('Activity lists a complaint only once acknowledged, never the private note, and only for its owner',async t=>{
 const {login,onDuty}=await setup(t);const alex=await login(ALEX),sam=await login(SAM),anna=await onDuty(ANNA_GUARD);
 const c=(await alex.post('/api/student/complaints',issue())).json().complaint;
 let act=(await alex.get('/api/student/activity')).json();
 assert.equal(act.complaints.length,0);assert.equal(act.days[0].count,0);
 assert.equal((await anna.post(`/api/security/complaints/${c.id}/status`,{status:'Acknowledged',studentUpdate:'Seen',privateSecurityNote:'secret note'})).statusCode,200);
 act=(await alex.get('/api/student/activity')).json();
 assert.deepEqual(act.complaints.map((x:any)=>[x.id,x.status]),[[c.id,'Acknowledged']]);
 assert.equal(act.days[0].count,1);assert.ok(!JSON.stringify(act).includes('secret note'));
 assert.equal((await sam.get('/api/student/activity')).json().complaints.length,0);
});
