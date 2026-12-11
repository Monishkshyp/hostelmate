import type {Db} from '../../src/db.ts';
import {hmac} from '../../src/crypto.ts';
import {encryptMfa,newMfaSecret} from '../../src/mfa.ts';

// Fixture-only setup for tests whose subject is not MFA. Real MFA flow/denial tests never call this helper.
export async function authorizeFixtureAdmin(db:Db,master:string,cookie:string){
 const row=(await db.query(`SELECT s.id,a.id account_id FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE s.token_hash=$1 AND a.role='admin'`,[hmac(master,'session',cookie.slice(4))])).rows[0];
 if(!row)return;
 await db.query('INSERT INTO admin_mfa(account_id,secret_cipher,version) VALUES($1,$2,1) ON CONFLICT(account_id) DO NOTHING',[row.account_id,encryptMfa(master,row.account_id,newMfaSecret())]);
 await db.query('UPDATE sessions SET mfa_verified_at=clock_timestamp(),mfa_version=1,password_verified_at=clock_timestamp() WHERE id=$1',[row.id]);
}
