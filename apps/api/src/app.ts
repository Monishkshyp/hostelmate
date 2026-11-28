import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import path from 'node:path';
import type { Config } from './config.ts';
import type { Db, Q } from './db.ts';
import { devOutbox, type EmailProvider } from './email.ts';
import { bus, publish, type LiveEvent } from './bus.ts';
import { clock, dayAt, at, validDay, dailyRoster, processDaily, createNotice } from './daily.ts';
import { OutpassError, validId, listOutpasses, openOutpass, outpassDto, createOutpass, cancelOutpass, transitionOutpass } from './outpasses.ts';
import { Limiter, enrolmentCode, gatePin, hashPassword, hmac, normaliseCode, numericCode, randomToken, verifyPassword } from './crypto.ts';

type Role = 'student' | 'security' | 'mess' | 'admin';
interface Auth {
  sessionId: string; accountId: string; email: string; role: Role;
  studentId: string | null; hostelId: string | null; hasPassword: boolean; resetOk: boolean;
}
declare module 'fastify' { interface FastifyRequest { auth?: Auth } }

const IST = 'Asia/Kolkata';
const err = (reply: FastifyReply, status: number, code: string, message: string) => reply.code(status).send({ error: code, message });
const normEmail = (s: unknown) => String(s ?? '').trim().toLowerCase();

