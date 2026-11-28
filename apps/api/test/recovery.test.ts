import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {Readable} from 'node:stream';
import {create,Header} from 'tar';
import {openDb,migrate} from '../src/db.ts';
import {loadConfig} from '../src/config.ts';
import {seedDemo} from '../src/seed.ts';
import {buildApp} from './helpers/browser.ts';
import {hashPassword} from '../src/crypto.ts';
import {encryptMfa,newMfaSecret,totp} from '../src/mfa.ts';
import {createBackupKey,readBackupKey,backupLocal,restoreLocal,encryptBackup,withVerifiedBackup,backupPostgres,restorePostgres} from '../src/backup.ts';
import {authorizeFixtureAdmin} from './helpers/admin.ts';

const MASTER='recovery-test-only-fictional-master',PW='Fictional recovery password';
async function temp(t:any){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'hostelmate-recovery-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));return dir;}
test('encrypted local restore preserves identities, immutable events, password and administrator MFA',async t=>{
 const dir=await temp(t),source=path.join(dir,'source'),target=path.join(dir,'restored'),archive=path.join(dir,'backup.hmbak'),keyFile=path.join(dir,'backup-key');createBackupKey(keyFile);const key=readBackupKey(keyFile);
 const cfg=loadConfig({env:'test',secret:MASTER,dataDir:source});let db=await openDb(cfg);await migrate(db);const {kioskKeys}=await seedDemo(db,MASTER);
 await fs.writeFile(path.join(source,'dev-secret'),MASTER,{mode:0o600});await fs.writeFile(path.join(source,'kiosk-keys.json'),JSON.stringify(kioskKeys),{mode:0o600});
 await db.query('INSERT INTO accounts(email,role,student_id,hostel_id,email_verified_at,password_hash) SELECT email,role,student_id,hostel_id,now(),$1 FROM approved_accounts',[await hashPassword(PW)]);
 const admin=(await db.query("SELECT id FROM accounts WHERE email='admin@example.com'")).rows[0].id,student=(await db.query("SELECT id FROM students WHERE email='alex@example.com'")).rows[0].id,secret=newMfaSecret();
 await db.query('INSERT INTO admin_mfa(account_id,secret_cipher,version) VALUES($1,$2,1)',[admin,encryptMfa(MASTER,admin,secret)]);
 await db.query("INSERT INTO gate_events(client_event_id,kiosk_id,hostel_id,student_id,action,occurred_at) VALUES('restore_fixture_1','anna-gate-1','anna',$1,'IN_HOSTEL',clock_timestamp())",[student]);
 await assert.rejects(backupLocal(source,archive,key));await db.close();
 await assert.rejects(backupLocal(source,path.join(source,'nested.hmbak'),key));
 const receipt=await backupLocal(source,archive,key);assert.equal(receipt.kind,'pglite');assert.ok(receipt.bytes>1000);assert.doesNotMatch((await fs.readFile(archive)).toString('latin1'),/alex@example|recovery-test-only|argon2id/);
 await restoreLocal(archive,target,key);await assert.rejects(restoreLocal(archive,target,key));
 assert.equal(await fs.readFile(path.join(target,'dev-secret'),'utf8'),MASTER);assert.deepEqual(JSON.parse(await fs.readFile(path.join(target,'kiosk-keys.json'),'utf8')),kioskKeys);
 db=await openDb({...cfg,dataDir:target});t.after(()=>db.close());assert.equal((await db.query('SELECT id FROM students WHERE id=$1',[student])).rows[0].id,student);assert.equal((await db.query('SELECT student_id FROM gate_events')).rows[0].student_id,student);await assert.rejects(db.exec('DELETE FROM gate_events'));
 const app=await buildApp(cfg,db);t.after(()=>app.close());const login=await app.inject({method:'POST',url:'/api/auth/login',payload:{email:'admin@example.com',password:PW}});assert.equal(login.statusCode,200);const cookie=String(login.headers['set-cookie']).split(';')[0];
 assert.equal((await app.inject({method:'POST',url:'/api/auth/mfa/verify',headers:{cookie},payload:{code:totp(secret).generate()}})).statusCode,200);
});
test('wrong keys and header/ciphertext/tag corruption fail before restore callbacks or destination creation',async t=>{
 const dir=await temp(t),file=path.join(dir,'backup.hmbak'),key=crypto.randomBytes(32);await encryptBackup(Readable.from(['private fixture']),file,key,'pglite');const original=await fs.readFile(file);
 const empty=path.join(dir,'empty.hmbak');await encryptBackup(Readable.from([]),empty,key,'postgres');assert.equal(await withVerifiedBackup(empty,key,async f=>(await fs.readFile(f)).length),0);
 let callbacks=0;await assert.rejects(withVerifiedBackup(file,crypto.randomBytes(32),async()=>{callbacks++;}));
 for(const offset of [0,20,original.length-20,original.length-1]){const damaged=Buffer.from(original);damaged[offset]^=1;const changed=path.join(dir,'changed-'+offset);await fs.writeFile(changed,damaged);await assert.rejects(withVerifiedBackup(changed,key,async()=>{callbacks++;}));}
 assert.equal(callbacks,0);const output=path.join(dir,'existing');await fs.writeFile(output,'preserve');await assert.rejects(encryptBackup(Readable.from(['second']),output,key,'pglite'));assert.equal(await fs.readFile(output,'utf8'),'preserve');
 const failed=path.join(dir,'failed');await assert.rejects(encryptBackup(Readable.from((async function*(){yield 'prefix';throw new Error('source failed');})()),failed,key,'pglite'));await assert.rejects(fs.stat(failed));
});
test('restore rejects links and unsafe archive paths; backup keys require private permissions',async t=>{
 const dir=await temp(t),src=path.join(dir,'source');await fs.mkdir(src);await fs.mkdir(path.join(src,'pgdata'));await fs.symlink('/tmp',path.join(src,'pgdata','escape'));
 const key=crypto.randomBytes(32),file=path.join(dir,'unsafe.hmbak');await assert.rejects(backupLocal(src,file,key));
 await encryptBackup(create({cwd:src,portable:true},['pgdata']) as unknown as Readable,file,key,'pglite');const target=path.join(dir,'target');await assert.rejects(restoreLocal(file,target,key));await assert.rejects(fs.stat(target));
 const k=path.join(dir,'key');createBackupKey(k);await fs.chmod(k,0o644);assert.throws(()=>readBackupKey(k));await fs.chmod(k,0o600);assert.equal(readBackupKey(k).length,32);assert.throws(()=>createBackupKey(k));
});
test('security monitoring aggregates fixed labels without identities and is protected by administrator MFA',async t=>{
 const dir=await temp(t),cfg=loadConfig({env:'test',secret:MASTER,dataDir:dir}),db=await openDb({memory:true,dataDir:dir});t.after(()=>db.close());await migrate(db);await seedDemo(db,MASTER);
 const app=await buildApp(cfg,db);t.after(()=>app.close());
 await db.query('INSERT INTO accounts(email,role,hostel_id,email_verified_at,password_hash) SELECT email,role,hostel_id,now(),$1 FROM approved_accounts WHERE role=\'admin\'',[await hashPassword(PW)]);
 for(let i=0;i<3;i++)assert.equal((await app.inject({method:'POST',url:'/api/auth/login',payload:{email:'intruder@example.com',password:PW}})).statusCode,401);
 assert.equal((await app.inject('/api/admin/security')).statusCode,401);
 const login=await app.inject({method:'POST',url:'/api/auth/login',payload:{email:'admin@example.com',password:PW}}),cookie=String(login.headers['set-cookie']).split(';')[0];assert.equal((await app.inject({url:'/api/admin/security',headers:{cookie}})).statusCode,403);
 await authorizeFixtureAdmin(db,MASTER,cookie);const r=await app.inject({url:'/api/admin/security',headers:{cookie}});assert.equal(r.statusCode,200);assert.equal(r.json().counts.login_failed.last24Hours,3);assert.equal(r.json().externalAlertsConfigured,false);assert.doesNotMatch(r.body,/intruder@example|password|token|SELECT/);
 const columns=(await db.query('SELECT * FROM security_counters')).rows;assert.ok(columns.every(c=>Object.keys(c).sort().join(',')==='bucket,event,hits'));
 await db.query("INSERT INTO security_counters(bucket,event,hits) VALUES(date_trunc('hour',clock_timestamp())-interval '8 days','server_error',1)");
 const {cleanupOtpState}=await import('../src/otpSecurity.ts');await cleanupOtpState(db,600000);assert.equal((await db.query("SELECT count(*)::int n FROM security_counters WHERE event='server_error'")).rows[0].n,0);
});
test('authenticated archives still cannot traverse directories, use absolute paths or duplicate entries',async t=>{
 const dir=await temp(t),key=crypto.randomBytes(32);
 for(const [index,paths] of [['pgdata/','../escape'],['pgdata/','/tmp/escape'],['pgdata/','pgdata/../../escape'],['pgdata/','dev-secret','dev-secret']].entries()){
  const chunks:Buffer[]=[];
  for(const name of paths){const header=new Header({path:name,type:name.endsWith('/')?'Directory':'File',size:0,mode:0o600});header.encode();chunks.push(Buffer.from(header.block!));}
  chunks.push(Buffer.alloc(1024));const file=path.join(dir,'malicious-'+index+'.hmbak'),target=path.join(dir,'destination-'+index);
  await encryptBackup(Readable.from(chunks),file,key,'pglite');await assert.rejects(restoreLocal(file,target,key));await assert.rejects(fs.stat(target));
 }
});
if(process.env.TEST_POSTGRES_URL&&process.env.TEST_PG_TOOLS==='1')test('real pg_dump encryption and authenticated pg_restore preserve PostgreSQL history in a fresh database',async t=>{
 const dir=await temp(t),url=new URL(process.env.TEST_POSTGRES_URL!),suffix=crypto.randomBytes(6).toString('hex'),source='backup_source_'+suffix,target='backup_target_'+suffix;
 const admin=await openDb({databaseUrl:url.href,dataDir:dir});let sourceDb:Awaited<ReturnType<typeof openDb>>|undefined,targetDb:typeof sourceDb;
 t.after(async()=>{await sourceDb?.close();await targetDb?.close();try{await admin.exec(`DROP DATABASE IF EXISTS ${source}`);await admin.exec(`DROP DATABASE IF EXISTS ${target}`);}finally{await admin.close();}});
 await admin.exec(`CREATE DATABASE ${source}`);await admin.exec(`CREATE DATABASE ${target}`);url.pathname='/'+source;sourceDb=await openDb({databaseUrl:url.href,dataDir:dir});await migrate(sourceDb);await seedDemo(sourceDb,MASTER);
 const student=(await sourceDb.query("SELECT id FROM students WHERE email='alex@example.com'")).rows[0].id;await sourceDb.query("INSERT INTO gate_events(client_event_id,kiosk_id,hostel_id,student_id,action,occurred_at) VALUES('postgres_restore_1','anna-gate-1','anna',$1,'IN_HOSTEL',clock_timestamp())",[student]);
 const key=crypto.randomBytes(32),file=path.join(dir,'postgres.hmbak');const env={...process.env,PGHOST:url.hostname,PGPORT:url.port,PGUSER:process.env.PGUSER,PGPASSWORD:process.env.PGPASSWORD,PGDATABASE:source,PGSSLMODE:'disable'};
 await backupPostgres(file,key,env);url.pathname='/'+target;targetDb=await openDb({databaseUrl:url.href,dataDir:dir});let checks=0;
 await restorePostgres(file,key,{...env,PGDATABASE:target},async()=>{checks++;assert.equal((await targetDb!.query("SELECT count(*)::int n FROM pg_tables WHERE schemaname='public'")).rows[0].n,0);});assert.equal(checks,1);
 assert.equal((await targetDb.query('SELECT student_id FROM gate_events')).rows[0].student_id,student);await assert.rejects(targetDb.exec('DELETE FROM gate_events'));
 await assert.rejects(restorePostgres(file,crypto.randomBytes(32),{...env,PGDATABASE:target},async()=>{throw new Error('wrong key must never reach a database');}));
});
