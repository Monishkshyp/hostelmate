import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import type { Config } from './config.ts';
import {installMonitoring,recordSecurityEvent,securitySummary} from './monitoring.ts';
import {progressiveFailureBudget} from './rateSecurity.ts';
import {installHttpSecurity,directLoopbackRequest,sessionCookie} from './httpSecurity.ts';
import {AuthBusyError} from './crypto.ts';
import type { Db, Q } from './db.ts';
import {encryptMfa,decryptMfa,newMfaSecret,totp,verifyTotp,newRecoveryCodes,normalizeRecovery} from './mfa.ts';
import { SESSION_POLICY,eligibleAccount,SessionFault,lockAccounts,readSession,touchSession,activeDuty, type Role } from './sessionSecurity.ts';
import { consumeOtpQuota, lockOtpSubject, clearDemoOtp, cleanupOtpState } from './otpSecurity.ts';
import { devOutbox, type EmailProvider } from './email.ts';
import { bus, publish, type LiveEvent } from './bus.ts';
import { STATUSES, GUARD_TRANSITIONS, MAX_REOPENS, MAX_OPEN_PER_STUDENT, MAX_NEW_PER_HOUR, UUID, SERVICE_CONTACTS, COMPLAINT_SELECT, parseNew, parseOptionalText, clean, studentView, securityView } from './complaints.ts';
import * as bus_ from './transport.ts';
import * as push_ from './push.ts';
import { movementLock } from './movementLock.ts';
import { visitorNetwork, collegeNetworks, NETWORK_LIMITS, NETWORK_WINDOW_MS } from './clientNetwork.ts';
import { clock, dayAt, at, validDay, dailyRoster, processDaily, createNotice } from './daily.ts';
import { OutpassError, validId, listOutpasses, openOutpass, outpassDto, createOutpass, cancelOutpass, transitionOutpass } from './outpasses.ts';
import { enrolmentCode, gatePin, hashPassword, passwordNeedsUpgrade, PASSWORD_MAX_LENGTH, hmac, normaliseCode, numericCode, randomToken, verifyPassword } from './crypto.ts';

interface Auth {
  sessionId: string; accountId: string; email: string; role: Role;
  studentId: string | null; hostelId: string | null; hasPassword: boolean; resetOk: boolean; fresh: boolean; absoluteUntil: string; mfaEnabled:boolean; mfaVerified:boolean; mfaFresh:boolean; passwordFresh:boolean; emailFresh:boolean;
}
declare module 'fastify' { interface FastifyRequest { auth?: Auth } }

const IST = 'Asia/Kolkata';
const MESS_CORRECTION_WINDOW_MS = 3 * 3600_000;
const err = (reply: FastifyReply, status: number, code: string, message: string) => reply.code(status).send({ error: code, message });
const cryptoSafeEqual=(a:string,b:string)=>/^[a-f0-9]{64}$/.test(a) && crypto.timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
const normEmail = (s: unknown) => String(s ?? '').trim().toLowerCase();

