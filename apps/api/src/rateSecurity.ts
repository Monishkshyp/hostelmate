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

/** Escalating lockout that retains a rolling failure count until its longer abuse window expires. */
export async function progressiveFailureBudget(q:Q,key:string,threshold:number,windowMs:number,baseLockMs:number,maxLockMs:number){
 await q.query(`INSERT INTO auth_failure_limits(key_hash,hits,expires_at,locked_until) VALUES($1,0,clock_timestamp()+($2||' milliseconds')::interval,NULL)
   ON CONFLICT(key_hash) DO NOTHING`,[key,String(windowMs)]);
 await q.query('SELECT key_hash FROM auth_failure_limits WHERE key_hash=$1 FOR UPDATE',[key]);
 // All comparisons use the database clock, so instances with skewed clocks agree on every lock.
 await q.query(`UPDATE auth_failure_limits SET hits=0,expires_at=clock_timestamp()+($2||' milliseconds')::interval,locked_until=NULL WHERE key_hash=$1 AND expires_at<=clock_timestamp()`,[key,String(windowMs)]);
 const row=(await q.query(`SELECT CASE WHEN locked_until>clock_timestamp() THEN ceil(extract(epoch FROM locked_until-clock_timestamp()))::int ELSE 0 END retry FROM auth_failure_limits WHERE key_hash=$1`,[key])).rows[0];
 const retryAfterSeconds=Math.max(0,Number(row.retry));
 return {blocked:retryAfterSeconds>0,retryAfterSeconds,fail:async()=>{
  const updated=(await q.query('UPDATE auth_failure_limits SET hits=hits+1 WHERE key_hash=$1 RETURNING hits',[key])).rows[0];
  if(updated.hits>=threshold){
   const delay=Math.min(maxLockMs,baseLockMs*2**Math.min(12,updated.hits-threshold));
   await q.query('UPDATE auth_failure_limits SET locked_until=clock_timestamp()+($2||\' milliseconds\')::interval WHERE key_hash=$1',[key,String(delay)]);
  }
 }};
}
