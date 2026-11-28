import type { Q } from './db.ts';

/** Atomic fixed-window quota, shared by every process using this database. Keys are keyed hashes. */
export async function consumeOtpQuota(q:Q,key:string,limit:number,windowMs:number) {
 const r=await q.query(`INSERT INTO auth_rate_limits(key_hash,hits,window_started,expires_at)
   VALUES($1,1,now(),now()+($3||' milliseconds')::interval)
   ON CONFLICT(key_hash) DO UPDATE SET
     hits=CASE WHEN auth_rate_limits.expires_at<=now() THEN 1 ELSE auth_rate_limits.hits+1 END,
     window_started=CASE WHEN auth_rate_limits.expires_at<=now() THEN now() ELSE auth_rate_limits.window_started END,
     expires_at=CASE WHEN auth_rate_limits.expires_at<=now() THEN now()+($3||' milliseconds')::interval ELSE auth_rate_limits.expires_at END
   WHERE auth_rate_limits.expires_at<=now() OR auth_rate_limits.hits<$2 RETURNING hits`,[key,limit,String(windowMs)]);
 return r.rows.length===1;
}
export async function lockOtpSubject(q:Q,key:string) {
 await q.query('INSERT INTO otp_subjects(key_hash) VALUES($1) ON CONFLICT DO NOTHING',[key]);
 await q.query('SELECT key_hash FROM otp_subjects WHERE key_hash=$1 FOR UPDATE',[key]);
}
export const clearDemoOtp = (q:Q,email:string) => q.query("DELETE FROM dev_outbox WHERE to_email=$1 AND subject='Your verification code'",[email]);

/** Retention uses wall-clock DB time; expired hashes/counters are retained at most a day plus one sweep. */
export async function cleanupOtpState(q:Q,ttlMs:number):Promise<void> {
 await q.query("DELETE FROM dev_outbox WHERE subject='Your verification code' AND created_at<=clock_timestamp()-($1||' milliseconds')::interval",[String(ttlMs)]);
 await q.query("UPDATE admin_mfa SET pending_cipher=NULL,pending_session=NULL,pending_expires_at=NULL WHERE pending_expires_at<=clock_timestamp()");
 await q.query("DELETE FROM auth_failure_limits WHERE expires_at<clock_timestamp()-interval '1 day'");
 await q.query("DELETE FROM auth_rate_limits WHERE expires_at<clock_timestamp()-interval '1 day'");
 await q.query("DELETE FROM security_counters WHERE bucket<date_trunc('hour',clock_timestamp(),'UTC')-interval '7 days'");
 await q.query("DELETE FROM email_outbox WHERE completed_at<clock_timestamp()-interval '7 days'");
 await q.query("DELETE FROM email_otps WHERE expires_at<clock_timestamp()-interval '1 day'");
}
