// Operator-side only: keeps the RDS owner credential off the app host and out of shell arguments.
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import pg from 'pg';
import {rootCertificates} from 'node:tls';
import {migrate,checkProductionDb,type Db} from '../../../apps/api/src/db.ts';
import {seedDemo} from '../../../apps/api/src/seed.ts';
import {hashPassword,randomToken} from '../../../apps/api/src/crypto.ts';

async function main(){
 const cfg=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
 const action=process.argv[3]??'migrate';
 const secret=(arn:string)=>execFileSync(cfg.awsCli,['secretsmanager','get-secret-value','--secret-id',arn,'--profile',cfg.profile,'--region',cfg.region,'--query','SecretString','--output','text'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 const owner=JSON.parse(secret(cfg.dbOwnerSecretArn));
 const runtimePassword=secret(cfg.runtimeSecretArn), appSecret=secret(cfg.appSecretArn);
 const ca=fs.readFileSync(cfg.caFile,'utf8');
 const connect=(user:string,password:string,cert=ca)=>new pg.Client({host:'127.0.0.1',port:cfg.tunnelPort,database:'hostelmate',user,password,ssl:{ca:cert,servername:cfg.dbHost,rejectUnauthorized:true},connectionTimeoutMillis:10000,statement_timeout:30000});
 const client=connect(owner.username,owner.password);await client.connect();
 const db:Db={kind:'postgres',query:(s,p)=>client.query(s,p as any[]) as any,exec:async(s)=>{await client.query(s);},close:()=>client.end(),tx:async(fn)=>{await client.query('BEGIN');try{const r=await fn(db);await client.query('COMMIT');return r;}catch(e){await client.query('ROLLBACK');throw e;}}};
 if(action==='migrate'){
  const applied=await migrate(db);
  if(!(await client.query('SELECT 1 FROM pg_roles WHERE rolname=$1',['hostelmate_runtime'])).rows.length){
   const statement=(await client.query('SELECT format(\'CREATE ROLE %I LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS\',$1::text,$2::text) AS sql',['hostelmate_runtime',runtimePassword])).rows[0].sql;
   await client.query(statement);
  }
  const roster=await seedDemo(db,appSecret);
  await client.query(`INSERT INTO approved_accounts(email,role) VALUES ($1,'admin') ON CONFLICT(email) DO NOTHING`,[cfg.senderEmail.toLowerCase()]);
  const existing=fs.existsSync(cfg.accessFile)?JSON.parse(fs.readFileSync(cfg.accessFile,'utf8')):{accounts:[],kioskKeys:{}};
  const approved=(await client.query(`SELECT email FROM approved_accounts WHERE email LIKE '%@example.com' AND role<>'admin' AND email NOT IN (SELECT email FROM accounts)`)).rows;
  for(const {email} of approved){
   const password='Stage-'+randomToken();const hash=await hashPassword(password);
   await client.query(`INSERT INTO accounts(email,role,student_id,hostel_id,email_verified_at,password_hash) SELECT email,role,student_id,hostel_id,now(),$2 FROM approved_accounts WHERE email=$1`,[email,hash]);
   existing.accounts.push({email,password});
  }
  Object.assign(existing.kioskKeys,roster.kioskKeys);
  fs.writeFileSync(cfg.accessFile,JSON.stringify(existing,null,2),{mode:0o600});fs.chmodSync(cfg.accessFile,0o600);
  for(const raw of fs.readFileSync(new URL('../../../database/runtime-grants.sql',import.meta.url),'utf8').split('\n')){
   const line=raw.trim();if(!line||line.startsWith('--')||line.startsWith('\\'))continue;
   if(line.endsWith('\\gexec')){
    const sql=line.slice(0,-6).trim().replaceAll(":'runtime_role'",'$1::text');
    const formatted=(await client.query(sql,sql.includes('$1')?['hostelmate_runtime']:[])).rows[0].format;
    await client.query(formatted);
   }else await client.query(line);
  }
  console.log('Owner migrations applied:',applied.join(', ')||'already current');
  console.log('Fictional staging accounts created:',approved.length,'; private access file updated without printing credentials.');
 }
 const tls=(await client.query('SELECT ssl,version FROM pg_stat_ssl WHERE pid=pg_backend_pid()')).rows[0];
 if(!tls?.ssl)throw new Error('TLS not active');
 await client.end();
 const runtime=connect('hostelmate_runtime',runtimePassword);await runtime.connect();
 const runtimeDb={...db,query:(s:string,p?:unknown[])=>runtime.query(s,p as any[]) as any};
 await checkProductionDb(runtimeDb);
 let denied=false;try{await runtime.query('CREATE TABLE should_be_denied(id int)');}catch(e:any){denied=e.code==='42501';}
 if(!denied)throw new Error('DDL was not refused');
 const migrations=Number((await runtime.query('SELECT count(*) n FROM schema_migrations')).rows[0].n);
 await runtime.end();
 // A trusted CA with the wrong hostname must not authenticate this database.
 const bad= new pg.Client({host:'127.0.0.1',port:cfg.tunnelPort,database:'hostelmate',user:'hostelmate_runtime',password:runtimePassword,ssl:{ca,servername:'wrong-database.invalid',rejectUnauthorized:true},connectionTimeoutMillis:10000});
 let hostnameRefused=false;try{await bad.connect();}catch(e:any){hostnameRefused=/CERT_ALTNAME|hostname|altnames/i.test(e.code+' '+e.message);}finally{await bad.end().catch(()=>{});}
 if(!hostnameRefused)throw new Error('Wrong TLS hostname not refused');
 const wrongCa=connect('hostelmate_runtime',runtimePassword,rootCertificates[0]);
 let wrongCaRefused=false;try{await wrongCa.connect();}catch(e:any){wrongCaRefused=/CERT|VERIFY|ISSUER/i.test(e.code+' '+e.message);}finally{await wrongCa.end().catch(()=>{});}
 if(!wrongCaRefused)throw new Error('Wrong TLS CA not refused');
 console.log(JSON.stringify({tls:tls.version,migrations,runtimeChecks:'passed',ddl:'refused',wrongTlsHostname:'refused',wrongTlsCa:'refused'}));
}
main().catch((e:any)=>{console.error('Operator migration/probe failed; sensitive diagnostics suppressed.',typeof e?.code==='string'?e.code:'');process.exit(1);});
