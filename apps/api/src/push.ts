import crypto from 'node:crypto';
import type {Db,Q} from './db.ts';
import {validSession} from './sessionSecurity.ts';

/**
 * Phone notifications over Web Push (no third-party account). Every in-app notice is also queued for the
 * phones that opted in; delivery is best effort and the in-app inbox stays the source of truth.
 */
export type PushKeys={publicKey:string;privateKey:string};
export type PushTarget={endpoint:string;p256dh:string;auth:string};
export type PushSender=(target:PushTarget,payload:string)=>Promise<void>;
export class PushGone extends Error{}           // the browser dropped the subscription (404/410)

const P256_ORDER=BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
/** VAPID keys derived from APP_SECRET, so deployments need no extra secret and keys survive restarts. */
export function vapidKeys(secret:string):PushKeys{
 for(let i=0;;i++){
  const d=Buffer.from(crypto.hkdfSync('sha256',secret,'hostelmate',`web-push-vapid:${i}`,32));
  const n=BigInt('0x'+d.toString('hex'));
  if(n===0n||n>=P256_ORDER)continue;
  const ecdh=crypto.createECDH('prime256v1');ecdh.setPrivateKey(d);
  return {publicKey:ecdh.getPublicKey().toString('base64url'),privateKey:d.toString('base64url')};
 }
}

// Only real browser push services; anything else would let a caller make the server send requests to arbitrary hosts.
const PUSH_HOSTS=[/^fcm\.googleapis\.com$/,/^android\.googleapis\.com$/,/^updates\.push\.services\.mozilla\.com$/,/^push\.services\.mozilla\.com$/,/^[a-z0-9-]+\.push\.apple\.com$/,/^[a-z0-9-]+\.notify\.windows\.com$/];
const B64URL=/^[A-Za-z0-9_-]+={0,2}$/;
export function validSubscription(s:any):PushTarget|null{
 if(!s||typeof s.endpoint!=='string'||typeof s.keys?.p256dh!=='string'||typeof s.keys?.auth!=='string')return null;
 let u:URL;try{u=new URL(s.endpoint);}catch{return null;}
 if(u.protocol!=='https:'||u.port||u.username||u.password||!PUSH_HOSTS.some(r=>r.test(u.hostname))||s.endpoint.length>1000)return null;
 const {p256dh,auth}=s.keys;
 if(!B64URL.test(p256dh)||!B64URL.test(auth)||p256dh.length<40||p256dh.length>200||auth.length<10||auth.length>60)return null;
 if(Buffer.from(p256dh,'base64url').length!==65||Buffer.from(auth,'base64url').length!==16)return null;
 return {endpoint:s.endpoint,p256dh,auth};
}

export async function saveSubscription(q:Q,p:{accountId:string;sessionId:string;target:PushTarget;now:Date}){
 // A phone moving to another account or sign-in must never receive notices queued for the previous one.
 await q.query(`DELETE FROM push_outbox WHERE subscription_id IN (SELECT id FROM push_subscriptions WHERE endpoint=$1 AND (account_id<>$2 OR session_id<>$3))`,
  [p.target.endpoint,p.accountId,p.sessionId]);
 await q.query(`INSERT INTO push_subscriptions(account_id,session_id,endpoint,p256dh,auth,created_at) VALUES($1,$2,$3,$4,$5,$6)
  ON CONFLICT(endpoint) DO UPDATE SET account_id=EXCLUDED.account_id,session_id=EXCLUDED.session_id,p256dh=EXCLUDED.p256dh,auth=EXCLUDED.auth,failures=0`,
  [p.accountId,p.sessionId,p.target.endpoint,p.target.p256dh,p.target.auth,p.now.toISOString()]);
 // Keep at most 10 phones per account; the oldest go first.
 await q.query(`DELETE FROM push_subscriptions WHERE id IN (SELECT id FROM push_subscriptions WHERE account_id=$1 ORDER BY created_at DESC OFFSET 10)`,[p.accountId]);
}
export const removeSubscription=(q:Q,accountId:string,endpoint:string)=>q.query('DELETE FROM push_subscriptions WHERE account_id=$1 AND endpoint=$2',[accountId,endpoint]);
export const removeSessionSubscriptions=(q:Q,sessionId:string)=>q.query('DELETE FROM push_subscriptions WHERE session_id=$1',[sessionId]);

// The same sign-in rule the rest of the app uses (revoked, absolute and idle limits, account still approved),
// applied when queueing and again just before sending. Aliases: ps = subscription, s = session, a = account.
let sessionCapMs=30*24*3600_000;
/** Set once from config so push uses the same overall session cap as HTTP sign-in. */
export const setPushSessionCap=(ms:number)=>{sessionCapMs=ms;};
const live=(param:number)=>`JOIN sessions s ON s.id=ps.session_id JOIN accounts a ON a.id=s.account_id AND a.id=ps.account_id
  WHERE ${validSession.replaceAll('$2::bigint',`$${param}::bigint`)}`;
const TTL_MS=6*3600_000;
const clip=(s:string,n:number)=>s.length>n?s.slice(0,n-1)+'…':s;

