import type {Q} from './db.ts';
/** Caller holds this row until its transaction commits, including the failure increment. */
export async function failureBudget(q:Q,key:string,limit:number,windowMs:number){
 await q.query(`INSERT INTO auth_failure_limits(key_hash,hits,expires_at) VALUES($1,0,clock_timestamp()+($2||' milliseconds')::interval)
 ON CONFLICT(key_hash) DO NOTHING`,[key,String(windowMs)]);
 await q.query('SELECT key_hash FROM auth_failure_limits WHERE key_hash=$1 FOR UPDATE',[key]);
 await q.query("UPDATE auth_failure_limits SET hits=0,expires_at=clock_timestamp()+($2||' milliseconds')::interval WHERE key_hash=$1 AND expires_at<=clock_timestamp()",[key,String(windowMs)]);
 const row=(await q.query('SELECT hits FROM auth_failure_limits WHERE key_hash=$1',[key])).rows[0];
 return {blocked:row.hits>=limit,fail:()=>q.query('UPDATE auth_failure_limits SET hits=hits+1 WHERE key_hash=$1',[key])};
}
