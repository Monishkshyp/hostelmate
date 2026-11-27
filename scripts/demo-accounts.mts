// Optional local-demo fixture: creates only fictional example.com accounts; never changes an existing password.
import {loadConfig} from '../apps/api/src/config.ts';
import {openDb,migrate} from '../apps/api/src/db.ts';
import {hashPassword} from '../apps/api/src/crypto.ts';
const cfg=loadConfig();if(cfg.env==='production')throw new Error('Demo account setup is unavailable in production.');
const db=await openDb(cfg);
try{
 await migrate(db);
 const rows=(await db.query('SELECT email FROM approved_accounts')).rows;
 if(rows.some(r=>!r.email.endsWith('@example.com')))throw new Error('This helper accepts fictional example.com accounts only.');
 const password=await hashPassword('Demo hostel mate 2026!');
 const result=await db.query(`INSERT INTO accounts(email,role,student_id,hostel_id,email_verified_at,password_hash)
   SELECT email,role,student_id,hostel_id,now(),$1 FROM approved_accounts ON CONFLICT(email) DO NOTHING RETURNING id`,[password]);
 console.log(`Created ${result.rows.length} missing fictional demo accounts. Existing passwords were unchanged.`);
}finally{await db.close();}
