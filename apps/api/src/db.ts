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

export async function openDb(opts: { databaseUrl?: string; dataDir: string; memory?: boolean }): Promise<Db> {
  if (opts.databaseUrl) {
    const pool = new pg.Pool({ connectionString: opts.databaseUrl });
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