export async function buildApp(cfg: Config, db: Db, email: EmailProvider = devOutbox): Promise<FastifyInstance> {
  const app = Fastify({ forceCloseConnections: 'idle', logger: cfg.env === 'test' ? false : { level: 'info', redact: ['req.headers.cookie', 'req.headers["x-kiosk-key"]'] } });
  await app.register(cookie);
  // Tolerate empty bodies on JSON POSTs (treated as {}); malformed JSON still returns 400.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    try { done(null, body ? JSON.parse(body as string) : {}); } catch { const e: any = new Error('Invalid JSON'); e.statusCode = 400; done(e, undefined); }
  });

  const H = (purpose: string, v: string) => hmac(cfg.secret, purpose, v);
  // Per-account limits are strict; per-IP limits are loose because a whole hostel/college shares one public IP.
  const otpReqLimit = new Limiter(5, 10 * 60_000), otpReqIp = new Limiter(60, 10 * 60_000);
  const loginLimit = new Limiter(8, 10 * 60_000), loginIp = new Limiter(100, 10 * 60_000);
  const redeemLimit = new Limiter(6, 5 * 60_000);
  const pinLimit = new Limiter(6, 60_000);

  app.addHook('onRequest', async (req, reply) => {
    reply.header('X-Content-Type-Options','nosniff').header('X-Frame-Options','DENY').header('Referrer-Policy','same-origin');
    if (req.url.startsWith('/api/')) reply.header('Cache-Control','no-store');
    if (req.method !== 'GET' && req.headers.origin) {
      try { if (new URL(req.headers.origin).host !== req.headers.host) return err(reply,403,'bad_origin','Use the application on its own origin.'); }
      catch { return err(reply,403,'bad_origin','Invalid origin.'); }
    }
  });
  const appNow = () => clock(db, cfg.env === 'production');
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
  async function loadAuth(req: FastifyRequest): Promise<Auth | null> {
    const tok = req.cookies.sid; if (!tok) return null;
    const r = (await db.query(
      `SELECT s.id sid, s.password_reset_ok_until ok, a.id aid, a.email, a.role, a.student_id, a.hostel_id, a.password_hash
         FROM sessions s JOIN accounts a ON a.id = s.account_id
        WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at > now() AND a.status='active'`, [H('session', tok)])).rows[0];
    if (!r) return null;
    return { sessionId: r.sid, accountId: r.aid, email: r.email, role: r.role, studentId: r.student_id, hostelId: r.hostel_id,
             hasPassword: !!r.password_hash, resetOk: !!r.ok && new Date(r.ok) > new Date() };
  }
  const need = (...roles: Role[]) => async (req: FastifyRequest, reply: FastifyReply) => {
    const a = await loadAuth(req);
    if (!a) return err(reply, 401, 'unauthenticated', 'Please sign in.');
    if (roles.length && !roles.includes(a.role)) return err(reply, 403, 'forbidden', 'This account cannot use that area.');
    if (roles.length && !a.hasPassword) return err(reply, 403, 'password_needed', 'Finish creating your app password first.');
    req.auth = a;
  };
  async function startSession(reply: FastifyReply, accountId: string, ua: string | undefined, resetOk: boolean) {
    const token = randomToken();
    await db.query(
      `INSERT INTO sessions(token_hash, account_id, expires_at, user_agent, password_reset_ok_until)
       VALUES ($1,$2, now() + ($3 || ' milliseconds')::interval, $4, CASE WHEN $5 THEN now() + interval '15 minutes' END)`,
      [H('session', token), accountId, String(cfg.sessionTtlMs), ua?.slice(0, 200) ?? null, resetOk]);
    reply.setCookie('sid', token, { httpOnly: true, sameSite: 'lax', secure: cfg.env === 'production', path: '/', maxAge: cfg.sessionTtlMs / 1000 });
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
  app.get('/api/health', async () => ({ ok: true, db: db.kind, env: cfg.env, tz: IST }));
  if (cfg.env !== 'production') {
    // DEVELOPMENT ONLY: stands in for the student's inbox until a real email provider is configured.
    app.get('/api/dev/mailbox', async (req) => {
      const e = normEmail((req.query as any).email);
      return (await db.query('SELECT to_email, subject, body, created_at FROM dev_outbox WHERE to_email=$1 ORDER BY id DESC LIMIT 10', [e])).rows;
    });
  }

  // ---------- registration / sign-in ----------
  app.post('/api/auth/otp/request', async (req, reply) => {
    const e = normEmail((req.body as any)?.email);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return err(reply, 400, 'bad_email', 'Enter a valid email address.');
    if (otpReqLimit.blocked(e) || otpReqIp.blocked(req.ip)) return err(reply, 429, 'rate_limited', 'Too many requests. Try again later.');
    otpReqLimit.fail(e); otpReqIp.fail(req.ip);
    const ok = (await db.query('SELECT 1 FROM approved_accounts WHERE email=$1', [e])).rows.length > 0;
    if (ok) {
      const code = numericCode(6);
      await db.tx(async (q) => {
        await q.query('UPDATE email_otps SET consumed_at=now() WHERE email=$1 AND consumed_at IS NULL', [e]);
        await q.query(`INSERT INTO email_otps(email, code_hash, expires_at) VALUES ($1,$2, now() + ($3 || ' milliseconds')::interval)`, [e, H('otp:' + e, code), String(cfg.otpTtlMs)]);
        await email.send(q, e, 'Your verification code', `Your hostel app verification code is ${code}. It expires in ${cfg.otpTtlMs / 60000} minutes.`);
      });
    }
    // Identical response whether or not the address is approved (no enumeration).
    return { ok: true, message: 'If this address is approved, a verification code has been sent.' };
  });

  app.post('/api/auth/otp/verify', async (req, reply) => {
    const e = normEmail((req.body as any)?.email); const code = String((req.body as any)?.code ?? '').trim();
    const bad = () => err(reply, 400, 'invalid_code', 'That code is not valid or has expired. Request a new one.');
    const row = (await db.query(`SELECT id, code_hash, attempts FROM email_otps WHERE email=$1 AND consumed_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1`, [e])).rows[0];
    if (!row || row.attempts >= 5) return bad();
    if (row.code_hash !== H('otp:' + e, code)) {
      await db.query('UPDATE email_otps SET attempts = attempts + 1 WHERE id=$1', [row.id]);
      return bad();
    }
    const accountId = await db.tx(async (q) => {
      const used = await q.query('UPDATE email_otps SET consumed_at=now() WHERE id=$1 AND consumed_at IS NULL RETURNING id', [row.id]);
      if (!used.rows.length) return null;
      // Idempotent account creation from the server-side allow-list (retry-safe; never duplicates).
      await q.query(`INSERT INTO accounts(email, role, student_id, hostel_id, email_verified_at)
                     SELECT email, role, student_id, hostel_id, now() FROM approved_accounts WHERE email=$1 ON CONFLICT (email) DO NOTHING`, [e]);
      const a = (await q.query('SELECT id, status FROM accounts WHERE email=$1', [e])).rows[0];
      if (!a || a.status !== 'active') return null;
      await audit(q, { accountId: a.id }, 'auth.email_verified');
      return a.id as string;
    });
    if (!accountId) return bad();
    await startSession(reply, accountId, req.headers['user-agent'], true);
    return { ok: true };
  });

  app.post('/api/auth/password', { preHandler: need() }, async (req, reply) => {
    const a = req.auth!; const pw = String((req.body as any)?.password ?? '');
    if (pw.length < 10) return err(reply, 400, 'weak_password', 'Use at least 10 characters.');
    if (pw.length > 200) return err(reply, 400, 'bad_password', 'Password too long.');
    if (a.hasPassword && !a.resetOk) return err(reply, 403, 'reverify_required', 'Verify your email again to change the password.');
    await db.tx(async (q) => {
      await q.query('UPDATE accounts SET password_hash=$1 WHERE id=$2', [await hashPassword(pw), a.accountId]);
      await q.query('UPDATE sessions SET password_reset_ok_until=NULL WHERE id=$1', [a.sessionId]);
      await q.query('UPDATE sessions SET revoked_at=now() WHERE account_id=$1 AND id<>$2 AND revoked_at IS NULL', [a.accountId, a.sessionId]);
      await audit(q, { accountId: a.accountId, sessionId: a.sessionId, hostelId: a.hostelId }, 'auth.password_set');
    });
    return { ok: true };
  });

  app.post('/api/auth/login', async (req, reply) => {
    const e = normEmail((req.body as any)?.email); const pw = String((req.body as any)?.password ?? '');
    const generic = () => err(reply, 401, 'invalid_credentials', 'Email or password is incorrect.');
    if (loginLimit.blocked(e) || loginIp.blocked(req.ip)) return err(reply, 429, 'rate_limited', 'Too many attempts. Try again later.');
    const acc = (await db.query(`SELECT id, password_hash, status FROM accounts WHERE email=$1`, [e])).rows[0];
    const ok = await verifyPassword(pw, acc?.password_hash ?? null);
    if (!ok || acc.status !== 'active') { loginLimit.fail(e); loginIp.fail(req.ip); return generic(); }
    loginLimit.reset(e);
    await startSession(reply, acc.id, req.headers['user-agent'], false);
    return { ok: true };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const tok = req.cookies.sid;
    if (tok) await db.query('UPDATE sessions SET revoked_at=now() WHERE token_hash=$1', [H('session', tok)]);
    reply.clearCookie('sid', { path: '/' }); return { ok: true };
  });

  app.get('/api/me', { preHandler: need() }, async (req) => {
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
      const d = (await db.query('SELECT session_id, started_at FROM duty_assignments WHERE hostel_id=$1', [a.hostelId])).rows[0];
      duty = { onDutyHere: d?.session_id === a.sessionId, someoneOnDuty: !!d, since: d ? new Date(d.started_at).toISOString() : null };
    }
    return { email: a.email, role: a.role, hostelId: a.hostelId, registrationStage: stage, student, duty };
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

  // Outpasses are distinct from the college-day verification and paper-leave workflows.
  app.get('/api/student/outpasses', {preHandler:need('student')}, async req=>{
    const now=await appNow();
    return {now:now.toISOString(),items:await listOutpasses(db,now,{studentId:req.auth!.studentId!})};
  });
  app.post('/api/student/outpasses', {preHandler:need('student')}, async(req,reply)=>{
    try{
      const result=await createOutpass(db,req.auth!.studentId!,req.auth!.accountId,req.body,await appNow(),q=>clock(q,cfg.env==='production'));
      publish({type:'outpass',studentId:req.auth!.studentId,hostelId:result.outpass.hostelId});
      return result;
    }catch(e){if(e instanceof OutpassError)return err(reply,e.status,e.code,e.message);throw e;}
  });
  app.post('/api/student/outpasses/:id/cancel', {preHandler:need('student')}, async(req,reply)=>{
    try{
      const result=await cancelOutpass(db,req.auth!.studentId!,req.auth!.accountId,(req.params as any).id,await appNow());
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
    await db.tx(async (q) => {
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
  async function requireDuty(req: FastifyRequest, reply: FastifyReply) {
    const d = (await db.query('SELECT session_id FROM duty_assignments WHERE hostel_id=$1', [req.auth!.hostelId])).rows[0];
    if (!d || d.session_id !== req.auth!.sessionId)
      return err(reply, 403, 'not_on_duty', 'This phone is not the active duty phone. Tap Start duty first.');
  }

  app.post('/api/security/start-duty', { preHandler: security }, async (req) => {
    const a = req.auth!;
    await db.tx(async (q) => {
      await q.query(`INSERT INTO duty_assignments(hostel_id, session_id, account_id) VALUES ($1,$2,$3)
        ON CONFLICT (hostel_id) DO UPDATE SET session_id=EXCLUDED.session_id, account_id=EXCLUDED.account_id, started_at=now()`, [a.hostelId, a.sessionId, a.accountId]);
      await audit(q, { accountId: a.accountId, sessionId: a.sessionId, hostelId: a.hostelId }, 'duty.started');
    });
    publish({ type: 'duty', hostelId: a.hostelId });
    return { ok: true };
  });

  app.get('/api/security/dashboard', { preHandler: security }, async (req) => {
    const a = req.auth!; await expireStale(db);
    const d = (await db.query('SELECT session_id, started_at FROM duty_assignments WHERE hostel_id=$1', [a.hostelId])).rows[0];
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
    const key = 'redeem:' + a.sessionId;
    if (redeemLimit.blocked(key)) return err(reply, 429, 'rate_limited', 'Too many wrong codes. Wait a few minutes.');
    await expireStale(db);
    const result = await db.tx(async (q) => {
      const c = (await q.query(`SELECT ec.id, ec.student_id FROM enrolment_codes ec
        JOIN student_assignments sa ON sa.student_id=ec.student_id AND sa.effective_to IS NULL
        JOIN students st ON st.id=ec.student_id
        WHERE ec.code_hash=$1 AND ec.redeemed_at IS NULL AND ec.expires_at > now() AND sa.hostel_id=$2 AND st.status='active'`, [H('enrol', code), a.hostelId])).rows[0];
      if (!c) return null;
      const used = await q.query('UPDATE enrolment_codes SET redeemed_at=now() WHERE id=$1 AND redeemed_at IS NULL RETURNING id', [c.id]); // single use
      if (!used.rows.length) return null;
      await q.query(`UPDATE enrolment_sessions SET status='cancelled' WHERE student_id=$1 AND status IN ('redeemed','authorised')`, [c.student_id]);
      const s = (await q.query(`INSERT INTO enrolment_sessions(student_id, hostel_id, status, redeemed_by_session, expires_at)
        VALUES ($1,$2,'redeemed',$3, now() + ($4 || ' milliseconds')::interval) RETURNING id`, [c.student_id, a.hostelId, a.sessionId, String(cfg.enrolmentSessionTtlMs)])).rows[0];
      await audit(q, { accountId: a.accountId, sessionId: a.sessionId, hostelId: a.hostelId, studentId: c.student_id }, 'enrolment.code_redeemed');
      const st = (await q.query(`SELECT st.name, st.roll_no, sa.room FROM students st JOIN student_assignments sa ON sa.student_id=st.id AND sa.effective_to IS NULL WHERE st.id=$1`, [c.student_id])).rows[0];
      return { sessionId: s.id as string, studentId: c.student_id as string, student: { name: st.name, roll: st.roll_no, room: st.room } };
    });
    if (!result) { redeemLimit.fail(key); return err(reply, 400, 'invalid_code', 'Code not valid, expired, or already used.'); }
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
    const issued = await db.tx(async (q) => {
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
      await email.send(q, es.email, 'Your hostel gate PIN',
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
    const es = (await db.query(`UPDATE enrolment_sessions SET status='cancelled' WHERE id=$1 AND hostel_id=$2 AND status IN ('redeemed','authorised') RETURNING student_id`, [id, a.hostelId])).rows[0];
    if (!es) return err(reply, 404, 'not_found', 'No open enrolment to cancel.');
    await db.query(`UPDATE gate_pins SET status='revoked', revoked_at=now() WHERE enrolment_session_id=$1 AND status='pending'`, [id]);
    await audit(db, { accountId: a.accountId, sessionId: a.sessionId, hostelId: a.hostelId, studentId: es.student_id }, 'enrolment.cancelled');
    publish({ type: 'enrolment', studentId: es.student_id, hostelId: a.hostelId });
    return { ok: true };
  });

  // ---------- gate (public gate actions only; kiosk-key protected) ----------
  async function kioskFrom(req: FastifyRequest) {
    const key = String(req.headers['x-kiosk-key'] ?? ''); if (!key) return null;
    const k = (await db.query('SELECT k.id, k.name, k.hostel_id, h.name hostel_name FROM kiosks k JOIN hostels h ON h.id=k.hostel_id WHERE k.key_hash=$1', [H('kiosk', key)])).rows[0];
    if (k) await db.query('UPDATE kiosks SET last_seen_at=now() WHERE id=$1', [k.id]);
    return k as { id: string; name: string; hostel_id: string; hostel_name: string } | null;
  }
  const signTicket = (p: object) => { const b = Buffer.from(JSON.stringify(p)).toString('base64url'); return `${b}.${H('ticket', b)}`; };
  function readTicket(t: unknown, allowExpired=false): any | null {
    try {
      const parts=String(t??'').split('.'); const [b,sig]=parts;
      if(parts.length!==2 || !b || sig!==H('ticket',b)) return null;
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
    if (pinLimit.blocked(k.id)) return err(reply, 429, 'locked', 'Too many wrong PINs. Wait a minute.');
    const pin = String((req.body as any)?.pin ?? '');
    if (!/^\d{6}$/.test(pin)) return err(reply, 400, 'bad_pin', 'Enter the 6-digit PIN.');
    await expireStale(db);
    const p = (await db.query(`SELECT gp.id, gp.status, gp.student_id, gp.enrolment_session_id, st.name, st.status sstatus, sa.hostel_id, sa.room
      FROM gate_pins gp JOIN students st ON st.id=gp.student_id JOIN student_assignments sa ON sa.student_id=st.id AND sa.effective_to IS NULL
      WHERE gp.pin_hmac=$1 AND gp.status IN ('pending','active')`, [H('pin', pin)])).rows[0];
    // Same response for unknown, wrong-gate, departed and not-yet-authorised PINs.
    if (!p || p.sstatus !== 'active' || p.hostel_id !== k.hostel_id) { pinLimit.fail(k.id); return notRecognised(reply); }
    const exp = Date.now() + 60_000;
    if (p.status === 'pending') {
      const es = (await db.query(`SELECT id FROM enrolment_sessions WHERE id=$1 AND status='authorised' AND kiosk_id=$2 AND expires_at > now()`, [p.enrolment_session_id, k.id])).rows[0];
      if (!es) { pinLimit.fail(k.id); return notRecognised(reply); }
      pinLimit.reset(k.id);
      return { mode: 'setup', student: { name: p.name, room: p.room }, ticket: signTicket({ m: 'setup', s: p.student_id, k: k.id, pin: p.id, jti:randomToken(), iat:Date.now(), exp }) };
    }
    pinLimit.reset(k.id);
    const pr = (await presenceFor(db, [p.student_id])).get(p.student_id)!;
    const businessNow=await appNow(), outpass=await openOutpass(db,p.student_id,k.hostel_id,businessNow), iat=Date.now();
    return { mode: 'action', student: { name: p.name, room: p.room, hostel: k.hostel_name }, presence: pr.presence,
             outpass:outpass ? outpassDto(outpass,businessNow):null,
             ticket: signTicket({ m: 'action', s: p.student_id, k: k.id, pin: p.id, jti:randomToken(), iat, exp,
               businessAt:+businessNow, businessFrozen:cfg.env!=='production' && !!(await db.query('SELECT 1 FROM demo_clock WHERE singleton=true')).rows.length, outpassId:outpass?.id ?? null }) };
  });

  app.post('/api/gate/setup/complete', async (req, reply) => {
    const k = await kioskFrom(req); if (!k) return err(reply, 401, 'kiosk_unpaired', 'This browser is not paired as a gate.');
    const t = readTicket((req.body as any)?.ticket); if (!t || t.m !== 'setup' || t.k !== k.id) return err(reply, 401, 'ticket_invalid', 'Enter the PIN again.');
    const done = await db.tx(async (q) => {
      const pin = (await q.query('SELECT id, status, enrolment_session_id FROM gate_pins WHERE id=$1', [t.pin])).rows[0];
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
    const t = readTicket(b.ticket, true); if (!t || t.m !== 'action' || t.k !== k.id) return err(reply, 401, 'ticket_invalid', 'Enter the PIN again.');
    const isOutpass=['OUTPASS_DEPARTURE','OUTPASS_RETURN'].includes(b.action);
    if (!['OUT_COLLEGE','IN_HOSTEL','OUTPASS_DEPARTURE','OUTPASS_RETURN'].includes(b.action)) return err(reply,400,'bad_action','Unsupported action.');
    if(isOutpass && (!validId(b.outpassId) || b.outpassId!==t.outpassId)) return err(reply,409,'outpass_changed','Re-enter your PIN to identify the current outpass.');
    const cid=String(b.clientEventId??'');
    if(!/^[A-Za-z0-9_-]{8,64}$/.test(cid))return err(reply,400,'bad_event_id','Missing event id.');
    const existing=async(q:Q)=>(await q.query(`SELECT e.*,st.name student_name,ki.name kiosk_name FROM gate_events e JOIN students st ON st.id=e.student_id
      JOIN kiosks ki ON ki.id=e.kiosk_id WHERE e.kiosk_id=$1 AND e.client_event_id=$2`,[k.id,cid])).rows[0];
    const matches=(e:any)=>e.student_id===t.s && e.action===b.action && (e.outpass_id??null)===(isOutpass?b.outpassId:null);
    const live=async(q:Q)=>(await q.query(`SELECT gp.id,sa.hostel_id FROM gate_pins gp JOIN students st ON st.id=gp.student_id AND st.status='active'
      JOIN student_assignments sa ON sa.student_id=st.id AND sa.effective_to IS NULL
      WHERE gp.id=$1 AND gp.status='active' AND gp.student_id=$2`,[t.pin,t.s])).rows[0];
    const assigned=await live(db);
    if(!assigned || assigned.hostel_id!==k.hostel_id)return err(reply,401,'ticket_invalid','Enter the PIN again.');
    const dup=await existing(db);
    if(dup){if(!matches(dup))return err(reply,409,'event_conflict','This event ID belongs to a different action.');return {duplicate:true,event:eventDto(dup)};}
    // Real capture bounds remain independent of the development business clock.
    const capture=b.occurredAt ? Date.parse(b.occurredAt):Date.now();
    if(!Number.isFinite(capture) || capture<(t.iat??t.exp-60_000)-5000 || capture>t.exp || capture>Date.now()+5000 || Date.now()>t.exp+72*3600_000)
      return err(reply,401,'ticket_invalid','Identification expired. Re-enter the PIN; the queued record needs staff review.');
    const occurred=new Date(isOutpass ? (t.businessAt??t.iat)+(t.businessFrozen?0:Math.max(0,capture-t.iat)):capture);
    if(!Number.isFinite(+occurred))return err(reply,401,'ticket_invalid','Re-enter the PIN.');
    const skew=Math.round((capture-Date.now())/1000), flags:Record<string,unknown>={};
    if(Math.abs(skew)>300 && !b.queued)flags.clockSkewSeconds=skew;
    if(b.queued){flags.offlineQueued=true;flags.uploadDelaySeconds=Math.max(0,-skew);}
    try{
      const result=await db.tx(async q=>{
        // Serialize movements, cancellation and creation for this student on PostgreSQL too.
        await q.query('SELECT id FROM students WHERE id=$1 FOR UPDATE',[t.s]);
        const current=await live(q);
        if(!current || current.hostel_id!==k.hostel_id)throw new OutpassError(401,'ticket_invalid','Enter the PIN again.');
        const previous=await existing(q);
        if(previous){if(!matches(previous))throw new OutpassError(409,'event_conflict','This event ID belongs to a different action.');return {duplicate:true,event:previous};}
        const grant=H('grant',String(b.ticket));
        if((await q.query('SELECT id FROM gate_events WHERE kiosk_id=$1 AND identification_id=$2',[k.id,grant])).rows.length)
          throw new OutpassError(409,'identification_used','This identification already recorded an action. Enter your PIN again.');
        let destination=b.action==='OUT_COLLEGE' ? String(b.destination||'College').slice(0,80):null;
        if(isOutpass){
          const changed=await transitionOutpass(q,{id:b.outpassId,studentId:t.s,hostelId:k.hostel_id,action:b.action,occurred});
          destination=changed.destination;
          if(changed.late)flags.lateReturn=true;
          if(changed.pastExpected)flags.pastExpectedReturn=true;
        }else{
          if((await q.query(`SELECT id FROM outpasses WHERE student_id=$1 AND status='departed'`,[t.s])).rows.length)
            throw new OutpassError(409,'outpass_active','Record the outpass return before another college movement.');
          const cur=(await presenceFor(q,[t.s])).get(t.s)!;
          const repeat=(b.action==='OUT_COLLEGE' && cur.presence==='outside') || (b.action==='IN_HOSTEL' && cur.presence==='inside');
          if(repeat && !b.confirmRepeat && !b.queued)throw new OutpassError(409,'repeat_needs_confirmation',`Already recorded as ${cur.presence}. Confirm to record again.`);
          if(repeat)flags.repeatConfirmed=true;
        }
        await q.query(`INSERT INTO gate_events(client_event_id,kiosk_id,hostel_id,student_id,assigned_hostel_id,action,destination,occurred_at,flags,identification_id,outpass_id)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING`,
          [cid,k.id,k.hostel_id,t.s,current.hostel_id,b.action,destination,occurred.toISOString(),JSON.stringify(flags),grant,isOutpass?b.outpassId:null]);
        const ev=await existing(q);
        if(!ev || !matches(ev))throw new OutpassError(409,'event_conflict','This event ID belongs to a different action.');
        if(b.action==='OUTPASS_RETURN'){
          await q.query(`UPDATE notifications SET resolved_at=$2 WHERE dedupe_key IN ($1,$3) AND resolved_at IS NULL`,[`outpass:${b.outpassId}:overdue:student`,occurred.toISOString(),`outpass:${b.outpassId}:overdue:security`]);
          if(flags.lateReturn)await createNotice(q,{audience:'security',hostelId:k.hostel_id,key:`outpass:${b.outpassId}:late`,kind:'outpass_late',title:'Late outpass return recorded',body:'An outpass return after 9 PM needs follow-up. Open Outpasses for the student and recorded time.',now:occurred});
        }
        return {duplicate:false,event:ev};
      });
      publish({type:'gate_event',studentId:t.s,hostelId:k.hostel_id});
      return {duplicate:result.duplicate,event:eventDto(result.event)};
    }catch(e){if(e instanceof OutpassError)return err(reply,e.status,e.code,e.message);throw e;}
  });

  // ---------- admin (minimal in this slice) ----------
  app.get('/api/admin/overview', { preHandler: need('admin') }, async () => {
    await expireStale(db);
    const accounts = (await db.query(`SELECT aa.email, aa.role, aa.hostel_id, (a.id IS NOT NULL) registered, (a.password_hash IS NOT NULL) has_password FROM approved_accounts aa LEFT JOIN accounts a ON a.email=aa.email ORDER BY aa.role, aa.email`)).rows;
    const studs = (await db.query(`SELECT st.id, st.name, st.roll_no, sa.hostel_id, sa.room FROM students st JOIN student_assignments sa ON sa.student_id=st.id AND sa.effective_to IS NULL ORDER BY sa.hostel_id, sa.room`)).rows;
    const ids = studs.map(s => s.id); const pres = await presenceFor(db, ids); const gs = await gateSetupFor(db, ids);
    const kiosks = (await db.query('SELECT id, name, hostel_id, last_seen_at FROM kiosks ORDER BY id')).rows;
    const duty = (await db.query('SELECT hostel_id, started_at FROM duty_assignments')).rows;
    const n = (await db.query('SELECT count(*)::int c FROM gate_events')).rows[0].c;
    const audits = (await db.query('SELECT at, action, hostel_id, details FROM audit_log ORDER BY id DESC LIMIT 15')).rows;
    return { daily:await dailyRoster(db,await appNow()), demo:cfg.env!=='production', accounts, students: studs.map(s => ({ ...s, presence: pres.get(s.id)!.presence, gateSetup: gs.get(s.id) })),
             kiosks: kiosks.map(k => ({ ...k, last_seen_at: k.last_seen_at && new Date(k.last_seen_at).toISOString() })),
             duty, gateEventCount: n, audit: audits };
  });

  app.post('/api/admin/students/:id/revoke-pin', { preHandler: need('admin') }, async (req) => {
    const a = req.auth!; const id = (req.params as any).id;
    const r = await db.query(`UPDATE gate_pins SET status='revoked', revoked_at=now() WHERE student_id=$1 AND status IN ('pending','active') RETURNING id`, [id]);
    await audit(db, { accountId: a.accountId, sessionId: a.sessionId, studentId: id }, 'pin.revoked_by_admin', { count: r.rows.length, reason:String((req.body as any)?.reason??'Legacy demo request').slice(0,200) });
    const h = (await db.query('SELECT hostel_id FROM student_assignments WHERE student_id=$1 AND effective_to IS NULL', [id])).rows[0];
    publish({ type: 'enrolment', studentId: id, hostelId: h?.hostel_id });
    return { revoked: r.rows.length };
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
    await db.tx(async q=>{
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
    if(redeemLimit.blocked('gate:'+k.id))return err(reply,429,'rate_limited','Too many attempts. Wait five minutes.');
    const code=normaliseCode(String((req.body as any)?.code??''));
    const row=(await db.query(`SELECT ec.id,ec.student_id,st.email,st.name,sa.room FROM enrolment_codes ec JOIN students st ON st.id=ec.student_id AND st.status='active'
      JOIN student_assignments sa ON sa.student_id=st.id AND sa.effective_to IS NULL
      WHERE ec.code_hash=$1 AND ec.redeemed_at IS NULL AND ec.expires_at>now() AND sa.hostel_id=$2 AND ec.kiosk_id=$3`,[H('gate-setup',code),k.hostel_id,k.id])).rows[0];
    if(!row){redeemLimit.fail('gate:'+k.id);return err(reply,400,'invalid_code','Setup code is invalid, expired or already used.');}
    let issuedPin='';
    const setup=await db.tx(async q=>{
      const consumed=await q.query('UPDATE enrolment_codes SET redeemed_at=now() WHERE id=$1 AND redeemed_at IS NULL RETURNING id',[row.id]);
      if(!consumed.rows.length)return null;
      await q.query(`UPDATE gate_pins SET status='revoked',revoked_at=now() WHERE student_id=$1 AND status='pending'`,[row.student_id]);
      await q.query(`UPDATE enrolment_sessions SET status='cancelled' WHERE student_id=$1 AND status IN ('redeemed','authorised')`,[row.student_id]);
      const es=(await q.query(`INSERT INTO enrolment_sessions(student_id,hostel_id,kiosk_id,status,authorised_at,expires_at) VALUES($1,$2,$3,'authorised',now(),now()+interval '30 minutes') RETURNING id`,[row.student_id,k.hostel_id,k.id])).rows[0];
      for(let n=0;n<30;n++){issuedPin=gatePin();if(!(await q.query(`SELECT 1 FROM gate_pins WHERE pin_hmac=$1 AND status<>'revoked'`,[H('pin',issuedPin)])).rows.length)break;}
      const pin=(await q.query(`INSERT INTO gate_pins(student_id,pin_hmac,status,enrolment_session_id) VALUES($1,$2,'pending',$3) RETURNING id`,[row.student_id,H('pin',issuedPin),es.id])).rows[0];
      await email.send(q,row.email,'Your hostel gate PIN',`Hi ${row.name}, your gate PIN is ${issuedPin}. Activate it now at the gate. Do not share it.`);
      await audit(q,{studentId:row.student_id,hostelId:k.hostel_id},'enrolment.code_entered_at_gate',{kioskId:k.id});
      return pin.id;
    });
    if(!setup)return err(reply,409,'code_used','Code already used. Ask the guard for a new one.');
    publish({type:'enrolment',studentId:row.student_id,hostelId:k.hostel_id});
    return {mode:'setup',student:{name:row.name,room:row.room},ticket:signTicket({m:'setup',s:row.student_id,k:k.id,pin:setup,exp:Date.now()+60_000})};
  });

  // ---------- daily obligations, inbox and follow-up ----------
  app.get('/api/notifications',{preHandler:need()},async req=>{
    await tick();const a=req.auth!, now=await appNow();
    const rows=(await db.query(`SELECT n.*,r.read_at,r.snoozed_until FROM notifications n LEFT JOIN notification_receipts r ON r.notification_id=n.id AND r.account_id=$1
      WHERE n.audience=$2 AND n.resolved_at IS NULL AND n.created_at<=$5 AND
      (($2='student' AND n.student_id=$3) OR ($2<>'student' AND (n.hostel_id=$4 OR ($2='admin' AND n.hostel_id IS NULL))))
      ORDER BY n.created_at DESC,n.id LIMIT 100`,[a.accountId,a.role,a.studentId,a.hostelId,now.toISOString()])).rows;
    return {now:now.toISOString(),items:rows.map(n=>({id:n.id,title:n.title,body:n.body,kind:n.kind,createdAt:new Date(n.created_at).toISOString(),dueAt:n.due_at?new Date(n.due_at).toISOString():null,read:!!n.read_at,snoozedUntil:n.snoozed_until?new Date(n.snoozed_until).toISOString():null,visible:!n.snoozed_until||+new Date(n.snoozed_until)<=+now}))};
  });
  async function noticeFor(req:FastifyRequest) {
    const a=req.auth!;return (await db.query(`SELECT * FROM notifications WHERE id=$1 AND audience=$2 AND
      (($2='student' AND student_id=$3) OR ($2<>'student' AND (hostel_id=$4 OR ($2='admin' AND hostel_id IS NULL))))`,[(req.params as any).id,a.role,a.studentId,a.hostelId])).rows[0];
  }
  app.post('/api/notifications/:id/read',{preHandler:need()},async(req,reply)=>{
    const n=await noticeFor(req);if(!n)return err(reply,404,'not_found','Notification not found.');
    await db.query(`INSERT INTO notification_receipts(notification_id,account_id,read_at) VALUES($1,$2,$3) ON CONFLICT(notification_id,account_id) DO UPDATE SET read_at=EXCLUDED.read_at`,[n.id,req.auth!.accountId,(await appNow()).toISOString()]);return {ok:true};
  });
  app.post('/api/notifications/:id/snooze',{preHandler:need('student')},async(req,reply)=>{
    const n=await noticeFor(req),now=await appNow();
    if(!n || n.resolved_at)return err(reply,404,'not_found','Reminder is no longer active.');
    if(!['morning_reminder','evening_reminder'].includes(n.kind)||!n.due_at || +new Date(n.due_at)<=+now)return err(reply,409,'cannot_snooze','The deadline has passed. Please verify at the gate.');
    const until=new Date(Math.min(+now+600_000,+new Date(n.due_at)));
    await db.query(`INSERT INTO notification_receipts(notification_id,account_id,snoozed_until) VALUES($1,$2,$3) ON CONFLICT(notification_id,account_id) DO UPDATE SET snoozed_until=EXCLUDED.snoozed_until,read_at=NULL`,[n.id,req.auth!.accountId,until.toISOString()]);
    return {snoozedUntil:until.toISOString(),deadline:new Date(n.due_at).toISOString()};
  });
  app.post('/api/student/declaration',{preHandler:need('student')},async(req,reply)=>{
    const a=req.auth!,now=await appNow(),day=dayAt(now),reason=String((req.body as any)?.reason??'').trim();
    if(!reason||reason.length>500)return err(reply,400,'bad_reason','Add a reason up to 500 characters.');
    const daily=await dailyRoster(db,now,undefined,a.studentId!);if(!daily.collegeDay)return err(reply,409,'not_required','No morning declaration is needed on this non-college day.');
    const timely=+now<=+at(day,'08:30');
    await db.tx(async q=>{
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
    await db.query('INSERT INTO followup_notes(student_id,hostel_id,day,note,actor_account_id,created_at) VALUES($1,$2,$3,$4,$5,$6)',[id,a.hostelId,dayAt(now),note,a.accountId,now.toISOString()]);
    await audit(db,{...a,studentId:id},'daily.followup_note',{note});publish({type:'daily',hostelId:a.hostelId});return {ok:true,note:'Note saved. This does not create a gate verification.'};
  });
  app.post('/api/security/students/:id/approved-leave',{preHandler:[security,requireDuty]},async(req,reply)=>{
    const a=req.auth!,id=(req.params as any).id,b=req.body as any,now=await appNow();
    if(!validDay(b.startsOn)||!validDay(b.endsOn)||b.endsOn<b.startsOn||!String(b.reference??'').trim()||String(b.reference).length>200||b.paperChecked!==true)return err(reply,400,'bad_leave','Check the approved paper form, reference and date range.');
    if(!(await dailyRoster(db,now,a.hostelId!,id)).roster.length)return err(reply,404,'not_found','Student not found in this hostel.');
    await db.tx(async q=>{await q.query('INSERT INTO approved_leaves(student_id,starts_on,ends_on,reference,recorded_by) VALUES($1,$2,$3,$4,$5)',[id,b.startsOn,b.endsOn,b.reference,a.accountId]);await audit(q,{...a,studentId:id},'leave.paper_recorded',{startsOn:b.startsOn,endsOn:b.endsOn,reference:b.reference});});
    await tick();publish({type:'daily',studentId:id,hostelId:a.hostelId});return {ok:true};
  });
  app.post('/api/admin/calendar',{preHandler:need('admin')},async(req,reply)=>{
    const a=req.auth!,b=req.body as any;if(!validDay(b.day)||typeof b.collegeDay!=='boolean'||!String(b.reason??'').trim()||String(b.reason).length>200)return err(reply,400,'bad_calendar','Choose a valid day and add a reason.');
    await db.tx(async q=>{await q.query('INSERT INTO calendar_days(day,college_day,reason,updated_by) VALUES($1,$2,$3,$4) ON CONFLICT(day) DO UPDATE SET college_day=EXCLUDED.college_day,reason=EXCLUDED.reason,updated_by=EXCLUDED.updated_by',[b.day,b.collegeDay,b.reason,a.accountId]);await audit(q,a,'calendar.changed',b);});publish({type:'daily'});return {ok:true};
  });
  if(cfg.env!=='production')app.post('/api/admin/demo-clock',{preHandler:need('admin')},async(req,reply)=>{
    const value=(req.body as any)?.instant;
    if(value===null)await db.query('DELETE FROM demo_clock');
    else {const d=new Date(value);if(!Number.isFinite(+d))return err(reply,400,'bad_clock','Choose a valid demo time.');await db.query('INSERT INTO demo_clock(singleton,instant) VALUES(true,$1) ON CONFLICT(singleton) DO UPDATE SET instant=EXCLUDED.instant',[d.toISOString()]);}
    await tick();publish({type:'daily'});return {now:(await appNow()).toISOString()};
  });

  app.get('/api/mess/dashboard',{preHandler:need('mess')},async req=>{
    const a=req.auth!,now=await appNow(),day=dayAt(now),start=new Date(+at(day,'00:00')-86400_000);
    const hostel=(await db.query('SELECT name FROM hostels WHERE id=$1',[a.hostelId])).rows[0];
    const announcements=(await db.query('SELECT id,meal,created_at FROM mess_announcements WHERE hostel_id=$1 AND created_at >=$2 AND created_at<=$3 ORDER BY created_at DESC',[a.hostelId,start.toISOString(),now.toISOString()])).rows;
    return {hostel:hostel.name,now:now.toISOString(),announcements:announcements.map(n=>({id:n.id,meal:n.meal,at:new Date(n.created_at).toISOString()}))};
  });
  app.post('/api/mess/announce',{preHandler:need('mess')},async(req,reply)=>{
    const a=req.auth!,b=req.body as any,now=await appNow();
    if(!['breakfast','lunch','dinner'].includes(b.meal)||!/^[-\w]{8,64}$/.test(b.clientId??''))return err(reply,400,'bad_announcement','Choose a meal and a valid request ID.');
    const result=await db.tx(async q=>{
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
  app.post('/api/security/students/:id/parcel',{preHandler:[security,requireDuty]},async(req,reply)=>{
    const a=req.auth!,id=(req.params as any).id,b=req.body as any,now=await appNow();
    if(!/^[-\w]{8,64}$/.test(b.clientId??''))return err(reply,400,'bad_event_id','Missing request ID.');
    if(!(await dailyRoster(db,now,a.hostelId!,id)).roster.length)return err(reply,404,'not_found','Student not found in this hostel.');
    await createNotice(db,{audience:'student',studentId:id,hostelId:a.hostelId!,key:`parcel:${a.hostelId}:${b.clientId}`,kind:'parcel',title:'Your parcel has arrived',body:'Received by security. Collect it from the guard.',now});
    await audit(db,{...a,studentId:id},'parcel.received');return {ok:true};
  });

  // Close hijacked SSE replies before shutdown so clients reconnect to the restarted server.
  const closeStreams=new Set<()=>void>();
  app.addHook('preClose',async()=>{for(const close of closeStreams)close();});

  // ---------- live updates (Server-Sent Events) ----------
  app.get('/api/stream', { preHandler: need() }, (req, reply) => {
    const a = req.auth!;
    reply.hijack();
    reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    reply.raw.write('retry: 3000\n\n');
    const on = (e: LiveEvent) => {
      const mine = a.role === 'admin' || (a.role === 'mess' && e.hostelId === a.hostelId) || (a.role === 'student' && e.studentId === a.studentId) || (a.role === 'security' && e.hostelId === a.hostelId);
      if (mine) reply.raw.write(`data: ${JSON.stringify({ type: e.type })}\n\n`);   // no payload: clients refetch through authorised endpoints
    };
    bus.on('live', on);
    const ping = setInterval(() => reply.raw.write(': ping\n\n'), 25_000);
    const cleanup=()=>{clearInterval(ping);bus.off('live',on);closeStreams.delete(close);};
    const close=()=>{cleanup();reply.raw.end();};
    closeStreams.add(close);req.raw.on('close',cleanup);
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
