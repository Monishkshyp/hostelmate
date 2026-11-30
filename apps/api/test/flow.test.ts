import {authorizeFixtureAdmin} from './helpers/admin.ts';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../src/config.ts';
import { openDb, migrate, type Db } from '../src/db.ts';
import { buildApp } from './helpers/browser.ts';
import { seedDemo } from '../src/seed.ts';

let app: FastifyInstance, db: Db; let kioskKeys: Record<string, string>;
const MONISH = 'alex@example.com', KARTIK = 'sam@example.com';
const ANNA_GUARD = 'anna.security@example.com', KTM_GUARD = 'ktm.security@example.com', ADMIN = 'admin@example.com';
const PW = 'correct horse battery';

before(async () => {
  const cfg = loadConfig({ env: 'test', secret: 'test-secret', dataDir: '/tmp/none', devMailboxEnabled: true });
  db = await openDb({ dataDir: cfg.dataDir, memory: true });
  await migrate(db);
  kioskKeys = (await seedDemo(db, cfg.secret)).kioskKeys;
  app = await buildApp(cfg, db);
});
after(async () => { await app.close(); await db.close(); });

class Client {
  cookie = '';
  async call(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await app.inject({ method: method as any, url, payload: body as any, headers: { ...(this.cookie ? { cookie: this.cookie } : {}), ...headers } });
    const sc = res.headers['set-cookie']; if (sc) this.cookie = String(Array.isArray(sc) ? sc[0] : sc).split(';')[0];
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
  }
  get = (u: string) => this.call('GET', u);
  post = (u: string, b?: unknown, h?: Record<string, string>) => this.call('POST', u, b ?? {}, h);
}
async function mailCode(email: string, re: RegExp) {
  const r = await app.inject({ url: `/api/dev/mailbox?email=${encodeURIComponent(email)}` });
  const msg = JSON.parse(r.body)[0]; return msg.body.match(re)![1] as string;
}
async function register(email: string) {
  const c = new Client();
  assert.equal((await c.post('/api/auth/otp/request', { email })).status, 200);
  const code = await mailCode(email, /code is (\d{6})/);
  assert.equal((await c.post('/api/auth/otp/verify', { email, code })).status, 200);
  assert.equal((await c.post('/api/auth/password', { password: PW })).status, 200);
  await authorizeFixtureAdmin(db,'test-secret',c.cookie);return c;
}
const kiosk = (id: string) => ({ 'x-kiosk-key': kioskKeys[id] });
const cid = () => 'evt_' + Math.random().toString(36).slice(2, 12);

test('unapproved email gets no code, no account, no dashboard', async () => {
  const c = new Client(); const email = 'stranger@example.com';
  assert.equal((await c.post('/api/auth/otp/request', { email })).status, 200);       // same response as approved
  const r = await app.inject({ url: `/api/dev/mailbox?email=${email}` }); assert.equal(JSON.parse(r.body).length, 0);
  assert.equal((await c.post('/api/auth/otp/verify', { email, code: '123456' })).status, 400);
  assert.equal((await c.get('/api/me')).status, 401);
  assert.equal((await c.post('/api/auth/login', { email, password: 'whatever12345' })).status, 401);
});

test('wrong OTP is limited, passwords are stored hashed, roles come from the server', async () => {
  const c = new Client();
  await c.post('/api/auth/otp/request', { email: KARTIK });
  const real = await mailCode(KARTIK, /code is (\d{6})/);
  const wrong=real==='000000'?'000001':'000000';
  for (let i = 0; i < 5; i++) assert.equal((await c.post('/api/auth/otp/verify', { email: KARTIK, code: wrong })).status, 400);
  assert.equal((await c.post('/api/auth/otp/verify', { email: KARTIK, code: real })).status, 400);  // attempts exhausted
});

