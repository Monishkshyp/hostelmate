import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import crypto from 'node:crypto';
import { ROOT } from './config.ts';

export interface Q {
  query<T = any>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  exec(sql: string): Promise<void>;
}
export interface Db extends Q {
  tx<T>(fn: (q: Q) => Promise<T>): Promise<T>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
  kind: 'postgres' | 'pglite';
}

export function poolOptions(opts:{databaseUrl?:string;env?:string;databaseCaFile?:string}):pg.PoolConfig{
  if(opts.databaseUrl){
    let u:URL;try{u=new URL(opts.databaseUrl);}catch{throw new Error('Invalid database connection configuration');}
    // URL errors carry an `input` property that can expose credentials in startup/CLI diagnostics.
    if(!['postgres:','postgresql:'].includes(u.protocol))throw new Error('Invalid database connection protocol');
    if(opts.env==='production'&&[...u.searchParams.keys()].some(k=>k!=='application_name'))throw new Error('Production DATABASE_URL must not override TLS or connection settings');
  }
  return {connectionString:opts.databaseUrl,max:10,connectionTimeoutMillis:5000,statement_timeout:5000,lock_timeout:3000,idle_in_transaction_session_timeout:10000,
    ...(opts.env==='production'?{ssl:{rejectUnauthorized:true,...(opts.databaseCaFile?{ca:fs.readFileSync(opts.databaseCaFile,'utf8')}:{})}}:{})};
}
export async function openDb(opts: { databaseUrl?: string; dataDir: string; memory?: boolean; env?:string; databaseCaFile?:string }): Promise<Db> {
  if(opts.env==='production'&&!opts.databaseUrl)throw new Error('Production requires PostgreSQL');
  if (opts.databaseUrl) {
    const pool = new pg.Pool(poolOptions(opts));
    return {
      kind: 'postgres',
      query: (s, p) => pool.query(s, p as any[]) as any,
      exec: async (s) => { await pool.query(s); },
      close: () => pool.end(),
      async tx(fn) {
        const c = await pool.connect();
        try { await c.query('BEGIN'); const r = await fn({ query: (s, p) => c.query(s, p as any[]) as any, exec: async (s) => { await c.query(s); } }); await c.query('COMMIT'); return r; }
        catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
      },
    };
  }
  let dir: string | undefined, release=()=>{};
  if (!opts.memory) {
    dir=path.join(opts.dataDir,'pgdata');fs.mkdirSync(dir,{recursive:true,mode:0o700});
    // Embedded PGlite must have exactly one owning process. PostgreSQL pools do not use this lock.
    const lock=path.join(opts.dataDir,'pglite.lock'),owner=path.join(lock,'owner.json'),nonce=crypto.randomUUID();
    if(fs.existsSync(lock)){
      let stale=false;
      try{const pid=JSON.parse(fs.readFileSync(owner,'utf8')).pid;try{process.kill(pid,0);}catch(e:any){stale=e.code==='ESRCH';}}catch{}
      if(stale)fs.rmSync(lock,{recursive:true});
    }
    try{fs.mkdirSync(lock,{mode:0o700});}catch{throw new Error('Local database is already in use. Stop the existing project server before starting another server, seeding, or restoring.');}
    fs.writeFileSync(owner,JSON.stringify({pid:process.pid,nonce}),{mode:0o600});
    release=()=>{try{if(JSON.parse(fs.readFileSync(owner,'utf8')).nonce===nonce)fs.rmSync(lock,{recursive:true});}catch{}};
  }
  let lite:PGlite;
  try{lite=new PGlite(dir);await lite.waitReady;}catch(e){release();throw e;}
  return {
    kind: 'pglite',
    query: (s, p) => lite.query(s, p as any[]) as any,
    exec: async (s) => { await lite.exec(s); },
    close: async () => {try{await lite.close();}finally{release();}},
    tx: (fn) => lite.transaction((t) => fn({ query: (s, p) => t.query(s, p as any[]) as any, exec: async (s) => { await t.exec(s); } })),
  };
}

export async function checkProductionDb(db:Db){
  if(db.kind!=='postgres')throw new Error('Production requires PostgreSQL');
  const role=(await db.query(`SELECT rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls AS unsafe FROM pg_roles WHERE rolname=current_user`)).rows[0];
  const unsafe=(await db.query(`SELECT 1 FROM pg_roles WHERE rolname IN ('pg_read_server_files','pg_write_server_files','pg_execute_server_program','pg_read_all_data','pg_write_all_data') AND pg_has_role(current_user,oid,'MEMBER')
    UNION ALL SELECT 1 FROM pg_namespace WHERE nspname=current_schema() AND (pg_has_role(current_user,nspowner,'MEMBER') OR has_schema_privilege(current_user,oid,'CREATE'))
    UNION ALL SELECT 1 FROM pg_class WHERE relnamespace=current_schema()::regnamespace AND relkind IN ('r','p') AND pg_has_role(current_user,relowner,'MEMBER')
    UNION ALL SELECT 1 WHERE has_database_privilege(current_user,current_database(),'CREATE') OR has_database_privilege(current_user,current_database(),'TEMP')
    LIMIT 1`)).rows.length;
  if(!role||role.unsafe||unsafe)throw new Error('Production database role has owner or administrative privileges');
  for(const table of ['audit_log','gate_events']){
    const r=(await db.query('SELECT has_table_privilege(current_user,$1,\'UPDATE,DELETE,TRUNCATE,TRIGGER\') AS unsafe',[table])).rows[0];
    if(r.unsafe)throw new Error('Production append-only tables require restricted grants');
  }
  const expected=fs.readdirSync(path.join(ROOT,'database/migrations')).filter(f=>f.endsWith('.sql'));
  const applied=new Set((await db.query('SELECT name FROM schema_migrations')).rows.map(r=>r.name));
  if(expected.some(f=>!applied.has(f)))throw new Error('Apply pending migrations with the separate migration role before starting');
  if((await db.query('SELECT 1 FROM dev_outbox LIMIT 1')).rows.length)throw new Error('Remove development mailbox contents before production');
}

export async function migrate(db: Db): Promise<string[]> {
  await db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const dir = path.join(ROOT, 'database/migrations');
  const applied = new Set((await db.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map(r => r.name));
  const ran: string[] = [];
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    if (applied.has(f)) continue;
    await db.tx(async (q) => {
      await q.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
      await q.query('INSERT INTO schema_migrations(name) VALUES ($1)', [f]);
    });
    ran.push(f);
  }
  return ran;
}
