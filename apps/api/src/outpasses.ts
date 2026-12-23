import type { Db, Q } from './db.ts';
import { at, dayAt, validDay } from './daily.ts';

export class OutpassError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
const fail = (status: number, code: string, message: string): never => { throw new OutpassError(status, code, message); };
export const validId = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
const text = (v: unknown, name: string, max: number) => {
  if (typeof v !== 'string' || !v.trim() || v.trim().length > max) fail(400, 'bad_outpass', `Enter ${name} (up to ${max} characters).`);
  return (v as string).trim();
};
const phone = (v: unknown) => {
  const s = typeof v === 'string' ? v.replace(/[ ()-]/g, '') : '';
  if (!/^\+?\d{10,15}$/.test(s)) fail(400, 'bad_outpass', 'Enter a valid contact number with 10–15 digits.');
  return s;
};
const iso = (v: any) => v ? new Date(v).toISOString() : null;
const departureCutoff = (out:Date) => at(dayAt(out),'19:30');
const cutoffSql = "(((planned_out AT TIME ZONE 'Asia/Kolkata')::date + time '19:30') AT TIME ZONE 'Asia/Kolkata')";
export function outpassDto(r: any, now: Date) {
  const expired = r.status === 'created' && (+new Date(r.planned_in) <= +now || +departureCutoff(new Date(r.planned_out)) < +now);
  return {
    id:r.id, studentId:r.student_id, studentName:r.student_name, roll:r.roll_no,
    hostelId:r.hostel_id, room:r.room, contactPhone:r.contact_phone,
    destination:r.destination, purpose:r.purpose, companionName:r.companion_name,
    companionPhone:r.companion_phone, plannedOut:iso(r.planned_out)!, plannedIn:iso(r.planned_in)!,
    status:expired ? 'expired' : r.status, createdAt:iso(r.created_at)!,
    departedAt:iso(r.departed_at), returnedAt:iso(r.returned_at),
    late:r.status === 'returned' && +new Date(r.returned_at) > +at(dayAt(new Date(r.planned_out)), '21:00'),
    overdue:r.status === 'departed' && +now > +new Date(r.planned_in),
  };
}
export async function listOutpasses(q: Q, now: Date, scope: {studentId?: string; hostelId?: string}) {
  const rows = (await q.query(`SELECT p.*,st.name student_name,st.roll_no FROM outpasses p JOIN students st ON st.id=p.student_id
    WHERE ($1::uuid IS NULL OR p.student_id=$1) AND ($2::text IS NULL OR p.hostel_id=$2)
    ORDER BY CASE WHEN p.status='departed' THEN 0 WHEN p.status='created' AND p.planned_in>$3 AND ${cutoffSql}>=$3 THEN 1 ELSE 2 END,
    p.created_at DESC LIMIT 100`, [scope.studentId??null,scope.hostelId??null,now.toISOString()])).rows;
  return rows.map(r=>outpassDto(r,now));
}
export async function openOutpass(q: Q, studentId: string, hostelId: string, now: Date) {
  return (await q.query(`SELECT * FROM outpasses WHERE student_id=$1 AND hostel_id=$2
    AND (status='departed' OR (status='created' AND planned_in>$3 AND ${cutoffSql}>=$3)) LIMIT 1`, [studentId,hostelId,now.toISOString()])).rows[0];
}
export async function createOutpass(db: Pick<Db,'tx'>, studentId: string, accountId: string, b: any, now: Date, readNow?:(q:Q)=>Promise<Date>) {
  if (!b || typeof b !== 'object') fail(400,'bad_outpass','Enter the outpass details.');
  const clientId = text(b.clientId,'request ID',64);
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(clientId)) fail(400,'bad_outpass','Missing request ID.');
  const destination=text(b.destination,'a destination',120), purpose=text(b.purpose,'a purpose',500), contact=phone(b.contactPhone);
  const companionName=b.companionName ? text(b.companionName,'the accompanying person’s name',100):null;
  const companionPhone=b.companionPhone ? phone(b.companionPhone):null;
  if (!!companionName !== !!companionPhone) fail(400,'bad_outpass','Provide both accompanying-person fields, or leave both empty.');
  if (!validDay(b.day) || typeof b.timeOut!=='string' || typeof b.timeIn!=='string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(b.timeOut??'') || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(b.timeIn??'') || b.timeOut>'19:30' || b.timeIn>'21:00')
    fail(400,'bad_outpass','Choose a valid date and times. Departure ends at 7:30 PM; planned return ends at 9 PM.');
  const out=at(b.day,b.timeOut), back=at(b.day,b.timeIn);
  if (!Number.isFinite(+out) || !Number.isFinite(+back) || +back<=+out)
    fail(400,'bad_outpass','Return must be after departure on the same day.');
  return db.tx(async q=>{
    const st=(await q.query(`SELECT st.id,sa.hostel_id,sa.room FROM students st JOIN student_assignments sa ON sa.student_id=st.id AND sa.effective_to IS NULL
      WHERE st.id=$1 AND st.status='active' FOR UPDATE OF st`,[studentId])).rows[0];
    if(!st)fail(409,'assignment_missing','An active hostel assignment is required.');
    // Recheck the authoritative clock after the lock wait, not just when the request arrived.
    if(readNow)now=await readNow(q);
    const previous=(await q.query('SELECT * FROM outpasses WHERE student_id=$1 AND client_id=$2',[studentId,clientId])).rows[0];
    if(previous){
      if(previous.destination!==destination || previous.purpose!==purpose || previous.contact_phone!==contact || +new Date(previous.planned_out)!==+out || +new Date(previous.planned_in)!==+back || previous.companion_name!==companionName || previous.companion_phone!==companionPhone)
        fail(409,'outpass_conflict','This request ID was already used for different details.');
      return {duplicate:true,outpass:outpassDto(previous,now)};
    }
    if(b.day<dayAt(now))fail(400,'bad_outpass','Choose today or a future date.');
    if(+now>+at(b.day,'19:30'))fail(400,'departure_closed','Departures for this date have closed at 7:30 PM. Choose a future date.');
    if(+out<+now)fail(400,'departure_past','Departure time has already passed. Choose a future time.');
    if(+back<=+now)fail(400,'bad_outpass','Choose a return time that has not passed.');
    await q.query(`UPDATE outpasses SET status='expired' WHERE student_id=$1 AND status='created' AND (planned_in<=$2 OR ${cutoffSql}<$2)`,[studentId,now.toISOString()]);
    if((await q.query(`SELECT id FROM outpasses WHERE student_id=$1 AND status IN ('created','departed')`,[studentId])).rows.length)
      fail(409,'outpass_open','Finish or cancel your current outpass before creating another.');
    const p=(await q.query(`INSERT INTO outpasses(student_id,hostel_id,room,client_id,contact_phone,destination,purpose,companion_name,companion_phone,planned_out,planned_in,created_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,[studentId,st.hostel_id,st.room,clientId,contact,destination,purpose,companionName,companionPhone,out.toISOString(),back.toISOString(),now.toISOString()])).rows[0];
    await q.query(`INSERT INTO audit_log(actor_account_id,hostel_id,student_id,action,details) VALUES($1,$2,$3,'outpass.created',$4)`,[accountId,st.hostel_id,studentId,JSON.stringify({outpassId:p.id})]);
    return {duplicate:false,outpass:outpassDto(p,now)};
  });
}
export async function cancelOutpass(db: Pick<Db,'tx'>, studentId: string, accountId: string, id: string, now: Date) {
  if(!validId(id))fail(400,'bad_id','Invalid outpass.');
  return db.tx(async q=>{
    await q.query('SELECT id FROM students WHERE id=$1 FOR UPDATE',[studentId]);
    const p=(await q.query('SELECT * FROM outpasses WHERE id=$1 AND student_id=$2 FOR UPDATE',[id,studentId])).rows[0];
    if(!p)fail(404,'not_found','Outpass not found.');
    if(p.status==='cancelled')return {ok:true,hostelId:p.hostel_id};
    if(p.status!=='created')fail(409,'outpass_state','Only an outpass that has not departed can be cancelled.');
    await q.query(`UPDATE outpasses SET status='cancelled',cancelled_at=$2 WHERE id=$1`,[id,now.toISOString()]);
    await q.query(`INSERT INTO audit_log(actor_account_id,hostel_id,student_id,action,details) VALUES($1,$2,$3,'outpass.cancelled',$4)`,[accountId,p.hostel_id,studentId,JSON.stringify({outpassId:id})]);
    return {ok:true,hostelId:p.hostel_id};
  });
}

/** Runs within the same transaction as the immutable gate event; callers lock the student first. */
export async function transitionOutpass(q: Q, p: {id:string;studentId:string;hostelId:string;action:string;occurred:Date}) {
  const row=(await q.query('SELECT * FROM outpasses WHERE id=$1 AND student_id=$2 AND hostel_id=$3 FOR UPDATE',[p.id,p.studentId,p.hostelId])).rows[0];
  if(!row)fail(404,'not_found','Outpass not found for this student and hostel.');
  if((await q.query('SELECT id FROM gate_events WHERE student_id=$1 AND occurred_at>$2 LIMIT 1',[p.studentId,p.occurred.toISOString()])).rows.length)
    fail(409,'outpass_chronology','A later gate movement already exists. Staff must review this delayed outpass record.');
  const day=dayAt(new Date(row.planned_out));
  if(p.action==='OUTPASS_DEPARTURE'){
    if(row.status!=='created')fail(409,'outpass_state','This outpass is no longer waiting for departure.');
    if(dayAt(p.occurred)!==day || +p.occurred<+new Date(row.planned_out) || +p.occurred>=+new Date(row.planned_in))
      fail(409,'outpass_window','Departure must be within this outpass’s planned time window.');
    if(+p.occurred>+at(day,'19:30'))fail(409,'departure_closed','Outpass departure closes at 7:30 PM.');
    await q.query(`UPDATE outpasses SET status='departed',departed_at=$2 WHERE id=$1`,[p.id,p.occurred.toISOString()]);
  }else{
    if(row.status!=='departed')fail(409,'outpass_state','This outpass does not have a verified departure.');
    if(+p.occurred<+new Date(row.departed_at))fail(409,'outpass_window','A return cannot occur before departure.');
    await q.query(`UPDATE outpasses SET status='returned',returned_at=$2 WHERE id=$1`,[p.id,p.occurred.toISOString()]);
  }
  return {destination:row.destination,late:p.action==='OUTPASS_RETURN' && +p.occurred>+at(day,'21:00'),
    pastExpected:p.action==='OUTPASS_RETURN' && +p.occurred>+new Date(row.planned_in)};
}