/** Queue a notice for every opted-in phone that may see it (same audience rules as GET /api/notifications). */
export async function queueNotice(q:Q,n:{id:string;audience:string;studentId?:string|null;hostelId?:string|null;kind:string;title:string;body:string;now:Date}){
 await q.query(`INSERT INTO push_outbox(subscription_id,notification_id,title,body,tag,created_at,available_at,expires_at)
  SELECT ps.id,$1,$2,$3,$4,$5,$5,$6 FROM push_subscriptions ps ${live(10)}
  AND a.role=$7 AND (($7='student' AND a.student_id=$8) OR ($7<>'student' AND (a.hostel_id=$9 OR ($7='admin' AND $9::text IS NULL))))`,
  [n.id,clip(n.title,120),clip(n.body,400),clip(`hm-${n.kind}`,120),n.now.toISOString(),new Date(+n.now+TTL_MS).toISOString(),n.audience,n.studentId??null,n.hostelId??null,String(sessionCapMs)]);
}
export async function queueTest(q:Q,accountId:string,now:Date){
 const r=await q.query(`INSERT INTO push_outbox(subscription_id,title,body,tag,created_at,available_at,expires_at)
  SELECT ps.id,'Notifications are on','You will get Hostel Mate alerts on this phone.','hm-test',$3,$3,$4 FROM push_subscriptions ps ${live(2)} AND ps.account_id=$1 RETURNING id`,
  [accountId,String(sessionCapMs),now.toISOString(),new Date(+now+600_000).toISOString()]);
 return r.rows.length;
}

/** Sends up to `limit` queued messages. Returns how many were attempted. */
export async function deliverPush(db:Db,send:PushSender,limit=20):Promise<number>{
 const rows=await db.tx(async q=>{
  await q.query('DELETE FROM push_outbox WHERE expires_at<=clock_timestamp()');
  // A phone whose sign-in ended must not receive more notices.
  await q.query(`DELETE FROM push_outbox o WHERE NOT EXISTS(SELECT 1 FROM push_subscriptions ps ${live(1)} AND ps.id=o.subscription_id)`,[String(sessionCapMs)]);
  const r=(await q.query(`SELECT o.id,o.title,o.body,o.tag,o.attempts,s.id sub,s.endpoint,s.p256dh,s.auth FROM push_outbox o JOIN push_subscriptions s ON s.id=o.subscription_id
   WHERE o.available_at<=clock_timestamp() AND (o.lease_until IS NULL OR o.lease_until<=clock_timestamp()) ORDER BY o.created_at LIMIT $1 FOR UPDATE OF o SKIP LOCKED`,[limit])).rows;
  for(const x of r)await q.query(`UPDATE push_outbox SET lease_until=clock_timestamp()+interval '60 seconds',attempts=attempts+1 WHERE id=$1`,[x.id]);
  return r;
 });
 for(const x of rows){
  try{
   await send({endpoint:x.endpoint,p256dh:x.p256dh,auth:x.auth},JSON.stringify({title:x.title,body:x.body,tag:x.tag,url:'/'}));
   await db.query('DELETE FROM push_outbox WHERE id=$1',[x.id]);
   await db.query('UPDATE push_subscriptions SET last_success_at=clock_timestamp(),failures=0 WHERE id=$1',[x.sub]);
  }catch(e){
   if(e instanceof PushGone){await db.query('DELETE FROM push_subscriptions WHERE id=$1',[x.sub]);continue;}
   if(x.attempts+1>=5)await db.query('DELETE FROM push_outbox WHERE id=$1',[x.id]);
   else await db.query(`UPDATE push_outbox SET lease_until=NULL,available_at=clock_timestamp()+($2||' milliseconds')::interval WHERE id=$1`,[x.id,String(15_000*2**x.attempts)]);
   await db.query('UPDATE push_subscriptions SET failures=failures+1 WHERE id=$1',[x.sub]);
  }
 }
 return rows.length;
}

export function startPushWorker(db:Db,send:PushSender,onFailure:(e:unknown)=>void){
 let running:Promise<unknown>|null=null;
 const tick=()=>{if(!running)running=deliverPush(db,send).catch(onFailure).finally(()=>{running=null;});};
 const timer=setInterval(tick,2000);timer.unref();tick();
 return async()=>{clearInterval(timer);if(running)await running;};
}

/** Real sender using the web-push library (RFC 8291 encryption, VAPID signing). */
export async function webPushSender(keys:PushKeys,subject:string):Promise<PushSender>{
 const webpush=(await import('web-push')) as any;
 return async(t,payload)=>{
  try{
   await webpush.sendNotification({endpoint:t.endpoint,keys:{p256dh:t.p256dh,auth:t.auth}},payload,
    {vapidDetails:{subject,publicKey:keys.publicKey,privateKey:keys.privateKey},TTL:Math.floor(TTL_MS/1000),urgency:'high',timeout:10_000});
  }catch(e:any){if(e?.statusCode===404||e?.statusCode===410)throw new PushGone();throw e;}
 };
}
