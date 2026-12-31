import crypto from 'node:crypto';
import {SESv2Client,SendEmailCommand} from '@aws-sdk/client-sesv2';
import type {Config} from './config.ts';
import type {Db} from './db.ts';
import type {EmailProvider} from './email.ts';
import {seal,unseal} from './sealed.ts';

type Message={to:string;subject:string;body:string};
export type MailSender=(message:Message,signal:AbortSignal)=>Promise<void>;
export function queuedMail(cfg:Config):EmailProvider{return {async send(q,to,subject,body){
 const kind=subject==='Your verification code'?'otp':subject==='Your hostel gate PIN'?'pin':subject==='Your password was changed'?'notice':null;
 if(!kind)throw new Error('Unclassified credential email');
 const r=(await q.query(kind==='notice'?`SELECT a.id,clock_timestamp()+interval '24 hours' expires_at FROM accounts a WHERE a.email=$1`:kind==='otp'?`SELECT id,expires_at FROM email_otps WHERE email=$1 AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1`:
  `SELECT gp.id,es.expires_at FROM gate_pins gp JOIN students st ON st.id=gp.student_id JOIN enrolment_sessions es ON es.id=gp.enrolment_session_id WHERE st.email=$1 AND gp.status='pending' ORDER BY gp.issued_at DESC LIMIT 1`,[to])).rows[0];
 if(!r)throw new Error('Missing email credential');
 const id=crypto.randomUUID();await q.query('INSERT INTO email_outbox(id,payload,credential_kind,credential_id,expires_at) VALUES($1,$2,$3,$4,$5)',[id,seal(cfg.secret,'mail-queue',id,JSON.stringify({to,subject,body})),kind,r.id,r.expires_at]);
}};}
export function sesSender(cfg:Config):{send:MailSender;close:()=>void}{
 const client=new SESv2Client({region:cfg.awsRegion,maxAttempts:1});
 return {send:async(m,signal)=>{await client.send(new SendEmailCommand({FromEmailAddress:cfg.emailFrom,Destination:{ToAddresses:[m.to]},Content:{Simple:{Subject:{Data:m.subject,Charset:'UTF-8'},Body:{Text:{Data:m.body,Charset:'UTF-8'}}}}}),{abortSignal:signal});},close:()=>client.destroy()};
}
/** Leases make worker restarts recoverable. A crash after SES acceptance may duplicate a message. */
export async function deliverNext(db:Db,master:string,send:MailSender):Promise<boolean>{
 const lease=crypto.randomUUID();
 const claim=()=>db.tx(async q=>{
  await q.query("UPDATE email_outbox SET status='expired',payload=NULL,completed_at=clock_timestamp() WHERE status IN ('pending','sending') AND expires_at<=clock_timestamp()");
  const r=(await q.query(`SELECT * FROM email_outbox WHERE (status='pending' OR (status='sending' AND lease_until<=clock_timestamp())) AND available_at<=clock_timestamp() ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED`)).rows[0];
  if(!r)return 'empty' as const;
  const live=(await q.query(r.credential_kind==='notice'?`SELECT 1 WHERE $1::uuid IS NOT NULL`:r.credential_kind==='otp'?`SELECT 1 FROM email_otps WHERE id=$1 AND consumed_at IS NULL AND attempts<5 AND expires_at>clock_timestamp()`:
   `SELECT 1 FROM gate_pins gp JOIN enrolment_sessions es ON es.id=gp.enrolment_session_id WHERE gp.id=$1 AND gp.status='pending' AND es.status='authorised' AND es.expires_at>clock_timestamp()`,[r.credential_id])).rows.length;
  if(!live||r.attempts>=5){await q.query("UPDATE email_outbox SET status=$2,payload=NULL,completed_at=clock_timestamp() WHERE id=$1",[r.id,live?'failed':'expired']);return 'skipped' as const;}
  await q.query("UPDATE email_outbox SET status='sending',attempts=attempts+1,lease_token=$2,lease_until=clock_timestamp()+interval '60 seconds' WHERE id=$1",[r.id,lease]);return r;
 });
 // A code replaced by a resend is dropped here without using up a sending slot.
 let row=await claim();while(row==='skipped')row=await claim();
 if(row==='empty')return false;
 try{
  const message=JSON.parse(unseal(master,'mail-queue',row.id,row.payload)) as Message;
  await send(message,AbortSignal.timeout(15000));
  await db.query("UPDATE email_outbox SET status='sent',payload=NULL,completed_at=clock_timestamp(),lease_token=NULL,lease_until=NULL WHERE id=$1 AND lease_token=$2",[row.id,lease]);
 }catch{
  const terminal=row.attempts+1>=5;
  await db.query(`UPDATE email_outbox SET status=$3,payload=CASE WHEN $4 THEN NULL ELSE payload END,completed_at=CASE WHEN $4 THEN clock_timestamp() ELSE NULL END,
    available_at=clock_timestamp()+($5||' milliseconds')::interval,lease_token=NULL,lease_until=NULL WHERE id=$1 AND lease_token=$2`,[row.id,lease,terminal?'failed':'pending',terminal,String(Math.min(600000,30000*2**row.attempts))]);
 }
 return true;
}
/**
 * Starts at most `perSecond` emails each second, a few at a time because each one waits on the network.
 * An empty queue is checked once a second, whatever the rate.
 */
export function startMailWorker(db:Db,master:string,send:MailSender,onFailure:()=>void,perSecond=1){
 const every=1000/perSecond,together=Math.min(5,perSecond),running=new Set<Promise<unknown>>();let quietUntil=0;
 const tick=()=>{
  const now=performance.now();if(running.size>=together||now+every/2<quietUntil)return;
  const work:Promise<unknown>=deliverNext(db,master,send).then(found=>{if(!found)quietUntil=now+1000;}).catch(onFailure).finally(()=>{running.delete(work);});
  running.add(work);
 };
 const timer=setInterval(tick,every);timer.unref();tick();
 return async()=>{clearInterval(timer);await Promise.all(running);};
}