export async function buildApp(cfg: Config, db: Db, email: EmailProvider = devOutbox): Promise<FastifyInstance> {
  const emailAvailable=cfg.env!=='production'||email!==devOutbox;
  const transport:EmailProvider=emailAvailable?email:{async send(){throw new Error('A production email provider is required.');}};
  const app = Fastify({ forceCloseConnections: 'idle', bodyLimit:16384, requestTimeout:15000, connectionTimeout:10000, trustProxy:cfg.trustedProxies??false, requestIdHeader:false, logger: cfg.env === 'test' ? false : {level:'info',serializers:{req:(r:any)=>({method:r.method,route:r.routeOptions?.url}),res:(r:any)=>({statusCode:r.statusCode}),err:(e:any)=>({type:'Error',message:'redacted',stack:'',code:typeof e?.code==='string'&&/^[A-Z0-9_]{1,64}$/.test(e.code)?e.code:undefined})}} });
  await app.register(cookie);
  app.setErrorHandler((error,_req,reply)=>{
    if(error instanceof SessionFault)return err(reply,error.statusCode,error.code,error.message);
    if(error instanceof AuthBusyError)return err(reply,503,'auth_busy','Sign-in is busy. Try again shortly.');
    const status=(error as any).statusCode;
    if(status===400||status===413||status===415)return err(reply,status,'invalid_request','Invalid or oversized request.');
    app.log.error({err:error,requestId:_req.id},'Request failed');
    reply.removeHeader('set-cookie');
    return reply.code(500).send({error:'internal_error',message:'Something went wrong. Try again.',requestId:_req.id});
  });
  await cleanupOtpState(db,cfg.otpTtlMs);
  if(cfg.env!=='test'){
    let cleaning:Promise<void>|null=null;
    const retention=setInterval(()=>{
      if(!cleaning)cleaning=cleanupOtpState(db,cfg.otpTtlMs).catch(e=>app.log.error(e,'OTP cleanup failed')).finally(()=>{cleaning=null;});
    },60_000);
    retention.unref();
    app.addHook('onClose',async()=>{clearInterval(retention);if(cleaning)await cleaning;});
  }
  // Tolerate empty bodies on JSON POSTs (treated as {}); malformed JSON still returns 400.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    try { done(null, body ? JSON.parse(body as string) : {}); } catch { const e: any = new Error('Invalid JSON'); e.statusCode = 400; done(e, undefined); }
  });

  const H = (purpose: string, v: string) => hmac(cfg.secret, purpose, v);
  const deviceCookie=(c:Config,h:(p:string,v:string)=>string,email:string)=>(c.env==='production'?'__Host-':'')+'dv-'+h('login-device-name',email).slice(0,16);
  installHttpSecurity(app,cfg);
  installMonitoring(app,db);
  app.addHook('preValidation',async(req,reply)=>{
    const id=(req.params as any)?.id;if(id===undefined)return;
    const gateRoute=req.routeOptions.url?.startsWith('/api/admin/gates/')||req.routeOptions.url?.startsWith('/api/security/gates/');
    if(!(gateRoute?/^[a-zA-Z0-9_-]{1,64}$/:/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i).test(id))return err(reply,400,'bad_id','Invalid identifier.');
  });
  const appNow = (q:Q=db) => clock(q, cfg.env === 'production');
  let runningTick: Promise<any> | null = null;
  const tick = async () => {
    if (!runningTick) runningTick = appNow().then(now => processDaily(db,now)).finally(()=>{runningTick=null;});
    return runningTick;
  };
  if (cfg.env !== 'test') {
    const schedule = setInterval(()=>{ void tick().catch(e=>app.log.error(e,'Daily scheduler failed')); },30_000);
    schedule.unref();
    app.addHook('onClose',async()=>{clearInterval(schedule); if(runningTick) await runningTick;});
  }

  // ---------- auth plumbing ----------
  async function loadAuth(req: FastifyRequest,q:Q=db): Promise<Auth | null> {
    const tok=req.cookies[sessionCookie(cfg)];if(!tok)return null;
    const r=await readSession(q,H('session',tok),cfg.sessionTtlMs);if(!r)return null;
    return {sessionId:r.sid,accountId:r.aid,email:r.email,role:r.role,studentId:r.student_id,hostelId:r.hostel_id,
      hasPassword:!!r.password_hash,resetOk:!!r.ok && new Date(r.ok)>new Date(),mfaEnabled:!!r.mfa_enabled,mfaVerified:!!r.mfa_verified,mfaFresh:!!r.mfa_fresh,passwordFresh:!!r.password_fresh,emailFresh:!!r.email_fresh,fresh:r.fresh,absoluteUntil:new Date(r.absolute_until).toISOString()};
  }
  async function currentSession(req:FastifyRequest,q:Q,lockHostel=false){
    await lockAccounts(q,[req.auth!.accountId]);
    if(lockHostel)await q.query('SELECT id FROM hostels WHERE id=$1 FOR UPDATE',[req.auth!.hostelId]);
    const a=await loadAuth(req,q);
    if(!a||a.sessionId!==req.auth!.sessionId||a.role!==req.auth!.role||a.studentId!==req.auth!.studentId||a.hostelId!==req.auth!.hostelId||a.hasPassword!==req.auth!.hasPassword)throw new SessionFault(401,'unauthenticated','Your session ended. Please sign in again.');
    return a;
  }
  function setSessionCookie(reply:FastifyReply,token:string,seconds:number){
    reply.setCookie(sessionCookie(cfg),token,{httpOnly:true,sameSite:'lax',secure:cfg.env==='production',path:'/',maxAge:Math.max(0,Math.floor(seconds))});
  }
  async function rotateSession(q:Q,a:Auth){
    const token=randomToken();
    await q.query('UPDATE sessions SET token_hash=$1 WHERE id=$2 AND revoked_at IS NULL',[H('session',token),a.sessionId]);
    return token;
  }
  const needAuth = (...roles: Role[]) => async (req: FastifyRequest, reply: FastifyReply) => {
    const a = await loadAuth(req);
    if (!a) return err(reply, 401, 'unauthenticated', 'Please sign in.');
    if (roles.length && !roles.includes(a.role)) return err(reply, 403, 'forbidden', 'This account cannot use that area.');
    if (roles.length && !a.hasPassword) return err(reply, 403, 'password_needed', 'Finish creating your app password first.');
    req.auth = a;
  };
  const need=(...roles:Role[])=>async(req:FastifyRequest,reply:FastifyReply)=>{
    await needAuth(...roles)(req,reply);if(reply.sent)return;
    if(req.auth!.role==='admin'&&!req.auth!.mfaVerified)return err(reply,403,'mfa_required','Verify your authenticator before opening administration.');
  };
  async function authTx<T>(req:FastifyRequest,fn:(q:Q,a:Auth)=>Promise<T>,roles:Role[]=[],sensitive=false):Promise<T>{
    return db.tx(async q=>{
      const a=await currentSession(req,q);
      if((roles.length&&!roles.includes(a.role))||(roles.length&&!a.hasPassword))throw new SessionFault(403,'forbidden','This account cannot use that area.');
      if(a.role==='admin'&&!a.mfaVerified)throw new SessionFault(403,'mfa_required','Verify your authenticator.');
      if(sensitive&&(!a.passwordFresh||!a.mfaFresh))throw new SessionFault(403,'fresh_auth_required','Sign in again and verify your authenticator before this action.');
      if(a.role==='student'){await q.query('SELECT id FROM students WHERE id=$1 FOR UPDATE',[a.studentId]);if(!await loadAuth(req,q))throw new SessionFault(401,'unauthenticated','Student account is unavailable.');}
      req.auth=a;return fn(q,a);
    });
  }
  /** A transaction that re-checks the student's session (after locks) before the work runs. */
  const studentTx=(req:FastifyRequest)=>({tx:<T>(fn:(q:Q)=>Promise<T>)=>authTx(req,async(q,a)=>{if(a.studentId!==req.auth!.studentId)throw new SessionFault(401,'unauthenticated','Your session ended. Please sign in again.');return fn(q);},['student'])});
  async function startSession(reply: FastifyReply, accountId: string, ua: string | undefined, resetOk: boolean, q: Q = db) {
    const token = randomToken();
    const role=(await q.query('SELECT role FROM accounts WHERE id=$1',[accountId])).rows[0].role as Role;
    const ttl=Math.min(cfg.sessionTtlMs,SESSION_POLICY[role].absoluteMs);
    await q.query(
      `INSERT INTO sessions(token_hash, account_id, expires_at, user_agent, password_reset_ok_until,email_proved_at,password_verified_at)
       VALUES ($1,$2, now() + ($3 || ' milliseconds')::interval, $4, CASE WHEN $5 THEN now() + interval '15 minutes' END,CASE WHEN $5 THEN clock_timestamp() END,CASE WHEN NOT $5 THEN clock_timestamp() END)`,
      [H('session', token), accountId, String(ttl), ua?.slice(0, 200) ?? null, resetOk]);
    setSessionCookie(reply,token,ttl/1000);
  }
  const audit = (q: Q, a: { accountId?: string | null; sessionId?: string | null; hostelId?: string | null; studentId?: string | null }, action: string, details: object = {}) =>
    q.query('INSERT INTO audit_log(actor_account_id, actor_session_id, hostel_id, student_id, action, details) VALUES ($1,$2,$3,$4,$5,$6)',
      [a.accountId ?? null, a.sessionId ?? null, a.hostelId ?? null, a.studentId ?? null, action, JSON.stringify(details)]);

  // ---------- shared queries ----------
  /** Expire timed-out enrolment sessions and void the PINs they issued. */
  async function expireStale(q: Q) {
    const rows = (await q.query<{ id: string; student_id: string; hostel_id: string }>(
      `UPDATE enrolment_sessions SET status='expired' WHERE status IN ('redeemed','authorised') AND expires_at < now() RETURNING id, student_id, hostel_id`)).rows;
    for (const r of rows) {
      await q.query(`UPDATE gate_pins SET status='revoked', revoked_at=now() WHERE enrolment_session_id=$1 AND status='pending'`, [r.id]);
      publish({ type: 'enrolment', studentId: r.student_id, hostelId: r.hostel_id });
    }
  }
  /** "Going to college" and "Return to hostel" are each allowed once per IST day: after one is recorded it stays locked until 00:01 the next day. */
  const movementLockedUntil=(q:Q,studentId:string,action:'OUT_COLLEGE'|'IN_HOSTEL',when:Date)=>movementLock(q,studentId,action,when);
  const goingOutLockedUntil = (q: Q, studentId: string, when: Date) => movementLockedUntil(q, studentId, 'OUT_COLLEGE', when);
  async function presenceFor(q: Q, ids: string[]) {
    const out = new Map<string, { presence: 'inside' | 'outside' | 'unknown'; since: string | null; action: string | null }>();
    ids.forEach(i => out.set(i, { presence: 'unknown', since: null, action: null }));
    if (!ids.length) return out;
    const rows = (await q.query(
      `SELECT DISTINCT ON (student_id) student_id, action, occurred_at FROM gate_events
        WHERE student_id = ANY($1::uuid[]) ORDER BY student_id, occurred_at DESC, received_at DESC`, [ids])).rows;
    for (const r of rows) out.set(r.student_id, { presence: ['OUT_COLLEGE','OUTPASS_DEPARTURE'].includes(r.action) ? 'outside' : 'inside', since: new Date(r.occurred_at).toISOString(), action: r.action });
    return out;
  }
  async function gateSetupFor(q: Q, ids: string[]) {
    const out = new Map<string, 'not_started' | 'awaiting_guard' | 'awaiting_kiosk' | 'active'>();
    ids.forEach(i => out.set(i, 'not_started'));
    if (!ids.length) return out;
    const sess = (await q.query(`SELECT student_id, status FROM enrolment_sessions WHERE student_id = ANY($1::uuid[]) AND status IN ('redeemed','authorised')`, [ids])).rows;
    const act = (await q.query(`SELECT student_id FROM gate_pins WHERE student_id = ANY($1::uuid[]) AND status='active'`, [ids])).rows;
    sess.forEach(r => out.set(r.student_id, r.status === 'redeemed' ? 'awaiting_guard' : 'awaiting_kiosk'));
    // an active PIN with a replacement in progress still shows the in-progress state; otherwise active
    act.forEach(r => { if (out.get(r.student_id) === 'not_started') out.set(r.student_id, 'active'); });
    return out;
  }
  const eventDto = (r: any) => ({
    id: r.id, action: r.action, outpassId:r.outpass_id ?? null, destination: r.destination, occurredAt: new Date(r.occurred_at).toISOString(),
    receivedAt: new Date(r.received_at).toISOString(), verificationMethod: r.verification_method, flags: r.flags,
    studentName: r.student_name, hostelId: r.hostel_id, kioskName: r.kiosk_name,
  });

  // ---------- health + dev mailbox ----------
  app.get('/api/health', async () => ({ ok: true }));
  // Temporary staging diagnostic: returns only the effective client address the app derived. Registered only
  // when STAGING_IP_PROBE_KEY is set; needs the private key in a header; never echoes forwarding headers.
  if(cfg.ipProbeKey){
    const want=crypto.createHash('sha256').update(cfg.ipProbeKey).digest();
    app.get('/api/_ip-probe',async(req,reply)=>{
      const got=crypto.createHash('sha256').update(String(req.headers['x-probe-key']??'')).digest();
      reply.header('Cache-Control','no-store');
      if(!crypto.timingSafeEqual(want,got))return reply.code(404).send({error:'Not found'});
      return {ip:req.ip};
    });
  }
  app.get('/api/ready',async(_req,reply)=>{
    try{await db.query('SELECT 1');if(!emailAvailable)return reply.code(503).send({ok:false});return {ok:true};}
    catch{return reply.code(503).send({ok:false});}
  });
  if ((cfg.env === 'development' || cfg.env === 'test') && cfg.devMailboxEnabled) {
    // DEVELOPMENT ONLY: stands in for the student's inbox until a real email provider is configured.
    app.get('/api/dev/mailbox', async (req,reply) => {
      if(!directLoopbackRequest(req))return reply.code(404).send({error:'not_found'});
      const e = normEmail((req.query as any).email);
      await db.query("DELETE FROM dev_outbox WHERE subject='Your verification code' AND created_at<=now()-($1||' milliseconds')::interval",[String(cfg.otpTtlMs)]);
      return (await db.query('SELECT to_email, subject, body, created_at FROM dev_outbox WHERE to_email=$1 ORDER BY id DESC LIMIT 10', [e])).rows;
    });
  }

  // ---------- registration / sign-in ----------
  const fromCollege=collegeNetworks(cfg.collegeNetworks);
  /** Per-network admission. The same limit applies to approved and unknown emails, so it cannot reveal who is on the roster. */
  const networkQuota=(q:Q,req:FastifyRequest,purpose:string,kind:keyof typeof NETWORK_LIMITS)=>
    consumeOtpQuota(q,H(purpose,visitorNetwork(req.ip)),NETWORK_LIMITS[kind][fromCollege(req.ip)?'college':'other'],NETWORK_WINDOW_MS);
  app.post('/api/auth/otp/request', async (req, reply) => {
    const raw=(req.body as any)?.email;
    const e=typeof raw==='string'?normEmail(raw):'';
    if(e.length>254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e))return err(reply,400,'bad_email','Enter a valid email address.');
    if(!emailAvailable)return err(reply,503,'email_unavailable','Email verification is not available yet.');
    const allowed=await db.tx(async q=>{
      // Always take quota locks in IP then subject order; no raw address/IP is stored in quota keys.
      const ip=await networkQuota(q,req,'otp-request-ip','otpRequest');
      if(!ip)return false;
      if(!await consumeOtpQuota(q,H('otp-request-email',e),5,600_000))return false;
      if(!await consumeOtpQuota(q,H('otp-request-daily-email',e),10,86_400_000))return false;
      const approved=(await q.query('SELECT 1 FROM approved_accounts WHERE email=$1',[e])).rows.length>0;
      if(!approved)return true;
      await lockOtpSubject(q,H('otp-subject',e));
      await q.query('UPDATE email_otps SET consumed_at=now() WHERE email=$1 AND consumed_at IS NULL',[e]);
      await clearDemoOtp(q,e);
      // Do not reissue a still-unexpired value: a resend must reject the earlier code even on a random collision.
      const previous=(await q.query('SELECT code_hash FROM email_otps WHERE email=$1 AND expires_at>clock_timestamp()',[e])).rows;
      let code:string;do{code=numericCode(6);}while(previous.some(r=>r.code_hash===H('otp:'+e,code)));
      const epoch=(await q.query('SELECT session_epoch FROM accounts WHERE email=$1',[e])).rows[0]?.session_epoch??0;
      await q.query(`INSERT INTO email_otps(email,code_hash,expires_at,session_epoch) VALUES($1,$2,clock_timestamp()+($3||' milliseconds')::interval,$4)`,[e,H('otp:'+e,code),String(cfg.otpTtlMs),epoch]);
      await transport.send(q,e,'Your verification code',`Your hostel app verification code is ${code}. It expires in ${cfg.otpTtlMs/60000} minutes.`);
      return true;
    });
    if(!allowed)return err(reply,429,'rate_limited','Too many requests. Try again later.');
    return {ok:true,message:'If this address is approved, a verification code has been sent.'};
  });

  app.post('/api/auth/otp/verify', async (req, reply) => {
    const raw=(req.body as any)?.email,e=typeof raw==='string'?normEmail(raw):'';
    const value=(req.body as any)?.code,code=typeof value==='string'?value.trim():'';
    const bad=()=>err(reply,400,'invalid_code','That code is not valid or has expired. Request a new one.');
    if(e.length>254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e))return bad();
    if(!emailAvailable)return err(reply,503,'email_unavailable','Email verification is not available yet.');
    const outcome=await db.tx(async q=>{
      if(!await networkQuota(q,req,'otp-verify-ip','otpVerify'))return 'limited';
      if(!await consumeOtpQuota(q,H('otp-verify-email',e),30,600_000))return 'limited';
      if(!await consumeOtpQuota(q,H('otp-verify-daily-email',e),30,86_400_000))return 'limited';
      // Unknown emails consume the same quotas but never create unbounded subject-lock rows.
      if(!(await q.query('SELECT 1 FROM approved_accounts WHERE email=$1',[e])).rows.length)return 'invalid';
      await lockOtpSubject(q,H('otp-subject',e));
      const consecutive=await progressiveFailureBudget(q,H('otp-consecutive',e),10,86_400_000,60_000,30*60_000);
      if(consecutive.blocked)return 'limited';
      const row=(await q.query(`SELECT id,code_hash,attempts,session_epoch FROM email_otps WHERE email=$1 AND consumed_at IS NULL AND expires_at>clock_timestamp() ORDER BY created_at DESC,id DESC LIMIT 1 FOR UPDATE`,[e])).rows[0];
      if(!row || row.attempts>=5)return 'invalid';
      const used=(await q.query('UPDATE email_otps SET attempts=attempts+1 WHERE id=$1 AND consumed_at IS NULL AND attempts<5 AND expires_at>clock_timestamp() RETURNING attempts',[row.id])).rows[0];
      if(!used)return 'invalid';
      const expected=H('otp:'+e,code);
      if(!/^\d{6}$/.test(code)||!cryptoSafeEqual(row.code_hash,expected)){
        if(used.attempts>=5){await q.query('UPDATE email_otps SET consumed_at=now() WHERE id=$1',[row.id]);await clearDemoOtp(q,e);}
        await consecutive.fail();
        return 'invalid';
      }
      await q.query('UPDATE email_otps SET consumed_at=now() WHERE id=$1',[row.id]);
      await clearDemoOtp(q,e);
      await q.query('DELETE FROM auth_failure_limits WHERE key_hash=$1',[H('otp-consecutive',e)]);
      await q.query(`INSERT INTO accounts(email,role,student_id,hostel_id,email_verified_at)
        SELECT email,role,student_id,hostel_id,now() FROM approved_accounts WHERE email=$1 ON CONFLICT(email) DO NOTHING`,[e]);
      const account=(await q.query('SELECT id,status,session_epoch FROM accounts WHERE email=$1 FOR UPDATE',[e])).rows[0];
      if(!account || account.status!=='active'||account.session_epoch!==row.session_epoch)return 'invalid';
      if(!(await q.query(`SELECT 1 FROM accounts a WHERE a.id=$1 AND ${eligibleAccount}`,[account.id])).rows.length)return 'invalid';
      await audit(q,{accountId:account.id},'auth.email_verified');
      await startSession(reply,account.id,req.headers['user-agent'],true,q);
      return 'verified';
    });
    if(outcome==='limited')return err(reply,429,'rate_limited','Too many requests. Try again later.');
    if(outcome!=='verified'){if(outcome==='invalid')try{await recordSecurityEvent(db,'otp_failed');}catch{app.log.error('Security counter write failed');}return bad();}
    return {ok:true};
  });

  app.post('/api/auth/password', { preHandler: needAuth() }, async (req, reply) => {
    const a = req.auth!; const pw = (req.body as any)?.password;
    if(typeof pw!=='string')return err(reply,400,'bad_password','Enter a password.');
    if (pw.length < 10) return err(reply, 400, 'weak_password', 'Use at least 10 characters.');
    if (pw.length > PASSWORD_MAX_LENGTH) return err(reply, 400, 'bad_password', 'Password too long.');
    if (a.hasPassword && !a.resetOk) return err(reply, 403, 'reverify_required', 'Verify your email again to change the password.');
    const hash=await hashPassword(pw);
    const rotated=await db.tx(async q=>{
      const current=await currentSession(req,q);
      if(current.hasPassword&&!current.resetOk)throw new SessionFault(403,'reverify_required','Verify your email again to change the password.');
      await q.query('UPDATE accounts SET password_hash=$1,session_epoch=session_epoch+1 WHERE id=$2',[hash,a.accountId]);
      await q.query('UPDATE sessions SET password_reset_ok_until=NULL,password_verified_at=clock_timestamp() WHERE id=$1',[a.sessionId]);
      await q.query('UPDATE sessions SET revoked_at=clock_timestamp() WHERE account_id=$1 AND id<>$2 AND revoked_at IS NULL',[a.accountId,a.sessionId]);
      await q.query('DELETE FROM duty_assignments WHERE account_id=$1 AND session_id<>$2',[a.accountId,a.sessionId]);
      if(current.hasPassword)await transport.send(q,a.email,'Your password was changed','Your Hostel Mate password was changed. If you did not make this change, contact your college administrator immediately.');
      const token=await rotateSession(q,current);
      await audit(q,a,'auth.password_set');return {token,until:current.absoluteUntil};
    });
    setSessionCookie(reply,rotated.token,(Date.parse(rotated.until)-Date.now())/1000);
    publish({type:'session',hostelId:a.hostelId,studentId:a.studentId,accountId:a.accountId});
    return { ok: true };
  });

  app.post('/api/auth/login', async (req, reply) => {
    const e = normEmail((req.body as any)?.email); const pw = (req.body as any)?.password;
    const generic = () => err(reply, 401, 'invalid_credentials', 'Email or password is incorrect.');
    const acc = (await db.query(`SELECT id, password_hash, status, session_epoch FROM accounts WHERE email=$1`, [e])).rows[0];
    const password=typeof pw==='string'?pw:'',email=e.slice(0,254);
    const pairKey=H('login-pair',`${email.length}:${email}${visitorNetwork(req.ip)}`),globalKey=H('login-email-global',email);
    const deviceName=deviceCookie(cfg,H,email),deviceValue=acc?H('login-device',`${acc.id}:${acc.session_epoch}`):null;
    // A signed cookie from this account's last successful sign-in on this browser; it cannot be minted without the password.
    const trustedDevice=!!acc&&typeof req.cookies[deviceName]==='string'&&req.cookies[deviceName]===deviceValue;
    // Admission control happens BEFORE any password hashing, so a locked or flooded caller never spends password work
    // and a correct password cannot be used to keep guessing through a lockout.
    const gate=await db.tx(async q=>{
      if(!await networkQuota(q,req,'login-ip','login'))return {allowed:false,retry:600};
      const pair=await progressiveFailureBudget(q,pairKey,10,86_400_000,15_000,30*60_000);
      const global=await progressiveFailureBudget(q,globalKey,15,86_400_000,30_000,60*60_000);
      if((pair.blocked||global.blocked)&&!trustedDevice)return {allowed:false,retry:Math.max(pair.retryAfterSeconds,global.retryAfterSeconds,1)};
      return {allowed:true,retry:0};
    });
    if(!gate.allowed)return err(reply.header('Retry-After',String(gate.retry)),429,'rate_limited','Too many attempts. Try again later.');
    const ok = !!password&&password.length<=PASSWORD_MAX_LENGTH&&await verifyPassword(password, acc?.password_hash ?? null) && acc?.status==='active';
    if (!ok) {
      await db.tx(async q=>{
        const pair=await progressiveFailureBudget(q,pairKey,10,86_400_000,15_000,30*60_000);
        const global=await progressiveFailureBudget(q,globalKey,15,86_400_000,30_000,60*60_000);
        await pair.fail();await global.fail();
      });
      return generic();
    }
    const upgraded=passwordNeedsUpgrade(acc.password_hash) ? await hashPassword(password):null;
    const started=await db.tx(async q=>{
      const current=(await q.query('SELECT password_hash,status,session_epoch FROM accounts WHERE id=$1 FOR UPDATE',[acc.id])).rows[0];
      // Never mint a session from a password superseded by a concurrent reset or account disable.
      if(!current || current.status!=='active' || current.password_hash!==acc.password_hash||current.session_epoch!==acc.session_epoch)return false;
      if(!(await q.query(`SELECT 1 FROM accounts a WHERE a.id=$1 AND ${eligibleAccount}`,[acc.id])).rows.length)return false;
      if(upgraded){
        await q.query('UPDATE accounts SET password_hash=$1 WHERE id=$2',[upgraded,acc.id]);
        await audit(q,{accountId:acc.id},'auth.password_hash_upgraded');
      }
      await startSession(reply,acc.id,req.headers['user-agent'],false,q);return true;
    });
    if(!started)return generic();
    reply.setCookie(deviceName,deviceValue!,{httpOnly:true,sameSite:'strict',secure:cfg.env==='production',path:'/',maxAge:90*86400});
    return { ok: true };
  });

  const mfaQuota=async(q:Q,req:FastifyRequest,purpose='verify',limit=8)=>{
    if(!await consumeOtpQuota(q,H('mfa-ip',visitorNetwork(req.ip)),100,600_000))return false;
    return consumeOtpQuota(q,H('mfa-'+purpose,req.auth!.accountId),limit,600_000);
  };
  app.post('/api/auth/mfa/password',{preHandler:needAuth('admin')},async(req,reply)=>{
    const pw=(req.body as any)?.password;
    const result=await db.tx(async q=>{
      if(!await mfaQuota(q,req,'password'))return {limited:true};
      const a=await currentSession(req,q),row=(await q.query('SELECT password_hash FROM accounts WHERE id=$1',[a.accountId])).rows[0];
      if(typeof pw!=='string'||pw.length>PASSWORD_MAX_LENGTH||!await verifyPassword(pw,row.password_hash))return {invalid:true};
      await q.query('UPDATE sessions SET password_verified_at=clock_timestamp() WHERE id=$1',[a.sessionId]);
      return {token:await rotateSession(q,a),until:a.absoluteUntil};
    });
    if(result.limited)return err(reply,429,'rate_limited','Too many attempts. Try again later.');
    if(result.invalid)return err(reply,401,'invalid_credentials','Password is incorrect.');
    setSessionCookie(reply,result.token!, (Date.parse(result.until!)-Date.now())/1000);publish({type:'session',accountId:req.auth!.accountId});return {ok:true};
  });
  app.post('/api/auth/mfa/enrol',{preHandler:needAuth('admin')},async(req,reply)=>{
    const result=await db.tx(async q=>{
      if(!await mfaQuota(q,req,'enrol',5))return {limited:true};
      const a=await currentSession(req,q);
      if(!a.passwordFresh||(!a.mfaEnabled&&!a.emailFresh)||(a.mfaEnabled&&!a.mfaFresh))return {fresh:false};
      const secret=newMfaSecret();
      await q.query(`INSERT INTO admin_mfa(account_id,pending_cipher,pending_session,pending_expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '10 minutes')
        ON CONFLICT(account_id) DO UPDATE SET pending_cipher=EXCLUDED.pending_cipher,pending_session=EXCLUDED.pending_session,pending_expires_at=EXCLUDED.pending_expires_at`,[a.accountId,encryptMfa(cfg.secret,a.accountId,secret),a.sessionId]);
      await audit(q,a,'auth.mfa_enrolment_started');return {secret,uri:totp(secret,a.email).toString()};
    });
    if(result.limited)return err(reply,429,'rate_limited','Too many requests. Try again later.');
    if(result.fresh===false)return err(reply,403,'fresh_auth_required','Verify your password and email before first setup; verify your existing authenticator before replacing it.');
    return {secret:result.secret,uri:result.uri};
  });
  app.post('/api/auth/mfa/confirm',{preHandler:needAuth('admin')},async(req,reply)=>{
    const result=await db.tx(async q=>{
      if(!await mfaQuota(q,req))return {limited:true};
      const a=await currentSession(req,q),m=(await q.query('SELECT * FROM admin_mfa WHERE account_id=$1 AND pending_session=$2 AND pending_expires_at>clock_timestamp()',[a.accountId,a.sessionId])).rows[0];
      if(!m?.pending_cipher||!a.passwordFresh||(!a.mfaEnabled&&!a.emailFresh)||(a.mfaEnabled&&!a.mfaFresh))return {invalid:true};
      let counter:number|null=null;try{counter=verifyTotp(decryptMfa(cfg.secret,a.accountId,m.pending_cipher),(req.body as any)?.code,-1);}catch{}
      if(counter===null)return {invalid:true};
      const codes=newRecoveryCodes(),version=m.version+1;
      await q.query('UPDATE admin_mfa SET secret_cipher=pending_cipher,pending_cipher=NULL,pending_session=NULL,pending_expires_at=NULL,version=$2,last_counter=$3 WHERE account_id=$1',[a.accountId,version,counter]);
      await q.query('DELETE FROM mfa_recovery_codes WHERE account_id=$1',[a.accountId]);
      for(const code of codes)await q.query('INSERT INTO mfa_recovery_codes(account_id,code_hash) VALUES($1,$2)',[a.accountId,H('mfa-recovery:'+a.accountId,normalizeRecovery(code))]);
      await q.query('UPDATE accounts SET session_epoch=session_epoch+1 WHERE id=$1',[a.accountId]);
      await q.query('UPDATE sessions SET revoked_at=clock_timestamp() WHERE account_id=$1 AND id<>$2 AND revoked_at IS NULL',[a.accountId,a.sessionId]);
      await q.query('UPDATE sessions SET mfa_verified_at=clock_timestamp(),mfa_version=$2 WHERE id=$1',[a.sessionId,version]);
      await audit(q,a,'auth.mfa_enabled');return {token:await rotateSession(q,a),until:a.absoluteUntil,recoveryCodes:codes};
    });
    if(result.limited)return err(reply,429,'rate_limited','Too many attempts. Try again later.');
    if(result.invalid)return err(reply,400,'invalid_code','Setup expired or the code is incorrect.');
    setSessionCookie(reply,result.token!, (Date.parse(result.until!)-Date.now())/1000);publish({type:'session',accountId:req.auth!.accountId});return {recoveryCodes:result.recoveryCodes};
  });
  app.post('/api/auth/mfa/verify',{preHandler:needAuth('admin')},async(req,reply)=>{
    const result=await db.tx(async q=>{
      if(!await mfaQuota(q,req))return {limited:true};
      const a=await currentSession(req,q),m=(await q.query('SELECT * FROM admin_mfa WHERE account_id=$1',[a.accountId])).rows[0];
      if(!m?.secret_cipher||!a.passwordFresh)return {invalid:true};
      const body=req.body as any,recovery=normalizeRecovery(body?.recoveryCode);let valid=false;
      if(/^[a-f0-9]{32}$/.test(recovery)){
        valid=(await q.query('UPDATE mfa_recovery_codes SET used_at=clock_timestamp() WHERE account_id=$1 AND code_hash=$2 AND used_at IS NULL RETURNING code_hash',[a.accountId,H('mfa-recovery:'+a.accountId,recovery)])).rows.length===1;
      }else{
        let counter:number|null=null;try{counter=verifyTotp(decryptMfa(cfg.secret,a.accountId,m.secret_cipher),body?.code,Number(m.last_counter));}catch{}
        if(counter!==null){await q.query('UPDATE admin_mfa SET last_counter=$2 WHERE account_id=$1',[a.accountId,counter]);valid=true;}
      }
      if(!valid)return {invalid:true};
      await q.query('UPDATE sessions SET mfa_verified_at=clock_timestamp(),mfa_version=$2 WHERE id=$1',[a.sessionId,m.version]);
      await audit(q,a,'auth.mfa_verified',{recovery:!!recovery});return {token:await rotateSession(q,a),until:a.absoluteUntil};
    });
    if(result.limited)return err(reply,429,'rate_limited','Too many attempts. Try again later.');
    if(result.invalid)return err(reply,400,'invalid_code','Code not valid or already used. Check the next authenticator code or use a recovery code.');
    setSessionCookie(reply,result.token!, (Date.parse(result.until!)-Date.now())/1000);publish({type:'session',accountId:req.auth!.accountId});return {ok:true};
  });

  app.post('/api/auth/activity', {preHandler:needAuth()},async(req,reply)=>{
    if(!await touchSession(db,H('session',req.cookies[sessionCookie(cfg)]!),cfg.sessionTtlMs))return err(reply,401,'unauthenticated','Your session ended. Please sign in again.');
    return {ok:true};
  });
  app.post('/api/auth/logout',async(req,reply)=>{
    const token=req.cookies[sessionCookie(cfg)];
    if(token){
      const row=(await db.query('SELECT account_id,id FROM sessions WHERE token_hash=$1',[H('session',token)])).rows[0];
      if(row){await db.tx(async q=>{
        await lockAccounts(q,[row.account_id]);
        await q.query('UPDATE sessions SET revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE id=$1',[row.id]);
        await q.query('DELETE FROM duty_assignments WHERE session_id=$1',[row.id]);
        await push_.removeSessionSubscriptions(q,row.id);
        await audit(q,{accountId:row.account_id,sessionId:row.id},'auth.logged_out');
      });
      // Only a real sign-out is announced, and only to that account's streams (an anonymous logout costs nothing).
      publish({type:'session',accountId:row.account_id});}
    }
    reply.clearCookie(sessionCookie(cfg),{path:'/',secure:cfg.env==='production',httpOnly:true,sameSite:'lax'});return {ok:true};
  });
  app.post('/api/auth/logout-all',{preHandler:need()},async(req,reply)=>{
    await db.tx(async q=>{
      const a=await currentSession(req,q);
      if(!a.fresh||(a.role==='admin'&&(!a.mfaVerified||!a.passwordFresh||!a.mfaFresh)))throw new SessionFault(403,'fresh_auth_required','Sign in again before signing out all devices.');
      await q.query('UPDATE accounts SET session_epoch=session_epoch+1 WHERE id=$1',[a.accountId]);
      await q.query('UPDATE sessions SET revoked_at=clock_timestamp() WHERE account_id=$1 AND revoked_at IS NULL',[a.accountId]);
      await q.query('DELETE FROM duty_assignments WHERE account_id=$1',[a.accountId]);
      await q.query('DELETE FROM push_subscriptions WHERE account_id=$1',[a.accountId]);
      await audit(q,a,'auth.logged_out_everywhere');
    });
    reply.clearCookie(sessionCookie(cfg),{path:'/',secure:cfg.env==='production',httpOnly:true,sameSite:'lax'});publish({type:'session',accountId:req.auth!.accountId});return {ok:true};
  });

  app.get('/api/me', { preHandler: needAuth() }, async (req) => {
    const a = req.auth!; await expireStale(db);
    let stage: string = 'complete'; let student = null as any;
    if (!a.hasPassword) stage = 'password_needed';
    if (a.role === 'student') {
      const s = (await db.query(`SELECT st.id, st.name, st.roll_no, sa.room, h.name hostel FROM students st
        JOIN student_assignments sa ON sa.student_id=st.id AND sa.effective_to IS NULL JOIN hostels h ON h.id=sa.hostel_id WHERE st.id=$1`, [a.studentId])).rows[0];
      student = { name: s.name, roll: s.roll_no, room: s.room, hostel: s.hostel };
      if (stage === 'complete') {
        const g = (await gateSetupFor(db, [a.studentId!])).get(a.studentId!)!;
        stage = g === 'active' ? 'complete' : g === 'not_started' ? 'needs_enrolment_code' : g === 'awaiting_guard' ? 'awaiting_guard_authorisation' : 'awaiting_gate_setup';
      }
    }
    let duty = null as any;
    if (a.role === 'security') {
      const d = await activeDuty(db,a.hostelId!,cfg.sessionTtlMs);
      duty = { onDutyHere: d?.session_id === a.sessionId, someoneOnDuty: !!d, since: d ? new Date(d.started_at).toISOString() : null };
    }
    if(stage==='complete'&&a.role==='admin'&&!a.mfaVerified)stage=a.mfaEnabled?'mfa_verify':'mfa_setup';
    return { mfa:{enabled:a.mfaEnabled,verified:a.mfaVerified},session:{expiresAt:a.absoluteUntil,fresh:a.fresh,passwordFresh:a.passwordFresh,emailFresh:a.emailFresh,mfaFresh:a.mfaFresh}, email: a.email, role: a.role, hostelId: a.hostelId, registrationStage: stage, student, duty };
  });

  // ---------- student ----------
  app.get('/api/student/dashboard', { preHandler: need('student') }, async (req) => {
    const id = req.auth!.studentId!; await expireStale(db);
    const s = (await db.query(`SELECT st.name, st.roll_no, sa.room, sa.hostel_id, h.name hostel FROM students st
      JOIN student_assignments sa ON sa.student_id=st.id AND sa.effective_to IS NULL JOIN hostels h ON h.id=sa.hostel_id WHERE st.id=$1`, [id])).rows[0];
    const ev = (await db.query(`SELECT e.*, st.name student_name, k.name kiosk_name FROM gate_events e JOIN students st ON st.id=e.student_id JOIN kiosks k ON k.id=e.kiosk_id
      WHERE e.student_id=$1 ORDER BY e.occurred_at DESC, e.received_at DESC LIMIT 10`, [id])).rows;
    const daily = await dailyRoster(db, await appNow(), undefined, id);
    return { daily: { ...daily, student:daily.roster[0], roster:undefined }, student: { name: s.name, roll: s.roll_no, room: s.room, hostel: s.hostel },
             gateSetup: (await gateSetupFor(db, [id])).get(id), presence: (await presenceFor(db, [id])).get(id), events: ev.map(eventDto) };
  });

  // Activity by day (IST): the student's own gate records for one day, plus the recent days that have any.
  app.get('/api/student/activity', { preHandler: need('student') }, async (req, reply) => {
    const id = req.auth!.studentId!, today = dayAt(await appNow()), q = (req.query as any)?.day;
    const day = q === undefined || q === '' ? today : q;
    if (!validDay(day) || day > today) return err(reply, 400, 'bad_day', 'Choose a valid day that is not in the future.');
    const start = at(day, '00:00'), end = new Date(+start + 86_400_000);
    const ev = (await db.query(`SELECT e.*, st.name student_name, k.name kiosk_name FROM gate_events e JOIN students st ON st.id=e.student_id JOIN kiosks k ON k.id=e.kiosk_id
      WHERE e.student_id=$1 AND e.occurred_at>=$2 AND e.occurred_at<$3 ORDER BY e.occurred_at DESC, e.received_at DESC LIMIT 200`, [id, start.toISOString(), end.toISOString()])).rows;
    const seen = (await db.query(`SELECT to_char(occurred_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD') d, count(*)::int n FROM gate_events
      WHERE student_id=$1 AND occurred_at>=$2 GROUP BY 1 ORDER BY 1 DESC LIMIT 30`, [id, new Date(+at(today, '00:00') - 30 * 86_400_000).toISOString()])).rows;
    // Complaints join the activity only once security has acknowledged them (a plain "Submitted" one is not activity yet).
    const cmp = (await db.query(`${COMPLAINT_SELECT} WHERE c.student_id=$1 AND c.status<>'Submitted' AND c.updated_at>=$2 AND c.updated_at<$3 ORDER BY c.updated_at DESC LIMIT 100`, [id, start.toISOString(), end.toISOString()])).rows;
    const cseen = (await db.query(`SELECT to_char(updated_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD') d, count(*)::int n FROM complaints
      WHERE student_id=$1 AND status<>'Submitted' AND updated_at>=$2 GROUP BY 1`, [id, new Date(+at(today, '00:00') - 30 * 86_400_000).toISOString()])).rows;
    const counts = new Map<string, number>();
    for (const r of [...seen, ...cseen]) counts.set(r.d, (counts.get(r.d) ?? 0) + r.n);
    const days = [{ day: today, count: counts.get(today) ?? 0 }, ...[...counts.keys()].filter(d => d < today).sort().reverse().map(d => ({ day: d, count: counts.get(d)! }))];
    return { today, day, days, events: ev.map(eventDto), complaints: cmp.map(studentView) };
  });

  // Outpasses are distinct from the college-day verification and paper-leave workflows.
  app.get('/api/student/outpasses', {preHandler:need('student')}, async req=>{
    const now=await appNow();
    return {now:now.toISOString(),items:await listOutpasses(db,now,{studentId:req.auth!.studentId!})};
  });
  app.post('/api/student/outpasses', {preHandler:need('student')}, async(req,reply)=>{
    try{
      // The write runs inside the caller's authenticated transaction, so a session revoked meanwhile cannot still create one.
      const result=await createOutpass(studentTx(req),req.auth!.studentId!,req.auth!.accountId,req.body,await appNow(),q=>clock(q,cfg.env==='production'));
      publish({type:'outpass',studentId:req.auth!.studentId,hostelId:result.outpass.hostelId});
      return result;
    }catch(e){if(e instanceof OutpassError)return err(reply,e.status,e.code,e.message);throw e;}
  });
  app.post('/api/student/outpasses/:id/cancel', {preHandler:need('student')}, async(req,reply)=>{
    try{
      const result=await cancelOutpass(studentTx(req),req.auth!.studentId!,req.auth!.accountId,(req.params as any).id,await appNow());
      publish({type:'outpass',studentId:req.auth!.studentId,hostelId:result.hostelId});
      return {ok:true};
    }catch(e){if(e instanceof OutpassError)return err(reply,e.status,e.code,e.message);throw e;}
  });

  app.post('/api/student/enrolment-code', { preHandler: need('student') }, async (req, reply) => {
    const a = req.auth!; if (!a.hasPassword) return err(reply, 403, 'password_needed', 'Create your password first.');
    await expireStale(db);
    const open = (await db.query(`SELECT status FROM enrolment_sessions WHERE student_id=$1 AND status='authorised'`, [a.studentId])).rows[0];
    if (open) return err(reply, 409, 'already_authorised', 'The guard has already authorised setup. Complete it at the gate with the PIN emailed to you.');
    let code = '';
    await authTx(req,async (q) => {
      await q.query(`UPDATE enrolment_codes SET expires_at=now() WHERE student_id=$1 AND redeemed_at IS NULL AND expires_at > now()`, [a.studentId]);
      await q.query(`UPDATE enrolment_sessions SET status='cancelled' WHERE student_id=$1 AND status='redeemed'`, [a.studentId]);
      for (;;) {
        code = enrolmentCode();
        const clash = await q.query(`SELECT 1 FROM enrolment_codes WHERE code_hash=$1 AND redeemed_at IS NULL AND expires_at > now()`, [H('enrol', code)]);
        if (!clash.rows.length) break;
      }
      await q.query(`INSERT INTO enrolment_codes(student_id, code_hash, expires_at) VALUES ($1,$2, now() + ($3 || ' milliseconds')::interval)`, [a.studentId, H('enrol', code), String(cfg.enrolmentCodeTtlMs)]);
      await audit(q, { accountId: a.accountId, sessionId: a.sessionId, studentId: a.studentId }, 'enrolment.code_issued');
    });
    const hostel = (await db.query('SELECT hostel_id FROM student_assignments WHERE student_id=$1 AND effective_to IS NULL', [a.studentId])).rows[0].hostel_id;
    publish({ type: 'enrolment', studentId: a.studentId, hostelId: hostel });
    return { code: `${code.slice(0, 4)}-${code.slice(4)}`, expiresAt: new Date(Date.now() + cfg.enrolmentCodeTtlMs).toISOString() };
  });

  // ---------- security (shared hostel account, phone-first) ----------
  const security = need('security');
  async function requireDuty(req:FastifyRequest,reply:FastifyReply){
    const d=await activeDuty(db,req.auth!.hostelId!,cfg.sessionTtlMs);
    if(!d||d.session_id!==req.auth!.sessionId)return err(reply,403,'not_on_duty','This phone is not the active duty phone. Tap Start duty first.');
  }
  async function studentScope(q:Q,id:string,hostelId:string,accountRequired=false){
    await q.query('SELECT id FROM students WHERE id=$1 FOR UPDATE',[id]);
    const row=(await q.query(`SELECT st.id,st.name,st.email,sa.room,sa.hostel_id FROM students st JOIN student_assignments sa ON sa.student_id=st.id AND sa.effective_to IS NULL
      WHERE st.id=$1 AND st.status='active' AND sa.hostel_id=$2`,[id,hostelId])).rows[0];
    if(!row)throw new SessionFault(404,'not_found','Student not found in this hostel.');
    if(accountRequired&&!(await q.query(`SELECT 1 FROM accounts a JOIN approved_accounts aa ON aa.email=a.email AND aa.student_id=a.student_id AND aa.role='student'
      WHERE a.student_id=$1 AND a.role='student' AND a.status='active' AND a.password_hash IS NOT NULL`,[id])).rows.length)throw new SessionFault(403,'account_unavailable','Student account is not active.');
    return row;
  }
  async function dutyTx<T>(req:FastifyRequest,fn:(q:Q)=>Promise<T>):Promise<T>{
    return db.tx(async q=>{
      const a=await currentSession(req,q,true);
      if(a.role!=='security'||!a.hasPassword||a.hostelId!==req.auth!.hostelId||a.hasPassword!==req.auth!.hasPassword)throw new SessionFault(403,'forbidden','This account cannot use that area.');
      const d=await activeDuty(q,a.hostelId!,cfg.sessionTtlMs);
      if(!d||d.session_id!==a.sessionId)throw new SessionFault(403,'not_on_duty','This phone is not the active duty phone.');
      await touchSession(q,H('session',req.cookies[sessionCookie(cfg)]!),cfg.sessionTtlMs);
      if(req.routeOptions.url?.startsWith('/api/security/students/'))await studentScope(q,(req.params as any).id,a.hostelId!,req.routeOptions.url.endsWith('/setup-code'));
      return fn(q);
    });
  }
  app.post('/api/security/start-duty',{preHandler:security},async(req,reply)=>{
    const result=await db.tx(async q=>{
      const a=await currentSession(req,q,true);
      if(a.role!=='security'||!a.hasPassword||a.hostelId!==req.auth!.hostelId||a.hasPassword!==req.auth!.hasPassword)throw new SessionFault(403,'forbidden','This account cannot use that area.');
      const duty=await activeDuty(q,a.hostelId!,cfg.sessionTtlMs);
      if(duty?.session_id===a.sessionId)return {alreadyOnDuty:true,token:null,until:a.absoluteUntil};
      if(!a.fresh)throw new SessionFault(403,'fresh_auth_required','Sign in again on this phone before taking over duty.');
      // Revoke the previous phone completely, including read access and attempts already waiting to take over.
      await q.query(`UPDATE sessions SET revoked_at=clock_timestamp() WHERE id<>$1 AND revoked_at IS NULL
        AND account_id IN(SELECT id FROM accounts WHERE role='security' AND hostel_id=$2)`,[a.sessionId,a.hostelId]);
      await q.query(`INSERT INTO duty_assignments(hostel_id,session_id,account_id) VALUES($1,$2,$3)
        ON CONFLICT(hostel_id) DO UPDATE SET session_id=EXCLUDED.session_id,account_id=EXCLUDED.account_id,started_at=clock_timestamp()`,[a.hostelId,a.sessionId,a.accountId]);
      const token=await rotateSession(q,a);
      await touchSession(q,H('session',token),cfg.sessionTtlMs);
      await audit(q,a,'duty.started',{previousSessionRevoked:!!duty});return {alreadyOnDuty:false,token,until:a.absoluteUntil};
    });
    if(result.token)setSessionCookie(reply,result.token,(Date.parse(result.until)-Date.now())/1000);
    publish({type:'duty',hostelId:req.auth!.hostelId});return {ok:true,alreadyOnDuty:result.alreadyOnDuty};
  });

  app.get('/api/security/dashboard', { preHandler: security }, async (req) => {
    const a = req.auth!; await expireStale(db);
    const d = await activeDuty(db,a.hostelId!,cfg.sessionTtlMs);
    const studs = (await db.query(`SELECT st.id, st.name, st.roll_no, sa.room FROM students st JOIN student_assignments sa ON sa.student_id=st.id AND sa.effective_to IS NULL
      WHERE sa.hostel_id=$1 AND st.status='active' ORDER BY sa.room`, [a.hostelId])).rows;
    const ids = studs.map(s => s.id); const pres = await presenceFor(db, ids); const gs = await gateSetupFor(db, ids);
    const enrol = (await db.query(`SELECT es.id, es.status, es.expires_at, es.kiosk_id, st.name, st.roll_no, sa.room FROM enrolment_sessions es
      JOIN students st ON st.id=es.student_id JOIN student_assignments sa ON sa.student_id=st.id AND sa.effective_to IS NULL
      WHERE es.hostel_id=$1 AND es.status IN ('redeemed','authorised') ORDER BY es.created_at`, [a.hostelId])).rows;
    const ev = (await db.query(`SELECT e.*, st.name student_name, k.name kiosk_name FROM gate_events e JOIN students st ON st.id=e.student_id JOIN kiosks k ON k.id=e.kiosk_id
      WHERE e.hostel_id=$1 ORDER BY e.occurred_at DESC, e.received_at DESC LIMIT 20`, [a.hostelId])).rows;
    const kiosks = (await db.query('SELECT id, name FROM kiosks WHERE hostel_id=$1 ORDER BY id', [a.hostelId])).rows;
    return {
      duty: { onDutyHere: d?.session_id === a.sessionId, someoneOnDuty: !!d, since: d ? new Date(d.started_at).toISOString() : null },
      daily: await dailyRoster(db, await appNow(), a.hostelId!),
      kiosks,
      enrolments: enrol.map(e => ({ id: e.id, status: e.status, expiresAt: new Date(e.expires_at).toISOString(), kioskId: e.kiosk_id, name: e.name, roll: e.roll_no, room: e.room })),
      roster: studs.map(s => ({ id: s.id, name: s.name, roll: s.roll_no, room: s.room, ...pres.get(s.id)!, gateSetup: gs.get(s.id) })),
      events: ev.map(eventDto),
      outpasses:await listOutpasses(db,await appNow(),{hostelId:a.hostelId!}),
      outpassCheckins:(await db.query(`SELECT e.*,st.name student_name,k.name kiosk_name FROM gate_events e
        JOIN students st ON st.id=e.student_id JOIN kiosks k ON k.id=e.kiosk_id
        WHERE e.hostel_id=$1 AND e.action='OUTPASS_RETURN' ORDER BY e.occurred_at DESC LIMIT 10`,[a.hostelId])).rows.map(eventDto),
    };
  });

  app.post('/api/security/enrolment/redeem', { preHandler: [security, requireDuty] }, async (req, reply) => {
    const a = req.auth!; const code = normaliseCode(String((req.body as any)?.code ?? ''));
    if (!await consumeOtpQuota(db,H('redeem',a.accountId),6,300_000)) return err(reply, 429, 'rate_limited', 'Too many wrong codes. Wait a few minutes.');
    await expireStale(db);
    const result = await dutyTx(req,async (q) => {
      const c = (await q.query(`SELECT ec.id, ec.student_id FROM enrolment_codes ec
        JOIN student_assignments sa ON sa.student_id=ec.student_id AND sa.effective_to IS NULL
        JOIN students st ON st.id=ec.student_id
        WHERE ec.code_hash=$1 AND ec.redeemed_at IS NULL AND ec.expires_at > now() AND sa.hostel_id=$2 AND st.status='active'`, [H('enrol', code), a.hostelId])).rows[0];
      if (!c) return null;
      await studentScope(q,c.student_id,a.hostelId!,true);
      const used = await q.query('UPDATE enrolment_codes SET redeemed_at=now() WHERE id=$1 AND redeemed_at IS NULL RETURNING id', [c.id]); // single use
      if (!used.rows.length) return null;
      await q.query(`UPDATE enrolment_sessions SET status='cancelled' WHERE student_id=$1 AND status IN ('redeemed','authorised')`, [c.student_id]);
      const s = (await q.query(`INSERT INTO enrolment_sessions(student_id, hostel_id, status, redeemed_by_session, expires_at)
        VALUES ($1,$2,'redeemed',$3, now() + ($4 || ' milliseconds')::interval) RETURNING id`, [c.student_id, a.hostelId, a.sessionId, String(cfg.enrolmentSessionTtlMs)])).rows[0];
      await audit(q, { accountId: a.accountId, sessionId: a.sessionId, hostelId: a.hostelId, studentId: c.student_id }, 'enrolment.code_redeemed');
      const st = (await q.query(`SELECT st.name, st.roll_no, sa.room FROM students st JOIN student_assignments sa ON sa.student_id=st.id AND sa.effective_to IS NULL WHERE st.id=$1`, [c.student_id])).rows[0];
      return { sessionId: s.id as string, studentId: c.student_id as string, student: { name: st.name, roll: st.roll_no, room: st.room } };
    });
    if (!result) { return err(reply, 400, 'invalid_code', 'Code not valid, expired, or already used.'); }
    publish({ type: 'enrolment', studentId: result.studentId, hostelId: a.hostelId });
    return { sessionId: result.sessionId, student: result.student, note: 'Check the student\'s identity before authorising.' };
  });

  app.post('/api/security/enrolment/:id/authorise', { preHandler: [security, requireDuty] }, async (req, reply) => {
    const a = req.auth!; const id = (req.params as any).id; let kioskId = (req.body as any)?.kioskId as string | undefined;
    await expireStale(db);
    const es = (await db.query(`SELECT es.*, st.email, st.name FROM enrolment_sessions es JOIN students st ON st.id=es.student_id WHERE es.id=$1 AND es.hostel_id=$2`, [id, a.hostelId])).rows[0];
    if (!es) return err(reply, 404, 'not_found', 'Enrolment not found for this hostel.');
    if (es.status === 'authorised') return { ok: true, alreadyAuthorised: true };   // idempotent: no second PIN
    if (es.status !== 'redeemed') return err(reply, 409, 'not_authorisable', `This enrolment is ${es.status}. Ask the student for a new code.`);
    const ks = (await db.query('SELECT id FROM kiosks WHERE hostel_id=$1', [a.hostelId])).rows;
    if (!kioskId && ks.length === 1) kioskId = ks[0].id;
    if (!kioskId || !ks.some(k => k.id === kioskId)) return err(reply, 400, 'bad_kiosk', 'Choose one of this hostel\'s gates.');
    const issued = await dutyTx(req,async (q) => {
      await studentScope(q,es.student_id,a.hostelId!,true);
      const up = await q.query(`UPDATE enrolment_sessions SET status='authorised', kiosk_id=$2, authorised_by_session=$3, authorised_at=now(),
        expires_at = now() + ($4 || ' milliseconds')::interval WHERE id=$1 AND status='redeemed' RETURNING id`, [id, kioskId, a.sessionId, String(cfg.enrolmentSessionTtlMs)]);
      if (!up.rows.length) return false;
      let pin = '';
      for (let i = 0; i < 20; i++) {                       // unique PIN: retry on collision
        pin = gatePin();
        const clash = await q.query(`SELECT 1 FROM gate_pins WHERE pin_hmac=$1 AND status<>'revoked'`, [H('pin', pin)]);
        if (!clash.rows.length) break;
      }
      await q.query(`INSERT INTO gate_pins(student_id, pin_hmac, status, enrolment_session_id) VALUES ($1,$2,'pending',$3)`, [es.student_id, H('pin', pin), id]);
      await transport.send(q, es.email, 'Your hostel gate PIN',
        `Hi ${es.name}, your gate PIN is ${pin}. Enter it once at the ${kioskId} gate to finish setup. Do not share it. This setup expires in ${cfg.enrolmentSessionTtlMs / 60000} minutes.`);
      await audit(q, { accountId: a.accountId, sessionId: a.sessionId, hostelId: a.hostelId, studentId: es.student_id }, 'enrolment.authorised', { kioskId });
      return true;
    });
    if (!issued) return err(reply, 409, 'not_authorisable', 'This enrolment changed. Refresh and try again.');
    publish({ type: 'enrolment', studentId: es.student_id, hostelId: a.hostelId });
    return { ok: true };
  });

  app.post('/api/security/enrolment/:id/cancel', { preHandler: [security, requireDuty] }, async (req, reply) => {
    const a = req.auth!; const id = (req.params as any).id;
    const es=await dutyTx(req,async q=>{
      const open=(await q.query("SELECT student_id FROM enrolment_sessions WHERE id=$1 AND hostel_id=$2 AND status IN ('redeemed','authorised')",[id,a.hostelId])).rows[0];
      if(!open)return null;
      await studentScope(q,open.student_id,a.hostelId!);
      const row=(await q.query(`UPDATE enrolment_sessions SET status='cancelled' WHERE id=$1 AND hostel_id=$2 AND status IN ('redeemed','authorised') RETURNING student_id`,[id,a.hostelId])).rows[0];
      if(!row)return null;
      await q.query("UPDATE gate_pins SET status='revoked',revoked_at=clock_timestamp() WHERE enrolment_session_id=$1 AND status='pending'",[id]);
      await audit(q,{...a,studentId:row.student_id},'enrolment.cancelled');return row;
    });
    if(!es)return err(reply,404,'not_found','No open enrolment to cancel.');
    publish({ type: 'enrolment', studentId: es.student_id, hostelId: a.hostelId });
    return { ok: true };
  });

  // The on-duty guard can clear gate PIN lockouts (for this hostel's gate only) after checking the student in person.
  app.post('/api/security/gates/:id/unlock', { preHandler: [security, requireDuty] }, async (req, reply) => {
    const a = req.auth!, id = (req.params as any).id, raw = (req.body as any)?.identifier;
    const identifier = typeof raw === 'string' ? raw.trim().slice(0, 80).toLocaleLowerCase('en-US') : '';
    await dutyTx(req, async q => {
      const k = (await q.query('SELECT id FROM kiosks WHERE id=$1 AND hostel_id=$2 FOR UPDATE', [id, a.hostelId])).rows[0];
      if (!k) throw new SessionFault(404, 'not_found', 'Gate not found in this hostel.');
      await q.query('DELETE FROM auth_failure_limits WHERE key_hash=$1', [H('pin-kiosk', id)]);
      await q.query('DELETE FROM auth_rate_limits WHERE key_hash=$1', [H('pin-daily-failures', id)]);
      if (identifier) await q.query('DELETE FROM auth_failure_limits WHERE key_hash=$1', [H('pin-ident', `${id}:${identifier}`)]);
      await audit(q, a, 'gate.lockout_cleared', { kioskId: id, scope: identifier ? 'kiosk_and_identifier' : 'kiosk' });
    });
    return { ok: true };
  });

  // ---------- gate (public gate actions only; kiosk-key protected) ----------
  async function kioskFrom(req: FastifyRequest) {
    const key = String(req.headers['x-kiosk-key'] ?? ''); if (!key) return null;
    const k=(await db.query(`UPDATE kiosks k SET last_seen_at=clock_timestamp() FROM hostels h WHERE h.id=k.hostel_id AND k.key_hash=$1 AND NOT k.disabled
      RETURNING k.id,k.name,k.hostel_id,k.key_epoch,h.name hostel_name`,[H('kiosk',key)])).rows[0];
    return k as { id: string; name: string; hostel_id: string; hostel_name: string; key_epoch:number } | null;
  }
  async function gateTx<T>(req:FastifyRequest,k:NonNullable<Awaited<ReturnType<typeof kioskFrom>>>,fn:(q:Q)=>Promise<T>):Promise<T>{
    return db.tx(async q=>{
      const live=(await q.query('SELECT key_hash,key_epoch,disabled FROM kiosks WHERE id=$1 FOR UPDATE',[k.id])).rows[0];
      if(!live||live.disabled||live.key_epoch!==k.key_epoch||live.key_hash!==H('kiosk',String(req.headers['x-kiosk-key']??'')))throw new SessionFault(401,'kiosk_unpaired','This gate key is no longer valid. Pair the gate again.');
      return fn(q);
    });
  }
  const signTicket = (p: object) => { const b = Buffer.from(JSON.stringify(p)).toString('base64url'); return `${b}.${H('ticket', b)}`; };
  function readTicket(t: unknown, allowExpired=false): any | null {
    try {
      const parts=String(t??'').split('.'); const [b,sig]=parts;
      if(parts.length!==2 || !b || !cryptoSafeEqual(sig,H('ticket',b))) return null;
      const p=JSON.parse(Buffer.from(b,'base64url').toString());
      return Number.isFinite(p.exp) && (allowExpired || p.exp>Date.now()) ? p:null;
    } catch { return null; }
  }
  const notRecognised = (reply: FastifyReply) => err(reply, 401, 'pin_not_recognised', 'PIN not recognised.');

  app.get('/api/gate/status', async (req, reply) => {
    const k = await kioskFrom(req); if (!k) return err(reply, 401, 'kiosk_unpaired', 'This browser is not paired as a gate.');
    return { kiosk: { id: k.id, name: k.name, hostel: k.hostel_name } };
  });

  app.post('/api/gate/identify', async (req, reply) => {
    const k = await kioskFrom(req); if (!k) return err(reply, 401, 'kiosk_unpaired', 'This browser is not paired as a gate.');
    const pin = String((req.body as any)?.pin ?? ''),identifier=String((req.body as any)?.identifier??'').trim().slice(0,80).toLocaleLowerCase('en-US');
    await expireStale(db);
    const result=await gateTx(req,k,async q=>{
    // Two budgets, always taken in this order: one per kiosk (bounds blind guessing at the whole gate) and one per
    // (kiosk, room/roll) so typos by one student cannot lock everyone else out. Both block even a correct PIN.
    const kioskBudget=await progressiveFailureBudget(q,H('pin-kiosk',k.id),60,86_400_000,300_000,60*60_000);
    // Keep a hard daily ceiling as well as temporary locks. The kiosk row lock above serializes
    // this check/increment across instances; a timeout or a correct PIN cannot reset the daily count.
    const dailyKey=H('pin-daily-failures',k.id);
    const daily=(await q.query(`SELECT greatest(1,ceil(extract(epoch FROM expires_at-clock_timestamp())))::int retry
      FROM auth_rate_limits WHERE key_hash=$1 AND hits>=60 AND expires_at>clock_timestamp()`,[dailyKey])).rows[0];
    if(daily)return {blocked:true,retry:Number(daily.retry)};
    const identKey=H('pin-ident',`${k.id}:${identifier}`),identBudget=identifier?await progressiveFailureBudget(q,identKey,5,86_400_000,60_000,30*60_000):null;
    if(kioskBudget.blocked||identBudget?.blocked)return {blocked:true,retry:Math.max(kioskBudget.retryAfterSeconds,identBudget?.retryAfterSeconds??0,1)};
    const invalid=async()=>{await kioskBudget.fail();if(identBudget)await identBudget.fail();await consumeOtpQuota(q,dailyKey,60,86_400_000);return {invalid:true};};
    if(!/^\d{6}$/.test(pin)||!identifier)return invalid();
    const p = (await q.query(`SELECT gp.id, gp.status, gp.student_id, gp.enrolment_session_id, st.name, st.roll_no, st.status sstatus, sa.hostel_id, sa.room
      FROM gate_pins gp JOIN students st ON st.id=gp.student_id JOIN student_assignments sa ON sa.student_id=st.id AND sa.effective_to IS NULL
      WHERE gp.pin_hmac=$1 AND gp.status IN ('pending','active') AND (lower(trim(sa.room))=$2 OR lower(trim(st.roll_no))=$2)`, [H('pin', pin),identifier])).rows[0];
    // Same response for unknown, wrong-gate, departed and not-yet-authorised PINs.
    if (!p || p.sstatus !== 'active' || p.hostel_id !== k.hostel_id) return invalid();
    if(!(await q.query("SELECT 1 FROM accounts a JOIN approved_accounts aa ON aa.email=a.email AND aa.student_id=a.student_id WHERE a.student_id=$1 AND a.role='student' AND a.status='active' AND aa.role='student'",[p.student_id])).rows.length)return invalid();
    const exp = Date.now() + 60_000;
    if (p.status === 'pending') {
      const es = (await q.query(`SELECT id FROM enrolment_sessions WHERE id=$1 AND status='authorised' AND kiosk_id=$2 AND expires_at > now()`, [p.enrolment_session_id, k.id])).rows[0];
      if (!es) return invalid();
      await q.query('DELETE FROM auth_failure_limits WHERE key_hash=$1',[identKey]);
      return { mode: 'setup', student: { name: p.name, room: p.room }, ticket: signTicket({ m: 'setup', s: p.student_id, k: k.id, kv:k.key_epoch, pin: p.id, jti:randomToken(), iat:Date.now(), exp }) };
    }
    const pr = (await presenceFor(q, [p.student_id])).get(p.student_id)!;
    await q.query('DELETE FROM auth_failure_limits WHERE key_hash=$1',[identKey]); // a correct identification resets only that student's counter
    const businessNow=await appNow(q), outpass=await openOutpass(q,p.student_id,k.hostel_id,businessNow), iat=Date.now();
    const frozen=cfg.env!=='production' && !!(await q.query('SELECT 1 FROM demo_clock WHERE singleton=true')).rows.length;
    const outLock=await goingOutLockedUntil(q,p.student_id,new Date());
    const inLock=await movementLockedUntil(q,p.student_id,'IN_HOSTEL',new Date());
    return { mode: 'action', student: { name: p.name, room: p.room, hostel: k.hostel_name }, presence: pr.presence, goingOutLockedUntil: outLock?outLock.toISOString():null, returningLockedUntil: inLock?inLock.toISOString():null,
             outpass: outpass ? outpassDto(outpass,businessNow) : null,
             ticket: signTicket({ m: 'action', s: p.student_id, k: k.id, kv:k.key_epoch, pin: p.id, jti:randomToken(), iat, exp,
               businessAt:+businessNow, businessFrozen:frozen, outpassId:outpass?.id ?? null }) };
    });
    if('blocked' in result)return err(reply.header('Retry-After',String(result.retry)),429,'locked','Too many wrong PINs. Wait before trying again.');
    if('invalid' in result)return notRecognised(reply);
    return result;
  });

  app.post('/api/gate/setup/complete', async (req, reply) => {
    const k = await kioskFrom(req); if (!k) return err(reply, 401, 'kiosk_unpaired', 'This browser is not paired as a gate.');
    const t = readTicket((req.body as any)?.ticket); if (!t || t.m !== 'setup' || (t.k !== k.id||t.kv!==k.key_epoch)) return err(reply, 401, 'ticket_invalid', 'Enter the PIN again.');
    const done = await gateTx(req,k,async (q) => {
      if(t.exp<=Date.now())throw new SessionFault(401,'ticket_invalid','Identification expired. Enter the PIN again.');
      await studentScope(q,t.s,k.hostel_id,true);
      const pin = (await q.query('SELECT id, status, enrolment_session_id FROM gate_pins WHERE id=$1 AND student_id=$2 FOR UPDATE', [t.pin,t.s])).rows[0];
      if (!pin) return 'invalid';
      if (pin.status === 'active') return 'done';                                    // idempotent retry
      if (pin.status !== 'pending') return 'invalid';
      const es = await q.query(`UPDATE enrolment_sessions SET status='completed', completed_at=now() WHERE id=$1 AND status='authorised' AND kiosk_id=$2 AND expires_at > now() RETURNING id`, [pin.enrolment_session_id, k.id]);
      if (!es.rows.length) return 'invalid';
      await q.query(`UPDATE gate_pins SET status='revoked', revoked_at=now() WHERE student_id=$1 AND status='active'`, [t.s]);   // replacement invalidates the old PIN
      await q.query(`UPDATE gate_pins SET status='active', activated_at=now() WHERE id=$1`, [pin.id]);
      await audit(q, { hostelId: k.hostel_id, studentId: t.s }, 'enrolment.completed_at_kiosk', { kioskId: k.id, method: 'Demo PIN verification' });
      return 'done';
    });
    if (done !== 'done') return err(reply, 409, 'setup_not_authorised', 'Setup is not authorised or has expired. Ask the guard.');
    publish({ type: 'enrolment', studentId: t.s, hostelId: k.hostel_id });
    return { ok: true };
  });

  app.post('/api/gate/action', async (req, reply) => {
    const k = await kioskFrom(req); if (!k) return err(reply, 401, 'kiosk_unpaired', 'This browser is not paired as a gate.');
    const b = (req.body ?? {}) as any;
    const t = readTicket(b.ticket, true); if (!t || t.m !== 'action' || (t.k !== k.id||t.kv!==k.key_epoch)) return err(reply, 401, 'ticket_invalid', 'Enter the PIN again.');
    const isOutpass = ['OUTPASS_DEPARTURE', 'OUTPASS_RETURN'].includes(b.action);
    if (!['OUT_COLLEGE', 'IN_HOSTEL', 'OUTPASS_DEPARTURE', 'OUTPASS_RETURN'].includes(b.action)) return err(reply, 400, 'bad_action', 'Unsupported action.');
    if (isOutpass && (!validId(b.outpassId) || b.outpassId !== t.outpassId)) return err(reply, 409, 'outpass_changed', 'Re-enter your PIN to identify the current outpass.');
    const cid = String(b.clientEventId ?? ''); if (!/^[A-Za-z0-9_-]{8,64}$/.test(cid)) return err(reply, 400, 'bad_event_id', 'Missing event id.');
    const existing = async (q: Q) => (await q.query(`SELECT e.*, st.name student_name, ki.name kiosk_name FROM gate_events e JOIN students st ON st.id=e.student_id JOIN kiosks ki ON ki.id=e.kiosk_id WHERE e.kiosk_id=$1 AND e.client_event_id=$2`, [k.id, cid])).rows[0];
    const matches = (e: any) => e.student_id === t.s && e.action === b.action && (e.outpass_id ?? null) === (isOutpass ? b.outpassId : null);
    // A queued event is accepted only if captured during the original 60-second identification window.
    // A stale permit cannot be used to identify another student or manufacture a new current scan.
    const capture = b.occurredAt ? Date.parse(b.occurredAt) : Date.now();
    if (!Number.isFinite(capture) || capture < (t.iat ?? t.exp-60_000)-5000 || capture > t.exp || capture > Date.now()+5000 || Date.now()>t.exp+72*3600_000)
      return err(reply,401,'ticket_invalid','Identification expired. Re-enter the PIN; the queued record needs staff review.');
    // Outpass movements are stamped on the business clock captured at identification (frozen only in development).
    const occurredAt = new Date(isOutpass ? (t.businessAt ?? t.iat) + (t.businessFrozen ? 0 : Math.max(0, capture - t.iat)) : capture);
    if (!Number.isFinite(+occurredAt)) return err(reply, 401, 'ticket_invalid', 'Re-enter the PIN.');

    const destinationDefault = b.action === 'OUT_COLLEGE' ? String(b.destination || 'College').slice(0, 80) : null;
    let result: any;
    try {
    result=await gateTx(req,k,async q=>{
      if(Date.now()>t.exp+72*3600_000)throw new SessionFault(401,'ticket_invalid','Queued identification expired.');
      const live=await studentScope(q,t.s,k.hostel_id,true);
      if(!(await q.query("SELECT id FROM gate_pins WHERE id=$1 AND student_id=$2 AND status='active' FOR UPDATE",[t.pin,t.s])).rows.length)throw new SessionFault(401,'ticket_invalid','PIN was revoked. Enter a current PIN.');
      const dup=await existing(q);
      if(dup){if(!matches(dup))throw new SessionFault(409,'event_conflict','This event ID belongs to a different action.');return {duplicate:true,event:dup};}
      const grant=H('grant',String(b.ticket));
      if((await q.query('SELECT id FROM gate_events WHERE kiosk_id=$1 AND identification_id=$2',[k.id,grant])).rows.length)
        throw new SessionFault(409,'identification_used','This identification already recorded an action. Enter your PIN again.');
      const skew=Math.round((capture-Date.now())/1000),flags:Record<string,unknown>={};
      if(Math.abs(skew)>300&&!b.queued)flags.clockSkewSeconds=skew;
      if(b.queued){flags.offlineQueued=true;flags.uploadDelaySeconds=Math.max(0,-skew);}
      let destination=destinationDefault;
      if(isOutpass){
        const changed=await transitionOutpass(q,{id:b.outpassId,studentId:t.s,hostelId:k.hostel_id,action:b.action,occurred:occurredAt});
        destination=changed.destination;
        if(changed.late)flags.lateReturn=true;
        if(changed.pastExpected)flags.pastExpectedReturn=true;
      }else{
        if((await q.query(`SELECT id FROM outpasses WHERE student_id=$1 AND status='departed'`,[t.s])).rows.length)
          throw new SessionFault(409,'outpass_active','Record the outpass return before another college movement.');
        if(b.action==='OUT_COLLEGE'){
          const lock=await goingOutLockedUntil(q,t.s,occurredAt);
          if(lock)throw new SessionFault(409,'already_out_today','Already marked going to college today. This is available again from 00:01 tomorrow.');
        }
        if(b.action==='IN_HOSTEL'){
          const lock=await movementLockedUntil(q,t.s,'IN_HOSTEL',occurredAt);
          if(lock)throw new SessionFault(409,'already_in_today','Already marked return to hostel today. This is available again from 00:01 tomorrow.');
        }
        const cur=(await presenceFor(q,[t.s])).get(t.s)!;
        const repeat=(b.action==='OUT_COLLEGE'&&cur.presence==='outside')||(b.action==='IN_HOSTEL'&&cur.presence==='inside');
        if(repeat&&!b.confirmRepeat&&!b.queued)throw new SessionFault(409,'repeat_needs_confirmation',`Already recorded as ${cur.presence==='outside'?'outside':'inside'}. Confirm to record again.`);
        if(repeat)flags.repeatConfirmed=true;
      }
      await q.query(`INSERT INTO gate_events(client_event_id,kiosk_id,hostel_id,student_id,assigned_hostel_id,action,destination,occurred_at,flags,identification_id,outpass_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING`,[cid,k.id,k.hostel_id,t.s,live.hostel_id,b.action,destination,occurredAt.toISOString(),JSON.stringify(flags),grant,isOutpass?b.outpassId:null]);
      const ev=await existing(q);
      if(!ev||!matches(ev))throw new SessionFault(409,'event_conflict','This event ID belongs to a different action.');
      if(b.action==='OUTPASS_RETURN'){
        await q.query(`UPDATE notifications SET resolved_at=$2 WHERE dedupe_key IN ($1,$3) AND resolved_at IS NULL`,[`outpass:${b.outpassId}:overdue:student`,occurredAt.toISOString(),`outpass:${b.outpassId}:overdue:security`]);
        if(flags.lateReturn)await createNotice(q,{audience:'security',hostelId:k.hostel_id,key:`outpass:${b.outpassId}:late`,kind:'outpass_late',title:'Late outpass return recorded',body:'An outpass return after 9 PM needs follow-up. Open Outpasses for the student and recorded time.',now:occurredAt});
      }
      return {duplicate:false,event:ev};
    });
    } catch (e) { if (e instanceof OutpassError) return err(reply, e.status, e.code, e.message); throw e; }
    const ev=result.event;
    if(!ev) return err(reply,409,'identification_used','This identification already recorded an action. Enter your PIN again.');
    publish({ type: 'gate_event', studentId: t.s, hostelId: k.hostel_id });
    return { duplicate: result.duplicate, event: eventDto(ev) };
  });

  // ---------- admin (minimal in this slice) ----------
  app.post('/api/admin/accounts/:id/revoke-sessions',{preHandler:need('admin')},async(req,reply)=>{
    const id=(req.params as any).id,reason=(req.body as any)?.reason;
    if(!/^[0-9a-f-]{36}$/i.test(id)||typeof reason!=='string'||reason.trim().length<3||reason.length>200)
      return err(reply,400,'bad_revocation','Choose an account and add a reason of 3–200 characters.');
    const result=await db.tx(async q=>{
      await lockAccounts(q,[req.auth!.accountId,id]);
      const actor=await loadAuth(req,q);
      if(!actor)throw new SessionFault(401,'unauthenticated','Your session ended. Please sign in again.');
      if(actor.role!=='admin'||!actor.hasPassword)throw new SessionFault(403,'forbidden','Administrator access required.');
      if(!actor.passwordFresh||!actor.mfaFresh||!actor.mfaVerified)throw new SessionFault(403,'fresh_auth_required','Sign in again and verify your authenticator before signing out another account.');
      const target=(await q.query('SELECT id FROM accounts WHERE id=$1',[id])).rows[0];
      if(!target)return null;
      await q.query('UPDATE accounts SET session_epoch=session_epoch+1 WHERE id=$1',[id]);
      const rows=(await q.query('UPDATE sessions SET revoked_at=clock_timestamp() WHERE account_id=$1 AND revoked_at IS NULL RETURNING id',[id])).rows;
      await q.query('DELETE FROM duty_assignments WHERE account_id=$1',[id]);
      await audit(q,actor,'auth.sessions_revoked_by_admin',{targetAccountId:id,count:rows.length,reason:reason.trim()});
      return {revoked:rows.length};
    });
    if(!result)return err(reply,404,'not_found','Account not found.');
    if(id===req.auth!.accountId)reply.clearCookie(sessionCookie(cfg),{path:'/',secure:cfg.env==='production',httpOnly:true,sameSite:'lax'});
    publish({type:'session',accountId:id});return result;
  });
  app.get('/api/admin/security',{preHandler:need('admin')},async()=>securitySummary(db));
  app.get('/api/admin/overview', { preHandler: need('admin') }, async () => {
    await expireStale(db);
    const accounts = (await db.query(`SELECT a.id, aa.email, aa.role, aa.hostel_id, (a.id IS NOT NULL) registered, (a.password_hash IS NOT NULL) has_password FROM approved_accounts aa LEFT JOIN accounts a ON a.email=aa.email ORDER BY aa.role, aa.email`)).rows;
    const studs = (await db.query(`SELECT st.id, st.name, st.roll_no, sa.hostel_id, sa.room FROM students st JOIN student_assignments sa ON sa.student_id=st.id AND sa.effective_to IS NULL ORDER BY sa.hostel_id, sa.room`)).rows;
    const ids = studs.map(s => s.id); const pres = await presenceFor(db, ids); const gs = await gateSetupFor(db, ids);
    const kiosks = (await db.query('SELECT id, name, hostel_id, last_seen_at,key_epoch,disabled FROM kiosks ORDER BY id')).rows;
    const duties=await Promise.all(kiosks.map(k=>activeDuty(db,k.hostel_id,cfg.sessionTtlMs)));
    const duty=duties.flatMap((d,i)=>d?[{hostel_id:kiosks[i].hostel_id,started_at:d.started_at}]:[]);
    const n = (await db.query('SELECT count(*)::int c FROM gate_events')).rows[0].c;
    const audits = (await db.query('SELECT at, action, hostel_id, details FROM audit_log ORDER BY id DESC LIMIT 15')).rows;
    return { daily:await dailyRoster(db,await appNow()), demo:cfg.env!=='production', accounts, students: studs.map(s => ({ ...s, presence: pres.get(s.id)!.presence, gateSetup: gs.get(s.id) })),
             kiosks: kiosks.map(k => ({ ...k, last_seen_at: k.last_seen_at && new Date(k.last_seen_at).toISOString() })),
             duty, gateEventCount: n, audit: audits };
  });

  app.post('/api/admin/students/:id/revoke-pin',{preHandler:need('admin')},async(req,reply)=>{
    const id=(req.params as any).id,reason=(req.body as any)?.reason;
    if(typeof reason!=='string'||reason.trim().length<3||reason.length>200)return err(reply,400,'bad_reason','Add a reason of 3–200 characters.');
    const result=await authTx(req,async(q,a)=>{
      await q.query('SELECT id FROM students WHERE id=$1 FOR UPDATE',[id]);
      const row=(await q.query('SELECT hostel_id FROM student_assignments WHERE student_id=$1 AND effective_to IS NULL',[id])).rows[0];
      if(!row)throw new SessionFault(404,'not_found','Student not found.');
      const pins=(await q.query("UPDATE gate_pins SET status='revoked',revoked_at=clock_timestamp() WHERE student_id=$1 AND status IN ('pending','active') RETURNING id",[id])).rows;
      await q.query('UPDATE enrolment_codes SET expires_at=clock_timestamp() WHERE student_id=$1 AND redeemed_at IS NULL',[id]);
      await q.query("UPDATE enrolment_sessions SET status='cancelled' WHERE student_id=$1 AND status IN ('redeemed','authorised')",[id]);
      await audit(q,{...a,studentId:id},'pin.revoked_by_admin',{count:pins.length,reason:reason.trim()});return {revoked:pins.length,hostelId:row.hostel_id};
    },['admin'],true);
    publish({type:'enrolment',studentId:id,hostelId:result.hostelId});return {revoked:result.revoked};
  });
  app.post('/api/admin/gates/:id/credential',{preHandler:need('admin')},async(req,reply)=>{
    const id=(req.params as any).id,body=req.body as any;
    if(!['rotate','revoke'].includes(body?.action)||typeof body?.reason!=='string'||body.reason.trim().length<3||body.reason.length>200)
      return err(reply,400,'bad_credential_action','Choose rotate or revoke and add a reason of 3–200 characters.');
    const result=await authTx(req,async(q,a)=>{
      const k=(await q.query('SELECT id,hostel_id,key_epoch FROM kiosks WHERE id=$1 FOR UPDATE',[id])).rows[0];if(!k)throw new SessionFault(404,'not_found','Gate not found.');
      const key=body.action==='rotate'?'kiosk_'+randomToken():null;
      await q.query('UPDATE kiosks SET key_epoch=key_epoch+1,disabled=$2,key_hash=COALESCE($3,key_hash),last_seen_at=NULL WHERE id=$1',[id,!key,key?H('kiosk',key):null]);
      await audit(q,{...a,hostelId:k.hostel_id},'gate.credential_'+body.action,{kioskId:id,epoch:k.key_epoch+1,reason:body.reason.trim()});
      return {pairingKey:key,epoch:k.key_epoch+1,revoked:!key};
    },['admin'],true);return result;
  });


  // ---------- current enrolment: guard issues a setup code after an identity check ----------
  app.post('/api/security/students/:id/setup-code', {preHandler:[security,requireDuty]}, async(req,reply)=>{
    const a=req.auth!, id=(req.params as any).id;
    if((req.body as any)?.identityChecked!==true) return err(reply,400,'identity_check_required','Check the student identity first.');
    if(!/^[0-9a-f-]{36}$/i.test(id)) return err(reply,400,'bad_id','Invalid student.');
    await expireStale(db);
    const student=(await db.query(`SELECT st.id,st.name FROM students st JOIN student_assignments sa ON sa.student_id=st.id AND sa.effective_to IS NULL
      JOIN accounts a ON a.student_id=st.id AND a.status='active' AND a.password_hash IS NOT NULL
      WHERE st.id=$1 AND sa.hostel_id=$2 AND st.status='active'`,[id,a.hostelId])).rows[0];
    if(!student) return err(reply,404,'not_found','Student must finish account creation and belong to this hostel.');
    const ks=(await db.query('SELECT id FROM kiosks WHERE hostel_id=$1 ORDER BY id',[a.hostelId])).rows;
    const kioskId=(req.body as any)?.kioskId ?? ks[0]?.id;
    if(!ks.some(k=>k.id===kioskId)) return err(reply,400,'bad_kiosk','Choose this hostel’s gate.');
    const code=enrolmentCode();
    await dutyTx(req,async q=>{
      await q.query(`UPDATE gate_pins SET status='revoked',revoked_at=now() WHERE student_id=$1 AND status='pending'`,[id]);
      await q.query(`UPDATE enrolment_sessions SET status='cancelled' WHERE student_id=$1 AND status IN ('redeemed','authorised')`,[id]);
      await q.query('UPDATE enrolment_codes SET expires_at=now() WHERE student_id=$1 AND redeemed_at IS NULL',[id]);
      await q.query(`INSERT INTO enrolment_codes(student_id,code_hash,expires_at,kiosk_id) VALUES($1,$2,now()+interval '5 minutes',$3)`,[id,H('gate-setup',code),kioskId]);
      await audit(q,{...a,studentId:id},'enrolment.guard_code_issued',{kioskId});
    });
    return {code:`${code.slice(0,4)}-${code.slice(4)}`,student:student.name,kioskId,expiresAt:new Date(Date.now()+300_000).toISOString()};
  });
  app.post('/api/gate/enrol',async(req,reply)=>{
    const k=await kioskFrom(req);if(!k)return err(reply,401,'kiosk_unpaired','Pair this gate first.');
    if(!await consumeOtpQuota(db,H('gate-redeem',k.id),6,300_000))return err(reply,429,'rate_limited','Too many attempts. Wait five minutes.');
    const code=normaliseCode(String((req.body as any)?.code??''));
    const row=(await db.query(`SELECT ec.id,ec.student_id,st.email,st.name,sa.room FROM enrolment_codes ec JOIN students st ON st.id=ec.student_id AND st.status='active'
      JOIN student_assignments sa ON sa.student_id=st.id AND sa.effective_to IS NULL
      WHERE ec.code_hash=$1 AND ec.redeemed_at IS NULL AND ec.expires_at>now() AND sa.hostel_id=$2 AND ec.kiosk_id=$3`,[H('gate-setup',code),k.hostel_id,k.id])).rows[0];
    if(!row){return err(reply,400,'invalid_code','Setup code is invalid, expired or already used.');}
    let issuedPin='';
    const setup=await gateTx(req,k,async q=>{
      await studentScope(q,row.student_id,k.hostel_id,true);
      const consumed=await q.query('UPDATE enrolment_codes SET redeemed_at=now() WHERE id=$1 AND redeemed_at IS NULL AND expires_at>clock_timestamp() AND kiosk_id=$2 RETURNING id',[row.id,k.id]);
      if(!consumed.rows.length)return null;
      await q.query(`UPDATE gate_pins SET status='revoked',revoked_at=now() WHERE student_id=$1 AND status='pending'`,[row.student_id]);
      await q.query(`UPDATE enrolment_sessions SET status='cancelled' WHERE student_id=$1 AND status IN ('redeemed','authorised')`,[row.student_id]);
      const es=(await q.query(`INSERT INTO enrolment_sessions(student_id,hostel_id,kiosk_id,status,authorised_at,expires_at) VALUES($1,$2,$3,'authorised',now(),now()+interval '30 minutes') RETURNING id`,[row.student_id,k.hostel_id,k.id])).rows[0];
      for(let n=0;n<30;n++){issuedPin=gatePin();if(!(await q.query(`SELECT 1 FROM gate_pins WHERE pin_hmac=$1 AND status<>'revoked'`,[H('pin',issuedPin)])).rows.length)break;}
      const pin=(await q.query(`INSERT INTO gate_pins(student_id,pin_hmac,status,enrolment_session_id) VALUES($1,$2,'pending',$3) RETURNING id`,[row.student_id,H('pin',issuedPin),es.id])).rows[0];
      await transport.send(q,row.email,'Your hostel gate PIN',`Hi ${row.name}, your gate PIN is ${issuedPin}. Activate it now at the gate. Do not share it.`);
      await audit(q,{studentId:row.student_id,hostelId:k.hostel_id},'enrolment.code_entered_at_gate',{kioskId:k.id});
      return pin.id;
    });
    if(!setup)return err(reply,409,'code_used','Code already used. Ask the guard for a new one.');
    publish({type:'enrolment',studentId:row.student_id,hostelId:k.hostel_id});
    return {mode:'setup',student:{name:row.name,room:row.room},ticket:signTicket({m:'setup',s:row.student_id,k:k.id,kv:k.key_epoch,pin:setup,exp:Date.now()+60_000})};
  });

  // ---------- daily obligations, inbox and follow-up ----------
  app.get('/api/notifications',{preHandler:need()},async req=>{
    await tick();const a=req.auth!, now=await appNow();
    const rows=(await db.query(`SELECT n.*,r.read_at,r.snoozed_until FROM notifications n LEFT JOIN notification_receipts r ON r.notification_id=n.id AND r.account_id=$1
      WHERE n.audience=$2 AND n.resolved_at IS NULL AND n.created_at<=$5 AND
      (($2='student' AND n.student_id=$3) OR ($2<>'student' AND (n.hostel_id=$4 OR ($2='admin' AND n.hostel_id IS NULL))))
      ORDER BY n.created_at DESC,n.id LIMIT 100`,[a.accountId,a.role,a.studentId,a.hostelId,now.toISOString()])).rows;
    return {now:now.toISOString(),items:rows.map(n=>({id:n.id,title:n.title,body:n.body,kind:n.kind,complaintId:/^complaint:([0-9a-f-]{36}):/.exec(String(n.dedupe_key))?.[1]??null,createdAt:new Date(n.created_at).toISOString(),dueAt:n.due_at?new Date(n.due_at).toISOString():null,read:!!n.read_at,snoozedUntil:n.snoozed_until?new Date(n.snoozed_until).toISOString():null,visible:!n.snoozed_until||+new Date(n.snoozed_until)<=+now}))};
  });
  async function noticeFor(req:FastifyRequest,q:Q=db) {
    const a=req.auth!;return (await q.query(`SELECT * FROM notifications WHERE id=$1 AND audience=$2 AND
      (($2='student' AND student_id=$3) OR ($2<>'student' AND (hostel_id=$4 OR ($2='admin' AND hostel_id IS NULL))))`,[(req.params as any).id,a.role,a.studentId,a.hostelId])).rows[0];
  }
  app.post('/api/notifications/:id/read',{preHandler:need()},async(req,reply)=>{
    return authTx(req,async q=>{const n=await noticeFor(req,q);if(!n)throw new SessionFault(404,'not_found','Notification not found.');
    await q.query(`INSERT INTO notification_receipts(notification_id,account_id,read_at) VALUES($1,$2,$3) ON CONFLICT(notification_id,account_id) DO UPDATE SET read_at=EXCLUDED.read_at`,[n.id,req.auth!.accountId,(await appNow(q)).toISOString()]);return {ok:true};});
  });
  app.post('/api/notifications/:id/snooze',{preHandler:need('student')},async(req,reply)=>{
    return authTx(req,async q=>{const n=await noticeFor(req,q),now=await appNow(q);
    if(!n || n.resolved_at)throw new SessionFault(404,'not_found','Reminder is no longer active.');
    if(!['morning_reminder','evening_reminder'].includes(n.kind)||!n.due_at || +new Date(n.due_at)<=+now)throw new SessionFault(409,'cannot_snooze','The deadline has passed. Please verify at the gate.');
    const until=new Date(Math.min(+now+600_000,+new Date(n.due_at)));
    await q.query(`INSERT INTO notification_receipts(notification_id,account_id,snoozed_until) VALUES($1,$2,$3) ON CONFLICT(notification_id,account_id) DO UPDATE SET snoozed_until=EXCLUDED.snoozed_until,read_at=NULL`,[n.id,req.auth!.accountId,until.toISOString()]);
    return {snoozedUntil:until.toISOString(),deadline:new Date(n.due_at).toISOString()};});
  });
  app.post('/api/student/declaration',{preHandler:need('student')},async(req,reply)=>{
    const a=req.auth!,now=await appNow(),day=dayAt(now),reason=String((req.body as any)?.reason??'').trim();
    if(!reason||reason.length>500)return err(reply,400,'bad_reason','Add a reason up to 500 characters.');
    const daily=await dailyRoster(db,now,undefined,a.studentId!);if(!daily.collegeDay)return err(reply,409,'not_required','No morning declaration is needed on this non-college day.');
    const timely=+now<=+at(day,'08:30');
    await authTx(req,async q=>{
      await q.query(`INSERT INTO daily_declarations(student_id,day,reason,created_at,timely) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(student_id,day) DO UPDATE SET reason=EXCLUDED.reason`,[a.studentId,day,reason,now.toISOString(),timely]);
      await audit(q,a,'daily.declaration',{day,timely});
      await createNotice(q,{audience:'security',hostelId:daily.roster[0].hostelId,key:`declaration:${day}:${a.studentId}`,kind:'declaration',title:`${daily.roster[0].name} is staying back`,body:`Room ${daily.roster[0].room}. ${reason}${timely?'':' · Reported after 8:30 AM; departure remains unverified.'}`,now});
    });
    await tick();publish({type:'daily',studentId:a.studentId,hostelId:daily.roster[0].hostelId});return {ok:true,timely,eveningDeadline:at(day,'20:30').toISOString()};
  });
  app.post('/api/security/students/:id/followup',{preHandler:[security,requireDuty]},async(req,reply)=>{
    const a=req.auth!,id=(req.params as any).id,note=String((req.body as any)?.note??'').trim(),now=await appNow();
    if(!note||note.length>500)return err(reply,400,'bad_note','Add a note up to 500 characters.');
    const scoped=await dailyRoster(db,now,a.hostelId!,id);if(!scoped.roster.length)return err(reply,404,'not_found','Student not found in this hostel.');
    await dutyTx(req,async q=>{await q.query('INSERT INTO followup_notes(student_id,hostel_id,day,note,actor_account_id,created_at) VALUES($1,$2,$3,$4,$5,$6)',[id,a.hostelId,dayAt(now),note,a.accountId,now.toISOString()]);
    await audit(q,{...a,studentId:id},'daily.followup_note',{note});});publish({type:'daily',hostelId:a.hostelId});return {ok:true,note:'Note saved. This does not create a gate verification.'};
  });
  app.post('/api/security/students/:id/approved-leave',{preHandler:[security,requireDuty]},async(req,reply)=>{
    const a=req.auth!,id=(req.params as any).id,b=req.body as any,now=await appNow();
    if(!validDay(b.startsOn)||!validDay(b.endsOn)||b.endsOn<b.startsOn||!String(b.reference??'').trim()||String(b.reference).length>200||b.paperChecked!==true)return err(reply,400,'bad_leave','Check the approved paper form, reference and date range.');
    if(!(await dailyRoster(db,now,a.hostelId!,id)).roster.length)return err(reply,404,'not_found','Student not found in this hostel.');
    await dutyTx(req,async q=>{await q.query('INSERT INTO approved_leaves(student_id,starts_on,ends_on,reference,recorded_by) VALUES($1,$2,$3,$4,$5)',[id,b.startsOn,b.endsOn,b.reference,a.accountId]);await audit(q,{...a,studentId:id},'leave.paper_recorded',{startsOn:b.startsOn,endsOn:b.endsOn,reference:b.reference});});
    await tick();publish({type:'daily',studentId:id,hostelId:a.hostelId});return {ok:true};
  });
  app.post('/api/admin/calendar',{preHandler:need('admin')},async(req,reply)=>{
    const a=req.auth!,b=req.body as any;if(!validDay(b.day)||typeof b.collegeDay!=='boolean'||!String(b.reason??'').trim()||String(b.reason).length>200)return err(reply,400,'bad_calendar','Choose a valid day and add a reason.');
    await authTx(req,async q=>{await q.query('INSERT INTO calendar_days(day,college_day,reason,updated_by) VALUES($1,$2,$3,$4) ON CONFLICT(day) DO UPDATE SET college_day=EXCLUDED.college_day,reason=EXCLUDED.reason,updated_by=EXCLUDED.updated_by',[b.day,b.collegeDay,b.reason,a.accountId]);await audit(q,a,'calendar.changed',b);},['admin'],true);publish({type:'daily'});return {ok:true};
  });
  if(cfg.env!=='production')app.post('/api/admin/demo-clock',{preHandler:need('admin')},async(req,reply)=>{
    const value=(req.body as any)?.instant;
    await authTx(req,async q=>{
    if(value===null)await q.query('DELETE FROM demo_clock');
    else {const d=new Date(value);if(!Number.isFinite(+d))throw new SessionFault(400,'bad_clock','Choose a valid demo time.');await q.query('INSERT INTO demo_clock(singleton,instant) VALUES(true,$1) ON CONFLICT(singleton) DO UPDATE SET instant=EXCLUDED.instant',[d.toISOString()]);}
    },['admin'],true);
    await tick();publish({type:'daily'});return {now:(await appNow()).toISOString()};
  });

  app.get('/api/mess/dashboard',{preHandler:need('mess')},async req=>{
    const a=req.auth!,now=await appNow(),day=dayAt(now),start=new Date(+at(day,'00:00')-86400_000);
    const hostel=(await db.query('SELECT name FROM hostels WHERE id=$1',[a.hostelId])).rows[0];
    const announcements=(await db.query(`SELECT m.id,m.meal,m.kind,m.corrects_id,m.created_at,(SELECT c.id FROM mess_announcements c WHERE c.corrects_id=m.id) superseded_by
      FROM mess_announcements m WHERE m.hostel_id=$1 AND m.created_at >=$2 AND m.created_at<=$3 ORDER BY m.created_at DESC`,[a.hostelId,start.toISOString(),now.toISOString()])).rows;
    return {hostel:hostel.name,now:now.toISOString(),correctionWindowMinutes:MESS_CORRECTION_WINDOW_MS/60_000,announcements:announcements.map(n=>({id:n.id,meal:n.meal,kind:n.kind,correctsId:n.corrects_id,supersededBy:n.superseded_by,at:new Date(n.created_at).toISOString()}))};
  });
  app.post('/api/mess/announce',{preHandler:need('mess')},async(req,reply)=>{
    const a=req.auth!,b=req.body as any,now=await appNow();
    if(!['breakfast','lunch','dinner'].includes(b.meal)||!/^[-\w]{8,64}$/.test(b.clientId??''))return err(reply,400,'bad_announcement','Choose a meal and a valid request ID.');
    const result=await authTx(req,async q=>{
      const existing=(await q.query('SELECT id,meal FROM mess_announcements WHERE hostel_id=$1 AND client_id=$2',[a.hostelId,b.clientId])).rows[0];
      if(existing){if(existing.meal!==b.meal)return {conflict:true};return {duplicate:true,id:existing.id};}
      const recent=(await q.query(`SELECT id FROM mess_announcements WHERE hostel_id=$1 AND meal=$2 AND created_at>$3 ORDER BY created_at DESC LIMIT 1`,[a.hostelId,b.meal,new Date(+now-600_000).toISOString()])).rows;
      if(recent.length&&!b.confirmAgain)return {confirm:true};
      const item=(await q.query(`INSERT INTO mess_announcements(hostel_id,meal,client_id,created_at,created_by) VALUES($1,$2,$3,$4,$5) RETURNING id`,[a.hostelId,b.meal,b.clientId,now.toISOString(),a.accountId])).rows[0];
      const students=(await q.query(`SELECT st.id FROM students st JOIN student_assignments sa ON sa.student_id=st.id AND sa.effective_to IS NULL WHERE sa.hostel_id=$1 AND st.status='active'`,[a.hostelId])).rows;
      const title=b.meal[0].toUpperCase()+b.meal.slice(1)+' is ready';
      for(const student of students)await createNotice(q,{audience:'student',studentId:student.id,hostelId:a.hostelId!,key:`mess:${item.id}:${student.id}`,kind:'mess',title,body:'Your hostel mess has started serving.',now});
      await audit(q,a,'mess.announced',{meal:b.meal,recipients:students.length});return {id:item.id,recipients:students.length};
    });
    if(result.conflict)return err(reply,409,'event_conflict','This request ID was used for a different meal.');
    if(result.confirm)return err(reply,409,'confirm_again','This meal was announced in the last ten minutes. Send again?');
    publish({type:'mess',hostelId:a.hostelId});return result;
  });
  // A correction or withdrawal never edits the original: it adds a new row that points at it, so history is kept.
  // Recipients are the students assigned to the hostel at the moment of the correction.
  app.post('/api/mess/announcements/:id/correct',{preHandler:need('mess')},async(req,reply)=>{
    const a=req.auth!,b=(req.body??{}) as any,id=(req.params as any).id,now=await appNow(),kind=b.kind;
    if(!['correct','withdraw'].includes(kind)||!/^[-\w]{8,64}$/.test(b.clientId??'')||(kind==='correct'&&!['breakfast','lunch','dinner'].includes(b.meal)))
      return err(reply,400,'bad_correction','Choose a correction or withdrawal and a valid request ID.');
    const cap=(m:string)=>m[0].toUpperCase()+m.slice(1);
    const result=await authTx(req,async q=>{
      const orig=(await q.query('SELECT * FROM mess_announcements WHERE id=$1 AND hostel_id=$2 FOR UPDATE',[id,a.hostelId])).rows[0];
      if(!orig)return {notFound:true};
      const existing=(await q.query('SELECT * FROM mess_announcements WHERE hostel_id=$1 AND client_id=$2',[a.hostelId,b.clientId])).rows[0];
      if(existing){
        if(existing.corrects_id===id&&existing.kind===kind&&(kind==='withdraw'||existing.meal===b.meal))return {duplicate:true,id:existing.id};
        return {conflict:true};
      }
      if(orig.kind==='withdraw')return {state:'already_withdrawn'};
      if((await q.query('SELECT id FROM mess_announcements WHERE corrects_id=$1',[id])).rows.length)return {state:'already_corrected'};
      if(+now-+new Date(orig.created_at)>MESS_CORRECTION_WINDOW_MS)return {state:'too_old'};
      if(kind==='correct'&&b.meal===orig.meal)return {state:'same_meal'};
      const meal=kind==='correct'?b.meal:orig.meal;
      const item=(await q.query(`INSERT INTO mess_announcements(hostel_id,meal,client_id,created_at,created_by,kind,corrects_id) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [a.hostelId,meal,b.clientId,now.toISOString(),a.accountId,kind,id])).rows[0];
      const students=(await q.query(`SELECT st.id FROM students st JOIN student_assignments sa ON sa.student_id=st.id AND sa.effective_to IS NULL WHERE sa.hostel_id=$1 AND st.status='active'`,[a.hostelId])).rows;
      const earlier=orig.kind==='correct'?`Correction: ${cap(orig.meal)} is ready`:`${cap(orig.meal)} is ready`;
      const title=kind==='correct'?`Correction: ${cap(meal)} is ready`:'Mess notice withdrawn';
      const body=kind==='correct'?`Please ignore the earlier “${earlier}” notice. ${cap(meal)} is being served.`:`Please ignore the earlier “${earlier}” notice. It was sent by mistake.`;
      for(const student of students)await createNotice(q,{audience:'student',studentId:student.id,hostelId:a.hostelId!,key:`mess:${item.id}:${student.id}`,kind:'mess',title,body,now});
      await audit(q,a,'mess.corrected',{kind,meal,correctsId:id,recipients:students.length});
      return {id:item.id,recipients:students.length};
    });
    if(result.notFound)return err(reply,404,'not_found','Announcement not found.');
    if(result.conflict)return err(reply,409,'event_conflict','This request ID was used for a different correction.');
    if(result.state==='already_withdrawn')return err(reply,409,'already_withdrawn','That notice was already withdrawn.');
    if(result.state==='already_corrected')return err(reply,409,'already_corrected','That announcement was already corrected or withdrawn.');
    if(result.state==='too_old')return err(reply,409,'correction_window_closed',`Announcements can be corrected for ${MESS_CORRECTION_WINDOW_MS/3600_000} hours. Send a new announcement instead.`);
    if(result.state==='same_meal')return err(reply,400,'bad_correction','Choose a different meal, or withdraw the notice.');
    publish({type:'mess',hostelId:a.hostelId});return result;
  });
  app.post('/api/security/students/:id/parcel',{preHandler:[security,requireDuty]},async(req,reply)=>{
    const a=req.auth!,id=(req.params as any).id,b=req.body as any,now=await appNow();
    if(!/^[-\w]{8,64}$/.test(b.clientId??''))return err(reply,400,'bad_event_id','Missing request ID.');
    if(!(await dailyRoster(db,now,a.hostelId!,id)).roster.length)return err(reply,404,'not_found','Student not found in this hostel.');
    await dutyTx(req,async q=>{await createNotice(q,{audience:'student',studentId:id,hostelId:a.hostelId!,key:`parcel:${a.hostelId}:${b.clientId}`,kind:'parcel',title:'Your parcel has arrived',body:'Received by security. Collect it from the guard.',now});
    await audit(q,{...a,studentId:id},'parcel.received');});return {ok:true};
  });

  // Close hijacked SSE replies before shutdown so clients reconnect to the restarted server.
  const closeStreams=new Set<()=>void>();
  const streamCounts=new Map<string,number>(),accountStreams=new Map<string,number>(),streamLimitPerSession=3,streamLimitPerAccount=6,streamLimitTotal=1000;
  app.addHook('preClose',async()=>{for(const close of closeStreams)close();});

  // ---------- live updates (Server-Sent Events) ----------
  app.get('/api/stream', { preHandler: need() }, (req, reply) => {
    const a = req.auth!;
    const active=streamCounts.get(a.sessionId)??0;
    const byAccount=accountStreams.get(a.accountId)??0;
    if(active>=streamLimitPerSession||byAccount>=streamLimitPerAccount||closeStreams.size>=streamLimitTotal)return err(reply.header('Retry-After','30'),429,'stream_limit','Too many live update connections.');
    streamCounts.set(a.sessionId,active+1);accountStreams.set(a.accountId,byAccount+1);
    reply.hijack();
    req.raw.socket?.setTimeout(0);
    reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-store, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
      'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'same-origin',
      'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      'Permissions-Policy':'camera=(), microphone=(), geolocation=(), payment=(), usb=()',...(cfg.env==='production'?{'Strict-Transport-Security':'max-age=31536000'}:{}) });
    reply.raw.write('retry: 3000\n\n');
    let closed=false,inflight:Promise<boolean>|null=null;
    // Overlapping events share one sign-in check per stream instead of queueing duplicate database work.
    const recheck=()=>inflight??=checkSession().finally(()=>{inflight=null;});
    const checkSession=async()=>{
      if(closed)return false;
      try{const current=await loadAuth(req);if(current&&(current.role!=='admin'||current.mfaVerified))return !closed;}catch{}
      if(!closed){reply.raw.write('event: session-ended\ndata: {}\n\n');close();}
      return false;
    };
    const on = async(e: LiveEvent) => {
      const mine = a.role === 'admin' || (e.type === 'transport' && (a.role === 'transport' || a.role === 'student')) || (a.role === 'mess' && e.hostelId === a.hostelId) || (a.role === 'student' && e.studentId === a.studentId) || (a.role === 'security' && e.hostelId === a.hostelId);
      // Revalidate delivered signals and revocations; unrelated student traffic must not query every session.
      if(!mine&&(e.type!=='session'||(e.accountId&&e.accountId!==a.accountId)))return;
      if(!await recheck())return;
      if (mine) reply.raw.write(`data: ${JSON.stringify({ type: e.type })}\n\n`);   // no payload: clients refetch through authorised endpoints
    };
    bus.on('live', on);
    const ping = setInterval(() => {void recheck().then(valid=>{if(valid)reply.raw.write(': ping\n\n');});},25_000);
    const cleanup=()=>{if(closed)return;closed=true;clearInterval(ping);bus.off('live',on);closeStreams.delete(close);const left=(streamCounts.get(a.sessionId)??1)-1;if(left<=0)streamCounts.delete(a.sessionId);else streamCounts.set(a.sessionId,left);const acct=(accountStreams.get(a.accountId)??1)-1;if(acct<=0)accountStreams.delete(a.accountId);else accountStreams.set(a.accountId,acct);};
    const close=()=>{cleanup();reply.raw.end();};
    closeStreams.add(close);req.raw.on('close',cleanup);
  });

  // ---------- phone notifications (Web Push; see docs/PUSH.md) ----------
  const pushKeys=push_.vapidKeys(cfg.secret);
  push_.setPushSessionCap(cfg.sessionTtlMs);
  app.get('/api/push/key',{preHandler:need()},async()=>({publicKey:pushKeys.publicKey}));
  app.post('/api/push/subscribe',{preHandler:need()},async(req,reply)=>{
    const target=push_.validSubscription((req.body as any)?.subscription);
    if(!target)return err(reply,400,'bad_subscription','This browser gave an unsupported notification address.');
    const now=await appNow();
    const ok=await authTx(req,async(q,a)=>{
      if(!await consumeOtpQuota(q,H('push-subscribe',a.accountId),30,3600_000))return false;
      await push_.saveSubscription(q,{accountId:a.accountId,sessionId:a.sessionId,target,now});return true;
    });
    if(!ok)return err(reply,429,'rate_limited','Too many attempts. Try again later.');
    return {ok:true};
  });
  app.post('/api/push/unsubscribe',{preHandler:need()},async(req,reply)=>{
    const endpoint=(req.body as any)?.endpoint;
    if(typeof endpoint!=='string'||endpoint.length>1000)return err(reply,400,'bad_request','Unknown notification address.');
    await authTx(req,async(q,a)=>{await push_.removeSubscription(q,a.accountId,endpoint);});
    return {ok:true};
  });
  app.post('/api/push/test',{preHandler:need()},async(req,reply)=>{
    const now=await appNow();
    const r=await authTx(req,async(q,a)=>{
      if(!await consumeOtpQuota(q,H('push-test',a.accountId),3,600_000))return null;
      return push_.queueTest(q,a.accountId,now);
    });
    if(r===null)return err(reply,429,'rate_limited','You can send 3 test notifications every 10 minutes.');
    if(!r)return err(reply,409,'not_subscribed','Turn on notifications on this phone first.');
    return {queued:r};
  });

  // ---------- college bus (see docs/TRANSPORT.md) ----------
  const busFail=(reply:FastifyReply,e:unknown)=>{if(e instanceof bus_.TransportError)return err(reply,e.status,e.code,e.message);throw e;};
  const tell=async(q:Q,ids:string[],key:string,n:{title:string;body:string},now:Date)=>{
    for(const studentId of ids)await createNotice(q,{audience:'student',studentId,key:`${key}:${studentId}`,kind:'transport',title:n.title,body:n.body,now});
  };
  app.get('/api/transport/mine',{preHandler:need('student')},async req=>{
    const now=await appNow();return db.tx(q=>bus_.studentView(q,req.auth!.studentId!,dayAt(now),now));
  });
  app.post('/api/transport/book',{preHandler:need('student')},async(req,reply)=>{
    const b=req.body as any,now=await appNow();
    if(typeof b?.tripId!=='string'||!UUID.test(b.tripId))return err(reply,400,'bad_booking','Choose a bus.');
    try{
      const r=await authTx(req,async(q,a)=>{const res=await bus_.book(q,{studentId:a.studentId!,tripId:b.tripId,now});
        await audit(q,a,'transport.booked',{tripId:b.tripId,changed:res.changed});return res;},['student']);
      publish({type:'transport'});return r;
    }catch(e){return busFail(reply,e);}
  });
  app.post('/api/transport/cancel',{preHandler:need('student')},async(req,reply)=>{
    const b=req.body as any,now=await appNow();
    if(typeof b?.tripId!=='string'||!UUID.test(b.tripId))return err(reply,400,'bad_booking','Choose a bus.');
    try{
      await authTx(req,async(q,a)=>{await bus_.cancelOwn(q,{studentId:a.studentId!,tripId:b.tripId,now});await audit(q,a,'transport.cancelled',{tripId:b.tripId});},['student']);
      publish({type:'transport'});return {ok:true};
    }catch(e){return busFail(reply,e);}
  });
  app.get('/api/transport/board',{preHandler:need('transport')},async req=>{
    const now=await appNow();return db.tx(q=>bus_.board(q,dayAt(now),now));
  });
  const tripAction=(action:bus_.TripAction)=>async(req:FastifyRequest,reply:FastifyReply)=>{
    const id=(req.params as any).id,b=(req.body as any)??{},now=await appNow();
    if(!UUID.test(id))return err(reply,400,'bad_request','Unknown bus.');
    try{
      const r=await authTx(req,async(q,a)=>{
        const res=await bus_.changeTrip(q,{tripId:id,action,note:typeof b.note==='string'?b.note.slice(0,200):null,now,accountId:a.accountId});
        await tell(q,res.students,`transport:${id}:${action}:${+now}`,res,now);
        await audit(q,a,`transport.trip_${action}`,{tripId:id,notified:res.students.length});return {notified:res.students.length};
      },['transport']);
      publish({type:'transport'});return r;
    }catch(e){return busFail(reply,e);}
  };
  for(const action of ['confirm','cancel','depart','arrive'] as bus_.TripAction[])app.post(`/api/transport/trips/:id/${action}`,{preHandler:need('transport')},tripAction(action));
  app.post('/api/transport/trips/:id/delay',{preHandler:need('transport')},async(req,reply)=>{
    const id=(req.params as any).id,b=(req.body as any)??{},now=await appNow();
    if(!UUID.test(id))return err(reply,400,'bad_request','Unknown bus.');
    try{
      const r=await authTx(req,async(q,a)=>{
        const res=await bus_.delayTrip(q,{tripId:id,minutes:Number(b.minutes),note:typeof b.note==='string'?b.note:null,now,accountId:a.accountId});
        await tell(q,res.students,`transport:${id}:delay:${+now}`,res,now);
        await audit(q,a,'transport.trip_delay',{tripId:id,minutes:Number(b.minutes),notified:res.students.length});return {notified:res.students.length};
      },['transport']);
      publish({type:'transport'});return r;
    }catch(e){return busFail(reply,e);}
  });
  app.post('/api/transport/trips/:id/limits',{preHandler:need('transport')},async(req,reply)=>{
    const id=(req.params as any).id,b=(req.body as any)??{},now=await appNow();
    if(!UUID.test(id))return err(reply,400,'bad_request','Unknown bus.');
    try{
      await authTx(req,async(q,a)=>{await bus_.setLimits(q,{tripId:id,capacity:Number(b.capacity),minRiders:Number(b.minRiders),now,accountId:a.accountId});
        await audit(q,a,'transport.limits',{tripId:id,capacity:Number(b.capacity),minRiders:Number(b.minRiders)});},['transport']);
      publish({type:'transport'});return {ok:true};
    }catch(e){return busFail(reply,e);}
  });
  app.post('/api/transport/requests/:id/remove',{preHandler:need('transport')},async(req,reply)=>{
    const id=(req.params as any).id,now=await appNow();
    if(!UUID.test(id))return err(reply,400,'bad_request','Unknown booking.');
    try{
      await authTx(req,async(q,a)=>{const res=await bus_.removeRider(q,{requestId:id,now});
        await createNotice(q,{audience:'student',studentId:res.studentId,key:`transport:rm:${id}:${+now}`,kind:'transport',title:res.title,body:res.body,now});
        await audit(q,a,'transport.rider_removed',{requestId:id});},['transport']);
      publish({type:'transport'});return {ok:true};
    }catch(e){return busFail(reply,e);}
  });

  // ---------- complaints (see docs/COMPLAINTS-CONTRACT.md) ----------
  // Student identity, hostel and room come from the session and the current assignment, never from the body.
  app.get('/api/student/complaints', { preHandler: need('student') }, async (req) => {
    const rows = (await db.query(`${COMPLAINT_SELECT} WHERE c.student_id=$1 ORDER BY c.created_at DESC, c.id LIMIT 100`, [req.auth!.studentId])).rows;
    return { complaints: rows.map(studentView) };
  });
  app.post('/api/student/complaints', { preHandler: need('student') }, async (req, reply) => {
    const v = parseNew(req.body);
    if ('error' in v) return err(reply, 400, 'bad_complaint', v.error);
    const now = await appNow();
    let result: any;
    try {
      result = await authTx(req, async (q, a) => {
        const asg = (await q.query('SELECT hostel_id, room FROM student_assignments WHERE student_id=$1 AND effective_to IS NULL', [a.studentId])).rows[0];
        if (!asg) throw new SessionFault(403, 'forbidden', 'No active hostel assignment.');
        const same = (await q.query(`${COMPLAINT_SELECT} WHERE c.student_id=$1 AND c.client_id=$2`, [a.studentId, v.clientId])).rows[0];
        if (same) {
          const identical = same.category === v.category && same.title === v.title && same.description === v.description;
          return identical ? { duplicate: true, row: same } : { conflict: true };
        }
        const dup = (await q.query(`SELECT 1 FROM complaints WHERE student_id=$1 AND category=$2 AND lower(title)=lower($3) AND status<>'Resolved'`, [a.studentId, v.category, v.title])).rows.length;
        if (dup) return { openDuplicate: true };
        const counts = (await q.query(`SELECT count(*) FILTER (WHERE status<>'Resolved')::int open, count(*) FILTER (WHERE created_at>$2)::int recent FROM complaints WHERE student_id=$1`,
          [a.studentId, new Date(+now - 3_600_000).toISOString()])).rows[0];
        if (counts.open >= MAX_OPEN_PER_STUDENT || counts.recent >= MAX_NEW_PER_HOUR) return { limited: true };
        const id = (await q.query(`INSERT INTO complaints(student_id,hostel_id,room,client_id,category,title,description,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8) RETURNING id`,
          [a.studentId, asg.hostel_id, asg.room, v.clientId, v.category, v.title, v.description, now.toISOString()])).rows[0].id;
        await audit(q, { ...a, hostelId: asg.hostel_id }, 'complaint.submitted', { complaintId: id, category: v.category });
        await createNotice(q, { audience: 'security', hostelId: asg.hostel_id, key: `complaint:${id}:new`, kind: 'complaint', title: `New complaint: ${v.category}`, body: `Room ${asg.room}. ${v.title}`, now });
        return { row: (await q.query(`${COMPLAINT_SELECT} WHERE c.id=$1`, [id])).rows[0], hostelId: asg.hostel_id, created: true };
      }, ['student']);
    } catch (e: any) { if (e?.code === '23505') return err(reply, 409, 'duplicate_open', 'You already have an open complaint with this title and category.'); throw e; }
    if (result.conflict) return err(reply, 409, 'request_conflict', 'This request ID was already used for a different complaint.');
    if (result.openDuplicate) return err(reply, 409, 'duplicate_open', 'You already have an open complaint with this title and category.');
    if (result.limited) return err(reply, 429, 'complaint_limit', 'Too many open or recent complaints. Please wait or ask security.');
    if (result.created) publish({ type: 'complaint', studentId: req.auth!.studentId, hostelId: result.hostelId });
    return reply.code(result.created ? 201 : 200).send({ complaint: studentView(result.row), duplicate: !!result.duplicate });
  });
  app.post('/api/student/complaints/:id/reopen', { preHandler: need('student') }, async (req, reply) => {
    const id = String((req.params as any).id), reason = clean((req.body as any)?.reason, true);
    if (!UUID.test(id)) return err(reply, 404, 'not_found', 'Complaint not found.');
    if (!reason || reason.length > 500) return err(reply, 400, 'bad_reason', 'Explain why it needs reopening (up to 500 characters).');
    const now = await appNow();
    let result: any;
    try {
      result = await authTx(req, async (q, a) => {
        const c = (await q.query('SELECT * FROM complaints WHERE id=$1 AND student_id=$2 FOR UPDATE', [id, a.studentId])).rows[0];
        if (!c) return { missing: true };
        if (c.status === 'Reopen requested' && c.reopen_reason === reason) return { duplicate: true, hostelId: c.hostel_id };
        if (c.status !== 'Resolved') return { invalid: c.status };
        if (c.reopen_count >= MAX_REOPENS) return { limit: true };
        await q.query(`UPDATE complaints SET status='Reopen requested', reopen_reason=$2, reopen_count=reopen_count+1, resolved_at=NULL, updated_at=$3 WHERE id=$1`, [id, reason, now.toISOString()]);
        await audit(q, { ...a, hostelId: c.hostel_id }, 'complaint.reopen_requested', { complaintId: id });
        await createNotice(q, { audience: 'security', hostelId: c.hostel_id, key: `complaint:${id}:reopen:${c.reopen_count + 1}`, kind: 'complaint', title: 'Complaint reopen requested', body: `Room ${c.room}. ${c.title}`, now });
        return { hostelId: c.hostel_id, changed: true };
      }, ['student']);
    } catch (e: any) { if (e?.code === '23505') return err(reply, 409, 'duplicate_open', 'You already have an open complaint with this title and category.'); throw e; }
    if (result.missing) return err(reply, 404, 'not_found', 'Complaint not found.');
    if (result.invalid) return err(reply, 409, 'invalid_transition', `A ${result.invalid} complaint cannot be reopened.`);
    if (result.limit) return err(reply, 409, 'reopen_limit', 'This complaint has been reopened too many times. Ask security in person.');
    if (result.changed) publish({ type: 'complaint', studentId: req.auth!.studentId, hostelId: result.hostelId });
    const row = (await db.query(`${COMPLAINT_SELECT} WHERE c.id=$1 AND c.student_id=$2`, [id, req.auth!.studentId])).rows[0];
    return { complaint: studentView(row), duplicate: !!result.duplicate };
  });
  // Reading is hostel-scoped for any security account; writing needs the active duty phone (see below).
  app.get('/api/security/complaints', { preHandler: need('security') }, async (req) => {
    const rows = (await db.query(`${COMPLAINT_SELECT} WHERE c.hostel_id=$1 ORDER BY (c.status='Resolved'), c.updated_at DESC, c.id LIMIT 200`, [req.auth!.hostelId])).rows;
    return { complaints: rows.map(securityView), serviceContacts: SERVICE_CONTACTS };
  });
  app.post('/api/security/complaints/:id/status', { preHandler: [security, requireDuty] }, async (req, reply) => {
    const id = String((req.params as any).id), b = ((req.body && typeof req.body === 'object') ? req.body : {}) as any;
    if (!UUID.test(id)) return err(reply, 404, 'not_found', 'Complaint not found in this hostel.');
    if (!STATUSES.includes(b.status)) return err(reply, 400, 'bad_status', 'Choose a valid status.');
    const studentUpdate = parseOptionalText(b.studentUpdate, 500), privateNote = parseOptionalText(b.privateSecurityNote, 1000);
    if (typeof studentUpdate === 'object' && studentUpdate && 'error' in studentUpdate || typeof privateNote === 'object' && privateNote && 'error' in privateNote)
      return err(reply, 400, 'bad_note', 'Student update up to 500 characters; private note up to 1000.');
    const now = await appNow();
    const result = await dutyTx(req, async q => {
      const a = req.auth!;
      const c = (await q.query('SELECT * FROM complaints WHERE id=$1 AND hostel_id=$2 FOR UPDATE', [id, a.hostelId])).rows[0];
      if (!c) return { missing: true };
      if (!(GUARD_TRANSITIONS as any)[c.status]?.includes(b.status)) return { invalid: c.status };
      const su = studentUpdate === undefined ? c.student_update : studentUpdate, pn = privateNote === undefined ? c.private_security_note : privateNote;
      await q.query(`UPDATE complaints SET status=$2, student_update=$3, private_security_note=$4, last_updated_by=$5, updated_at=$6, resolved_at=CASE WHEN $2='Resolved' THEN $6::timestamptz ELSE NULL END WHERE id=$1`,
        [id, b.status, su, pn, a.accountId, now.toISOString()]);
      await audit(q, { ...a, studentId: c.student_id }, 'complaint.status', { complaintId: id, from: c.status, to: b.status });
      await createNotice(q, { audience: 'student', studentId: c.student_id, hostelId: c.hostel_id, key: `complaint:${id}:${b.status}:${+now}`, kind: 'complaint', title: `Complaint ${b.status.toLowerCase()}`, body: su ? `${c.title}. ${su}` : c.title, now });
      return { studentId: c.student_id, hostelId: c.hostel_id };
    });
    if (result.missing) return err(reply, 404, 'not_found', 'Complaint not found in this hostel.');
    if (result.invalid) return err(reply, 409, 'invalid_transition', `A ${result.invalid} complaint cannot move to ${b.status}.`);
    publish({ type: 'complaint', studentId: result.studentId, hostelId: result.hostelId });
    const row = (await db.query(`${COMPLAINT_SELECT} WHERE c.id=$1`, [id])).rows[0];
    return { complaint: securityView(row) };
  });

  // ---------- built frontend (same origin) ----------
  if (cfg.webDist) {
    await app.register(fastifyStatic, { root: cfg.webDist });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/')) return reply.type('text/html').send(fs.readFileSync(path.join(cfg.webDist!, 'index.html')));
      return reply.code(404).send({ error: 'not_found' });
    });
  }
  return app;
}
