import {createBackupKey,readBackupKey,backupLocal,restoreLocal,backupPostgres,restorePostgres,postgresEnvironment} from '../apps/api/src/backup.ts';
import {openDb} from '../apps/api/src/db.ts';

const [cmd,...args]=process.argv.slice(2);
try{
 if(cmd==='keygen'){if(args.length!==1)throw new Error('keygen requires a private key-file path');createBackupKey(args[0]);console.log('Backup key created. Store a separate offline copy; never commit it.');}
 else{
  if(!process.env.BACKUP_KEY_FILE)throw new Error('BACKUP_KEY_FILE is required');const key=readBackupKey(process.env.BACKUP_KEY_FILE);
  try{
   if(cmd==='local'&&args.length===2)await backupLocal(args[0],args[1],key);
   else if(cmd==='restore-local'&&args.length===2)await restoreLocal(args[0],args[1],key);
   else if((cmd==='postgres'||cmd==='restore-postgres')&&args.length===1){
    const url=process.env.BACKUP_DATABASE_URL;if(!url)throw new Error('BACKUP_DATABASE_URL is required');const env=postgresEnvironment(url,process.env.DB_CA_FILE);
    if(cmd==='postgres')await backupPostgres(args[0],key,env);
    else await restorePostgres(args[0],key,env,async()=>{
     const db=await openDb({databaseUrl:url,env:'production',databaseCaFile:process.env.DB_CA_FILE,dataDir:'/unused'});
     try{if((await db.query("SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' AND c.relkind IN ('r','p','v','m','S','f') LIMIT 1")).rows.length)throw new Error('Restore requires a new empty dedicated database, isolated from application traffic');}finally{await db.close();}
    });
   }else throw new Error('Usage: keygen key-file | local data-dir output | restore-local input NEW-data-dir | postgres output | restore-postgres input');
   console.log('Backup operation completed. Verify a restore before relying on a backup.');
  }finally{key.fill(0);}
 }
}catch{console.error('Backup operation failed. Check private paths, key permissions, stopped local database, archive integrity and database/operator configuration. No existing destination is intentionally overwritten.');process.exitCode=1;}
