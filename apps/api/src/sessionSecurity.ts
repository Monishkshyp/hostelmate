import type {Q} from './db.ts';

export type Role='student'|'security'|'mess'|'admin'|'transport';
const HOUR=3600_000,DAY=24*HOUR;
export const SESSION_POLICY:Record<Role,{absoluteMs:number;idleMs:number}>={
 student:{absoluteMs:30*DAY,idleMs:7*DAY},
 security:{absoluteMs:12*HOUR,idleMs:2*HOUR},
 mess:{absoluteMs:12*HOUR,idleMs:2*HOUR},
 admin:{absoluteMs:8*HOUR,idleMs:15*60_000},
 transport:{absoluteMs:12*HOUR,idleMs:2*HOUR},
};
// SQL fragments contain only source-controlled role names/numbers. User input remains parameterized.
const roleCase=(field:'absoluteMs'|'idleMs')=>'CASE a.role '+Object.entries(SESSION_POLICY).map(([role,p])=>`WHEN '${role}' THEN ${p[field]}`).join(' ')+' ELSE 0 END';
export const absoluteUntil=`LEAST(s.expires_at,s.created_at+LEAST($2::bigint,${roleCase('absoluteMs')})*interval '1 millisecond')`;
export const eligibleAccount=`a.status='active'
 AND EXISTS(SELECT 1 FROM approved_accounts aa WHERE aa.email=a.email AND aa.role=a.role AND aa.student_id IS NOT DISTINCT FROM a.student_id AND aa.hostel_id IS NOT DISTINCT FROM a.hostel_id)
 AND (a.role<>'student' OR EXISTS(SELECT 1 FROM students st JOIN student_assignments sa ON sa.student_id=st.id AND sa.effective_to IS NULL WHERE st.id=a.student_id AND st.status='active'))`;
export const validSession=`s.revoked_at IS NULL AND ${eligibleAccount} AND ${absoluteUntil}>clock_timestamp()
 AND s.last_seen_at+(${roleCase('idleMs')})*interval '1 millisecond'>clock_timestamp()`;
export class SessionFault extends Error{
 constructor(public statusCode:number,public code:string,message:string){super(message);}
}
export async function lockAccounts(q:Q,ids:string[]){
 // A deterministic order also supports two administrators revoking each other's sessions.
 await q.query('SELECT id FROM accounts WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',[ids]);
}
export async function readSession(q:Q,tokenHash:string,capMs:number){
 return (await q.query(`SELECT s.id sid,s.password_reset_ok_until ok,a.id aid,a.email,a.role,a.student_id,a.hostel_id,a.password_hash,
  (m.secret_cipher IS NOT NULL) mfa_enabled,
  (m.secret_cipher IS NOT NULL AND s.mfa_version=m.version AND s.mfa_verified_at IS NOT NULL) mfa_verified,
  (s.mfa_version=m.version AND s.mfa_verified_at>clock_timestamp()-interval '15 minutes') mfa_fresh,
  s.password_verified_at>clock_timestamp()-interval '15 minutes' password_fresh,
  s.email_proved_at>clock_timestamp()-interval '15 minutes' email_fresh,
  s.created_at>clock_timestamp()-interval '15 minutes' fresh,${absoluteUntil} absolute_until
  FROM sessions s JOIN accounts a ON a.id=s.account_id LEFT JOIN admin_mfa m ON m.account_id=a.id WHERE s.token_hash=$1 AND ${validSession}`,[tokenHash,String(capMs)])).rows[0];
}
export async function touchSession(q:Q,tokenHash:string,capMs:number){
 return (await q.query(`UPDATE sessions s SET last_seen_at=clock_timestamp() FROM accounts a
  WHERE a.id=s.account_id AND s.token_hash=$1 AND ${validSession} RETURNING s.id`,[tokenHash,String(capMs)])).rows.length===1;
}
export async function activeDuty(q:Q,hostelId:string,capMs:number){
 return (await q.query(`SELECT d.session_id,d.account_id,d.started_at FROM duty_assignments d
  JOIN sessions s ON s.id=d.session_id JOIN accounts a ON a.id=s.account_id
  WHERE d.hostel_id=$1 AND a.role='security' AND a.hostel_id=d.hostel_id AND d.account_id=a.id AND ${validSession}`,[hostelId,String(capMs)])).rows[0];
}