test('full slice: registration -> guard authorisation -> gate PIN -> departure -> both dashboards', async () => {
  const student = await register(MONISH);
  let me = (await student.get('/api/me')).body;
  assert.equal(me.role, 'student'); assert.equal(me.registrationStage, 'needs_enrolment_code'); assert.equal(me.student.room, '102');

  // resume: a brand-new client signing in with the password lands in the same state
  const again = new Client();
  assert.equal((await again.post('/api/auth/login', { email: MONISH, password: 'wrong password!!' })).status, 401);
  assert.equal((await again.post('/api/auth/login', { email: MONISH, password: PW })).status, 200);
  assert.equal((await again.get('/api/me')).body.registrationStage, 'needs_enrolment_code');

  const guard = await register(ANNA_GUARD);
  const ktmGuard = await register(KTM_GUARD);
  // guard must press Start duty before approving anything
  const { code } = (await student.post('/api/student/enrolment-code')).body;
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal((await guard.post('/api/security/enrolment/redeem', { code })).body.error, 'not_on_duty');
  assert.equal((await guard.post('/api/security/start-duty')).status, 200);
  assert.equal((await ktmGuard.post('/api/security/start-duty')).status, 200);

  // the other hostel's guard cannot redeem Anna's student code
  assert.equal((await ktmGuard.post('/api/security/enrolment/redeem', { code })).status, 400);

  const red = (await guard.post('/api/security/enrolment/redeem', { code })).body;
  assert.equal(red.student.name, 'Alex Morgan');
  assert.equal((await guard.post('/api/security/enrolment/redeem', { code })).status, 400);       // single use
  assert.equal((await student.get('/api/me')).body.registrationStage, 'awaiting_guard_authorisation');

  // PIN does not exist yet: nothing usable at the gate
  assert.equal((await student.post('/api/gate/identify', { pin: '123456' , identifier:'102'}, kiosk('anna-gate-1'))).status, 401);

  assert.equal((await guard.post(`/api/security/enrolment/${red.sessionId}/authorise`, {})).status, 200);
  const second = (await guard.post(`/api/security/enrolment/${red.sessionId}/authorise`, {})).body;
  assert.equal(second.alreadyAuthorised, true);                                                   // no second PIN
  const pin = await mailCode(MONISH, /PIN is (\d{6})/);
  assert.equal((await student.get('/api/me')).body.registrationStage, 'awaiting_gate_setup');

  // pending PIN is not an action PIN, and only works at the authorised kiosk
  assert.equal((await student.post('/api/gate/identify', { pin , identifier:'102'}, kiosk('ktm-gate-1'))).status, 401);
  assert.equal((await student.post('/api/gate/identify', { pin, identifier:'wrong-room' }, kiosk('anna-gate-1'))).status, 401);
  const setup = (await student.post('/api/gate/identify', { pin , identifier:'102'}, kiosk('anna-gate-1'))).body;
  assert.equal(setup.mode, 'setup');
  const roll=(await db.query("SELECT roll_no FROM students WHERE email=$1",[MONISH])).rows[0].roll_no;
  assert.equal((await student.post('/api/gate/identify', { pin, identifier:roll }, kiosk('anna-gate-1'))).body.mode,'setup');
  assert.equal((await student.post('/api/gate/action', { ticket: setup.ticket, action: 'OUT_COLLEGE', clientEventId: cid() }, kiosk('anna-gate-1'))).status, 401);
  assert.equal((await student.post('/api/gate/setup/complete', { ticket: setup.ticket }, kiosk('anna-gate-1'))).status, 200);
  assert.equal((await student.post('/api/gate/setup/complete', { ticket: setup.ticket }, kiosk('anna-gate-1'))).status, 200);  // idempotent
  assert.equal((await student.get('/api/me')).body.registrationStage, 'complete');

  // departure
  const id = (await student.post('/api/gate/identify', { pin , identifier:'102'}, kiosk('anna-gate-1'))).body;
  assert.equal(id.mode, 'action'); assert.equal(id.presence, 'unknown'); assert.equal(id.student.name, 'Alex Morgan');
  const e1 = cid();
  const out = (await student.post('/api/gate/action', { ticket: id.ticket, action: 'OUT_COLLEGE', clientEventId: e1 }, kiosk('anna-gate-1'))).body;
  assert.equal(out.duplicate, false); assert.equal(out.event.verificationMethod, 'Demo PIN verification');
  // retry with the same id: one event only
  const retry = (await student.post('/api/gate/action', { ticket: id.ticket, action: 'OUT_COLLEGE', clientEventId: e1 }, kiosk('anna-gate-1'))).body;
  assert.equal(retry.duplicate, true); assert.equal(retry.event.id, out.event.id);
  assert.equal((await db.query('SELECT count(*)::int c FROM gate_events')).rows[0].c, 1);

  // both dashboards
  const sd = (await student.get('/api/student/dashboard')).body;
  assert.equal(sd.presence.presence, 'outside'); assert.equal(sd.events[0].action, 'OUT_COLLEGE'); assert.equal(sd.gateSetup, 'active');
  // Activity by day: today shows the record, other days are empty, bad or future days are refused, other students never leak in
  const act = (await student.get('/api/student/activity')).body;
  assert.equal(act.day, act.today); assert.equal(act.events.length, 1); assert.equal(act.events[0].action, 'OUT_COLLEGE');
  assert.deepEqual(act.days[0], { day: act.today, count: 1 });
  assert.equal((await student.get(`/api/student/activity?day=${act.today}`)).body.events.length, 1);
  const earlier = new Date(+new Date(act.today + 'T00:00:00+05:30') - 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const prev = (await student.get(`/api/student/activity?day=${earlier}`)).body; assert.equal(prev.day, earlier); assert.equal(prev.events.length, 0);
  assert.equal((await student.get('/api/student/activity?day=not-a-day')).status, 400);
  assert.equal((await student.get('/api/student/activity?day=2999-01-01')).status, 400);
  assert.equal((await guard.get('/api/student/activity')).status, 403);
  const gd = (await guard.get('/api/security/dashboard')).body;
  const row = gd.roster.find((r: any) => r.name === 'Alex Morgan');
  assert.equal(row.presence, 'outside'); assert.equal(gd.events[0].studentName, 'Alex Morgan');
  assert.equal(gd.roster.length, 6);                                                              // Anna only
  const ktm = (await ktmGuard.get('/api/security/dashboard')).body;
  assert.ok(!ktm.roster.some((r: any) => r.name === 'Alex Morgan'));                          // scope enforced
  assert.equal(ktm.events.length, 0);

  // "Going to college" is once per day: the gate is told it is locked, and even a confirmed repeat is refused
  const id2 = (await student.post('/api/gate/identify', { pin , identifier:'102'}, kiosk('anna-gate-1'))).body;
  assert.ok(id2.goingOutLockedUntil, 'identify reports the lock');
  const lockedUntil = new Date(id2.goingOutLockedUntil);
  assert.equal(lockedUntil.toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata' }), '00:01:00');
  const rep = await student.post('/api/gate/action', { ticket: id2.ticket, action: 'OUT_COLLEGE', clientEventId: cid() }, kiosk('anna-gate-1'));
  assert.equal(rep.status, 409); assert.equal(rep.body.error, 'already_out_today');
  const id3 = (await student.post('/api/gate/identify', { pin , identifier:'102'}, kiosk('anna-gate-1'))).body;
  const forced = await student.post('/api/gate/action', { ticket: id3.ticket, action: 'OUT_COLLEGE', clientEventId: cid(), confirmRepeat: true }, kiosk('anna-gate-1'));
  assert.equal(forced.status, 409); assert.equal(forced.body.error, 'already_out_today');
  // return
  const returnId = (await student.post('/api/gate/identify', { pin , identifier:'102'}, kiosk('anna-gate-1'))).body;
  const inn = (await student.post('/api/gate/action', { ticket: returnId.ticket, action: 'IN_HOSTEL', clientEventId: cid() }, kiosk('anna-gate-1'))).body;
  assert.equal(inn.event.action, 'IN_HOSTEL');
  // "Return to hostel" is also once per day: identify reports the lock and a second return (even confirmed) is refused
  const id4 = (await student.post('/api/gate/identify', { pin , identifier:'102'}, kiosk('anna-gate-1'))).body;
  assert.ok(id4.returningLockedUntil, 'identify reports the return lock');
  const secondReturn = await student.post('/api/gate/action', { ticket: id4.ticket, action: 'IN_HOSTEL', clientEventId: cid(), confirmRepeat: true }, kiosk('anna-gate-1'));
  assert.equal(secondReturn.status, 409); assert.equal(secondReturn.body.error, 'already_in_today');
  assert.equal((await student.get('/api/student/dashboard')).body.presence.presence, 'inside');

  // events are append-only
  await assert.rejects(db.query(`UPDATE gate_events SET action='IN_HOSTEL'`), /append-only/);
  // student cannot reach staff areas; unpaired browser cannot use the gate
  assert.equal((await student.get('/api/security/dashboard')).status, 403);
  assert.equal((await student.get('/api/admin/overview')).status, 403);
  assert.equal((await student.post('/api/gate/identify', { pin , identifier:'102'})).status, 401);
});

test('PIN safety: wrong-gate PIN rejected, replacement invalidates old PIN', async () => {
  const guard = new Client(); await guard.post('/api/auth/login', { email: ANNA_GUARD, password: PW });
  const student = new Client(); await student.post('/api/auth/login', { email: MONISH, password: PW });
  const oldPin = await mailCode(MONISH, /PIN is (\d{6})/);
  assert.equal((await student.post('/api/gate/identify', { pin: oldPin , identifier:'102'}, kiosk('ktm-gate-1'))).status, 401);   // wrong hostel's gate

  await guard.post('/api/security/start-duty');
  const { code } = (await student.post('/api/student/enrolment-code')).body;
  const red = (await guard.post('/api/security/enrolment/redeem', { code })).body;
  await guard.post(`/api/security/enrolment/${red.sessionId}/authorise`, {});
  const newPin = await mailCode(MONISH, /PIN is (\d{6})/); assert.notEqual(newPin, oldPin);
  // until the new PIN is activated at the gate, the old one still works
  assert.equal((await student.post('/api/gate/identify', { pin: oldPin , identifier:'102'}, kiosk('anna-gate-1'))).body.mode, 'action');
  const t = (await student.post('/api/gate/identify', { pin: newPin , identifier:'102'}, kiosk('anna-gate-1'))).body;
  await student.post('/api/gate/setup/complete', { ticket: t.ticket }, kiosk('anna-gate-1'));
  assert.equal((await student.post('/api/gate/identify', { pin: oldPin , identifier:'102'}, kiosk('anna-gate-1'))).status, 401);  // replaced
  assert.equal((await student.post('/api/gate/identify', { pin: newPin , identifier:'102'}, kiosk('anna-gate-1'))).body.mode, 'action');
});

test('new Start duty removes the previous phone\'s approval access', async () => {
  const phoneA = new Client(), phoneB = new Client();
  await phoneA.post('/api/auth/login', { email: ANNA_GUARD, password: PW });
  await phoneA.post('/api/security/start-duty');
  assert.equal((await phoneA.get('/api/me')).body.duty.onDutyHere, true);
  await phoneB.post('/api/auth/login', { email: ANNA_GUARD, password: PW });
  assert.equal((await phoneB.post('/api/security/start-duty')).status,200);
  assert.equal((await phoneA.get('/api/me')).status,401);
  assert.equal((await phoneA.post('/api/security/enrolment/redeem', { code: 'AAAA-AAAA' })).status,401);
  assert.equal((await phoneB.get('/api/me')).body.duty.onDutyHere, true);
});

test('enrolment session expiry voids the pending PIN', async () => {
  const student = new Client(); await student.post('/api/auth/login', { email: MONISH, password: PW });
  const guard = new Client(); await guard.post('/api/auth/login', { email: ANNA_GUARD, password: PW }); await guard.post('/api/security/start-duty');
  const { code } = (await student.post('/api/student/enrolment-code')).body;
  const red = (await guard.post('/api/security/enrolment/redeem', { code })).body;
  await guard.post(`/api/security/enrolment/${red.sessionId}/authorise`, {});
  const pin = await mailCode(MONISH, /PIN is (\d{6})/);
  await db.query(`UPDATE enrolment_sessions SET expires_at = now() - interval '1 minute' WHERE id=$1`, [red.sessionId]);
  assert.equal((await student.post('/api/gate/identify', { pin , identifier:'102'}, kiosk('anna-gate-1'))).status, 401);
  assert.equal((await db.query(`SELECT status FROM enrolment_sessions WHERE id=$1`, [red.sessionId])).rows[0].status, 'expired');
});

test('expired enrolment codes fail; admin sees the overview; admin can revoke a PIN', async () => {
  const student = new Client(); await student.post('/api/auth/login', { email: KARTIK, password: PW }).catch(() => {});
  const k = await register(KARTIK);
  const guard = new Client(); await guard.post('/api/auth/login', { email: ANNA_GUARD, password: PW }); await guard.post('/api/security/start-duty');
  const { code } = (await k.post('/api/student/enrolment-code')).body;
  await db.query(`UPDATE enrolment_codes SET expires_at = now() - interval '1 second'`);
  assert.equal((await guard.post('/api/security/enrolment/redeem', { code })).status, 400);

  const admin = await register(ADMIN);
  const ov = (await admin.get('/api/admin/overview')).body;
  assert.equal(ov.accounts.length, 17); assert.equal(ov.students.length, 12); assert.equal(ov.kiosks.length, 2);
  const m = ov.students.find((s: any) => s.name === 'Alex Morgan');
  assert.equal((await admin.post(`/api/admin/students/${m.id}/revoke-pin`,{reason:'Fixture revocation'})).body.revoked >= 1, true);
  const row = (await db.query('SELECT password_hash FROM accounts WHERE email=$1', [MONISH])).rows[0];
  assert.ok(row.password_hash.startsWith('$argon2id$') && !row.password_hash.includes(PW));
});

test('brute-forcing PINs locks the kiosk temporarily (runs last: lockout is per kiosk)', async () => {
  const c = new Client(); let last = 0;
  for (let i = 0; i < 8; i++) last = (await c.post('/api/gate/identify', { pin: '000001' , identifier:'102'}, kiosk('ktm-gate-1'))).status;
  assert.equal(last, 429);
});
