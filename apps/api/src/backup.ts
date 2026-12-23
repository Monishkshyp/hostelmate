import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {Readable,Transform,Writable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {spawn} from 'node:child_process';
import {create,list,extract} from 'tar';

const MAGIC=Buffer.from('HMBAK1\n'),ALLOWED=new Set(['pgdata','dev-secret','kiosk-keys.json']);
const MAX_ARCHIVE=4*1024**3;
type Kind='pglite'|'postgres';
export function createBackupKey(file:string){fs.writeFileSync(file,crypto.randomBytes(32),{mode:0o600,flag:'wx'});}
export function readBackupKey(file:string){
 // Check and read the same open file (no symlink at the end), so the file that passed the checks is the one read.
 let fd:number;
 try{fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0));}catch{throw new Error('Backup key must be an owned regular file with mode 0600');}
 try{
  const stat=fs.fstatSync(fd);
  if(!stat.isFile()||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid())||stat.size!==32)throw new Error('Backup key must be an owned regular file with mode 0600 holding exactly 32 random bytes');
  const key=Buffer.alloc(32);if(fs.readSync(fd,key,0,32,0)!==32)throw new Error('Backup key must contain exactly 32 random bytes');return key;
 }finally{fs.closeSync(fd);}
}
/** Write only ciphertext; publish output exclusively, after the complete source succeeded. */
export async function encryptBackup(source:Readable,output:string,key:Buffer,kind:Kind){
 const nonce=crypto.randomBytes(12),metadata=Buffer.from(JSON.stringify({version:1,kind,createdAt:new Date().toISOString(),nonce:nonce.toString('base64url')})),length=Buffer.alloc(4);length.writeUInt32BE(metadata.length);
 const header=Buffer.concat([MAGIC,length,metadata]),cipher=crypto.createCipheriv('aes-256-gcm',key,nonce);cipher.setAAD(header);
 const temp=output+'.partial-'+crypto.randomUUID();
 try{
  // One descriptor, created exclusively, carries the header, the stream, the tag and the sync, so a replaced
  // directory entry cannot redirect any of the writes.
  let written:{ino:number;dev:number};
  const handle=await fsp.open(temp,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|(fs.constants.O_NOFOLLOW??0),0o600);
  try{
   await handle.write(header,0,header.length,0);
   let bytes=header.length+16;const bound=new Transform({transform(chunk,_encoding,next){bytes+=chunk.length;next(bytes>MAX_ARCHIVE?new Error('Archive exceeds the supported 4 GiB limit'):null,chunk);}});
   let at=header.length;
   const writeAll=async(chunk:Buffer)=>{let done=0;while(done<chunk.length){const {bytesWritten}=await handle.write(chunk,done,chunk.length-done,at);if(!bytesWritten)throw new Error('Backup write made no progress');done+=bytesWritten;at+=bytesWritten;}};
   await pipeline(source,bound,cipher,new Writable({write(chunk,_encoding,next){writeAll(chunk).then(()=>next(),next);}}));
   await writeAll(cipher.getAuthTag());
   await handle.sync();
   const mine=await handle.stat(),entry=await fsp.lstat(temp);
   if(!entry.isFile()||entry.ino!==mine.ino||entry.dev!==mine.dev)throw new Error('The backup file was replaced while it was being written');
   written=mine;
  }finally{await handle.close();}
  // Hard-link publication cannot overwrite an existing backup, unlike rename on POSIX.
  await fsp.link(temp,output);
  const published=await fsp.lstat(output);
  if(published.ino!==written!.ino||published.dev!==written!.dev)throw new Error('The published backup does not match the file that was written');
  return {kind,createdAt:JSON.parse(metadata.toString()).createdAt,bytes:(await fsp.stat(output)).size};
 }finally{await fsp.rm(temp,{force:true});}
}
/** Never extract or feed a database until GCM authentication of the entire archive succeeds. */
export async function withVerifiedBackup<T>(input:string,key:Buffer,fn:(file:string,metadata:{kind:Kind;createdAt:string})=>Promise<T>):Promise<T>{
 const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'hostelmate-restore-'));await fsp.chmod(dir,0o700);
 const clear=path.join(dir,'verified-archive');
 try{
  const handle=await fsp.open(input,'r');let header:Buffer,meta:any,size:number;
  try{
   size=(await handle.stat()).size;if(size>MAX_ARCHIVE)throw new Error('Archive exceeds the supported 4 GiB limit');const prefix=Buffer.alloc(MAGIC.length+4);await handle.read(prefix,0,prefix.length,0);
   if(!prefix.subarray(0,MAGIC.length).equals(MAGIC))throw new Error('Unsupported backup');const n=prefix.readUInt32BE(MAGIC.length);
   if(n<1||n>1024||size<prefix.length+n+16)throw new Error('Invalid backup header');
   const data=Buffer.alloc(n);await handle.read(data,0,n,prefix.length);header=Buffer.concat([prefix,data]);meta=JSON.parse(data.toString());
  }finally{await handle.close();}
  if(meta.version!==1||!['pglite','postgres'].includes(meta.kind)||!Number.isFinite(Date.parse(meta.createdAt))||!/^[-_A-Za-z0-9]{16}$/.test(meta.nonce))throw new Error('Invalid backup metadata');
  const d=crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(meta.nonce,'base64url'));d.setAAD(header!);
  const tag=Buffer.alloc(16),f=await fsp.open(input,'r');try{await f.read(tag,0,16,size!-16);}finally{await f.close();}d.setAuthTag(tag);
  const ciphertext=size!-16===header!.length?Readable.from([]):fs.createReadStream(input,{start:header!.length,end:size!-17});
  await pipeline(ciphertext,d,fs.createWriteStream(clear,{flags:'wx',mode:0o600}));
  return await fn(clear,meta);
 }finally{await fsp.rm(dir,{recursive:true,force:true});}
}
function ownedLock(dataDir:string){
 const lock=path.join(dataDir,'pglite.lock'),nonce=crypto.randomUUID();
 // Backups never reclaim a lock: an uncertain/running owner must be resolved before copying.
 fs.mkdirSync(lock,{mode:0o700});fs.writeFileSync(path.join(lock,'owner.json'),JSON.stringify({pid:process.pid,nonce}),{mode:0o600});
 return ()=>{if(JSON.parse(fs.readFileSync(path.join(lock,'owner.json'),'utf8')).nonce===nonce)fs.rmSync(lock,{recursive:true});};
}
function checkTree(dir:string){for(const name of fs.readdirSync(dir)){const file=path.join(dir,name),s=fs.lstatSync(file);if(s.isSymbolicLink()||(!s.isFile()&&!s.isDirectory()))throw new Error('Backup source contains a link or special file');if(s.isDirectory())checkTree(file);}}
export async function backupLocal(dataDir:string,output:string,key:Buffer){
 const relative=path.relative(fs.realpathSync(dataDir),path.resolve(fs.realpathSync(path.dirname(output)),path.basename(output)));
 if(!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative))throw new Error('Write the backup outside the source data directory');
 const release=ownedLock(dataDir);try{
  if(!fs.lstatSync(path.join(dataDir,'pgdata')).isDirectory())throw new Error('Missing local database');
  const files=[...ALLOWED].filter(n=>fs.existsSync(path.join(dataDir,n)));
  for(const name of files){const file=path.join(dataDir,name),s=fs.lstatSync(file);if(s.isSymbolicLink()||(!s.isFile()&&!s.isDirectory()))throw new Error('Invalid backup source');if(s.isDirectory())checkTree(file);}
  return await encryptBackup(create({cwd:dataDir,portable:true,strict:true},files) as unknown as Readable,output,key,'pglite');
 }finally{release();}
}
async function validateArchive(file:string){
 let size=0,count=0,hasDb=false;const errors:string[]=[];const seen=new Set<string>();
 await list({file,strict:true,onReadEntry:e=>{
  const parts=e.path.replace(/\/$/,'').split('/');size+=e.size;count++;
  const normalized=parts.join('/');if(seen.has(normalized))errors.push('Duplicate entry');seen.add(normalized);
  if((parts[0]!=='pgdata'&&(parts.length!==1||e.type==='Directory'))||!ALLOWED.has(parts[0])||parts.some(p=>p==='..'||p==='.'||!p)||e.path.includes('\\')||!['File','OldFile','Directory'].includes(e.type)||count>100000||size>4*1024**3)errors.push('Unsafe archive entry');
  if(parts[0]==='pgdata')hasDb=true;
 }});
 if(errors.length||!hasDb)throw new Error('Unsafe or incomplete local backup');
}
function privateModes(dir:string){for(const name of fs.readdirSync(dir)){const file=path.join(dir,name),s=fs.lstatSync(file);fs.chmodSync(file,s.isDirectory()?0o700:0o600);if(s.isDirectory())privateModes(file);}}
export async function restoreLocal(input:string,target:string,key:Buffer){
 return withVerifiedBackup(input,key,async(file,meta)=>{
  if(meta.kind!=='pglite')throw new Error('This is not a local database backup');await validateArchive(file);
  fs.mkdirSync(target,{mode:0o700}); // exclusive new destination; existing data is never overwritten
  let release:(()=>void)|undefined;
  try{release=ownedLock(target);await extract({file,cwd:target,strict:true,preserveOwner:false,noChmod:true});privateModes(target);}
  catch(e){if(release){release();release=undefined;fs.rmSync(target,{recursive:true,force:true});}throw e;}
  finally{release?.();}
  return meta;
 });
}
export function postgresEnvironment(url:string,caFile?:string){
 const u=new URL(url);if(!['postgres:','postgresql:'].includes(u.protocol)||u.search||u.hash||!u.hostname||u.pathname==='/')throw new Error('Use a PostgreSQL URL without connection options for backups');
 return {...process.env,PGHOST:u.hostname,PGPORT:u.port||'5432',PGDATABASE:decodeURIComponent(u.pathname.slice(1)),PGUSER:decodeURIComponent(u.username)||process.env.PGUSER,PGPASSWORD:decodeURIComponent(u.password)||process.env.PGPASSWORD,PGSSLMODE:'verify-full',...(caFile?{PGSSLROOTCERT:caFile}:{}),PGOPTIONS:'-c statement_timeout=300000 -c lock_timeout=5000'};
}
function command(name:string,args:string[],env:NodeJS.ProcessEnv,input?:Readable){
 const child=spawn(name,args,{env,stdio:['pipe','pipe','pipe']});
 // Diagnostics can contain identities/SQL. Never emit raw tool output into application logs.
 child.stderr.resume();const done=new Promise<void>((resolve,reject)=>{child.on('error',reject);child.on('close',code=>code===0?resolve():reject(new Error(name+' failed; inspect privately with the database operator')));});
 const pumping=input?pipeline(input,child.stdin):Promise.resolve().then(()=>child.stdin.end());
 const complete=Promise.all([done,pumping]).then(()=>{});void complete.catch(()=>{});return {child,done:complete};
}
export async function backupPostgres(output:string,key:Buffer,env:NodeJS.ProcessEnv){
 const {child,done}=command('pg_dump',['--format=custom','--no-owner','--no-acl','--no-password'],env);
 // Publication waits for pg_dump's exit, including failures emitted after the last stdout byte.
 const source=Readable.from((async function*(){for await(const chunk of child.stdout)yield chunk;await done;})());
 try{return await encryptBackup(source,output,key,'postgres');}finally{child.kill();await done.catch(()=>{});}
}
export async function restorePostgres(input:string,key:Buffer,env:NodeJS.ProcessEnv,checkEmpty:()=>Promise<void>){
 return withVerifiedBackup(input,key,async(file,meta)=>{
  if(meta.kind!=='postgres')throw new Error('This is not a PostgreSQL backup');await checkEmpty();
  const {child,done}=command('pg_restore',['--dbname',env.PGDATABASE!,'--no-owner','--no-acl','--no-password','--single-transaction','--exit-on-error'],env,fs.createReadStream(file));child.stdout.resume();await done;return meta;
 });
}
