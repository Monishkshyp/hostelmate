import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {pathToFileURL} from 'node:url';
import {openDb,migrate} from '../src/db.ts';
import {seedDemo} from '../src/seed.ts';

test('local database restart and stopped-database backup restore retain IDs and notifications',async()=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'hostelmate-persistence-'));
 let db:Awaited<ReturnType<typeof openDb>>|undefined;
 try{
  const source=path.join(temp,'source');db=await openDb({dataDir:source});assert.ok((await migrate(db)).includes('005_otp_security.sql'));assert.deepEqual(await migrate(db),[]);await seedDemo(db,'persistence-only-test-secret');
  const id=(await db.query("SELECT id FROM students WHERE email='alex@example.com'")).rows[0].id;
  await db.query(`INSERT INTO notifications(audience,student_id,hostel_id,dedupe_key,kind,title,body,created_at) VALUES('student',$1,'anna','persistent-test','parcel','Your parcel has arrived','Received by security',now())`,[id]);
  const pass=(await db.query(`INSERT INTO outpasses(student_id,hostel_id,room,client_id,contact_phone,destination,purpose,planned_out,planned_in,created_at) VALUES($1,'anna','101','backup-pass','0000000000','Demo town','Backup test',now(),now()+interval '1 hour',now()) RETURNING id`,[id])).rows[0];
  await db.close();db=undefined;
  const restored=path.join(temp,'restored');await fs.cp(source,restored,{recursive:true});db=await openDb({dataDir:restored});
  assert.deepEqual(await migrate(db),[]);assert.equal((await db.query("SELECT id FROM students WHERE email='alex@example.com'")).rows[0].id,id);assert.equal((await db.query("SELECT title FROM notifications WHERE dedupe_key='persistent-test'")).rows[0].title,'Your parcel has arrived');assert.equal((await db.query('SELECT count(*)::int n FROM students')).rows[0].n,12);
  assert.equal((await db.query('SELECT student_id FROM outpasses WHERE id=$1',[pass.id])).rows[0].student_id,id);
 }finally{await db?.close();await fs.rm(temp,{recursive:true,force:true})}
});

test('a second local database owner is rejected; reopening after close releases the lock',async()=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'hostelmate-lock-'));
 let db:Awaited<ReturnType<typeof openDb>>|undefined;
 try{db=await openDb({dataDir:temp});await assert.rejects(openDb({dataDir:temp}),/already in use/);await db.close();db=await openDb({dataDir:temp});assert.equal(db.kind,'pglite');}
 finally{await db?.close();await fs.rm(temp,{recursive:true,force:true})}
});

test('a committed local record survives an abrupt database-process exit',async()=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'hostelmate-crash-'));
 const moduleUrl=pathToFileURL(path.resolve('apps/api/src/db.ts')).href;
 const code=`import {openDb} from ${JSON.stringify(moduleUrl)};const db=await openDb({dataDir:process.env.HOSTELMATE_TEST_DIR});await db.exec("CREATE TABLE crash_probe(value text); INSERT INTO crash_probe VALUES('committed')");console.log('READY');setInterval(()=>{},1000);`;
 const child=spawn(process.execPath,['--import','tsx','--input-type=module','-e',code],{cwd:process.cwd(),env:{...process.env,HOSTELMATE_TEST_DIR:temp},stdio:['ignore','pipe','pipe']});
 let db:Awaited<ReturnType<typeof openDb>>|undefined;
 try{
  await new Promise<void>((resolve,reject)=>{const timeout=setTimeout(()=>reject(new Error('Crash fixture did not start')),10000);child.once('error',reject);child.stdout.on('data',data=>{if(String(data).includes('READY')){clearTimeout(timeout);resolve();}});});
  const exited=once(child,'exit');child.kill('SIGKILL');await exited;
  db=await openDb({dataDir:temp});assert.equal((await db.query('SELECT value FROM crash_probe')).rows[0].value,'committed');
 }finally{child.kill('SIGKILL');await db?.close();await fs.rm(temp,{recursive:true,force:true});}
});
