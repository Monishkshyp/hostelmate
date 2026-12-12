import { queueNotice } from './push.ts';
import type { Db, Q } from './db.ts';
import { publish } from './bus.ts';

export const TZ = 'Asia/Kolkata';
export function dayAt(d: Date) { return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d); }
export const at = (day: string, time: string) => new Date(`${day}T${time}:00+05:30`);
export const validDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
export async function clock(db: Q, production = false) {
  if (!production) { const r = (await db.query('SELECT instant FROM demo_clock WHERE singleton=true')).rows[0]; if (r) return new Date(r.instant); }
  return new Date();
}
export async function dailyRoster(db: Q, now: Date, hostel?: string, student?: string) {
  const day = dayAt(now), start = at(day, '00:00'), end = new Date(+start + 86400_000);
  const override = (await db.query('SELECT college_day FROM calendar_days WHERE day=$1', [day])).rows[0];
  const dow = new Date(`${day}T12:00:00Z`).getUTCDay();
  const collegeDay = override ? override.college_day : dow >= 1 && dow <= 5;
  const rows = (await db.query(`SELECT st.id, st.name, st.roll_no, st.email, sa.hostel_id, sa.room, h.name hostel,
    dd.reason declaration_reason, dd.timely declaration_timely, dd.created_at declaration_at,
    EXISTS(SELECT 1 FROM approved_leaves l WHERE l.student_id=st.id AND l.cancelled_at IS NULL AND $1::date BETWEEN l.starts_on AND l.ends_on) on_leave
    FROM students st JOIN student_assignments sa ON sa.student_id=st.id AND sa.effective_to IS NULL
    JOIN hostels h ON h.id=sa.hostel_id LEFT JOIN daily_declarations dd ON dd.student_id=st.id AND dd.day=$1
    WHERE st.status='active' AND ($2::text IS NULL OR sa.hostel_id=$2) AND ($3::uuid IS NULL OR st.id=$3)
    ORDER BY sa.hostel_id, sa.room, st.name`, [day, hostel ?? null, student ?? null])).rows;
  const ids = rows.map(r => r.id);
  const events = ids.length ? (await db.query(`SELECT e.student_id,e.action,e.outpass_id,e.occurred_at,e.flags,p.planned_out FROM gate_events e LEFT JOIN outpasses p ON p.id=e.outpass_id
    WHERE e.student_id=ANY($1::uuid[]) AND e.occurred_at >= $2 AND e.occurred_at < $3 ORDER BY e.occurred_at,e.received_at`, [ids, start.toISOString(), end.toISOString()])).rows : [];
  const notes = ids.length ? (await db.query(`SELECT student_id, note, created_at FROM followup_notes WHERE student_id=ANY($1::uuid[]) AND day=$2 ORDER BY created_at DESC`, [ids, day])).rows : [];
  const away = ids.length ? (await db.query(`SELECT id,student_id,planned_in,destination FROM outpasses
    WHERE student_id=ANY($1::uuid[]) AND departed_at<=$2 AND (returned_at IS NULL OR returned_at>$2)`,[ids,now.toISOString()])).rows:[];
  const roster = rows.map(r => {
    // Skewed offline/device events stay visible in activity but cannot close an obligation automatically.
    const ev = events.filter(e => e.student_id === r.id && !e.flags?.clockSkewSeconds && !e.flags?.reviewRequired);
    const departures = ev.filter(e => e.action === 'OUT_COLLEGE' && +new Date(e.occurred_at) <= +now);
    const departure = departures[0];
    const lastOut = ev.filter(e=>['OUT_COLLEGE','OUTPASS_DEPARTURE'].includes(e.action) && +new Date(e.occurred_at)<=+now).at(-1);
    const pass=away.find(p=>p.student_id===r.id);
    const returned = ev.filter(e => ['IN_HOSTEL','OUTPASS_RETURN'].includes(e.action) && +new Date(e.occurred_at) <= +now && (!lastOut || +new Date(e.occurred_at) > +new Date(lastOut.occurred_at) || e.action==='OUTPASS_RETURN' && e.outpass_id===lastOut.outpass_id && +new Date(e.occurred_at)===+new Date(lastOut.occurred_at))).at(-1);
    const morning = r.on_leave ? 'on_leave' : !collegeDay ? 'not_required' : departure ? (+new Date(departure.occurred_at) <= +at(day,'08:15') ? 'verified' : 'verified_late') : r.declaration_timely ? 'staying_back' : 'not_verified';
    const returnDeadline=returned?.action==='OUTPASS_RETURN' ? at(dayAt(new Date(returned.planned_out)),'21:00'):at(day,'20:30');
    const evening = r.on_leave ? 'on_leave' : pass ? 'outpass' : returned ? (+new Date(returned.occurred_at) <= +returnDeadline ? 'returned' : 'returned_late') : 'not_verified';
    return { id:r.id, name:r.name, roll:r.roll_no, email:r.email, room:r.room, hostelId:r.hostel_id, hostel:r.hostel,
      morning, evening, departureAt:departure ? new Date(departure.occurred_at).toISOString():null,
      returnAt:returned ? new Date(returned.occurred_at).toISOString():null, onLeave:r.on_leave,
      outpass:pass ? {id:pass.id,destination:pass.destination,dueAt:new Date(pass.planned_in).toISOString()}:null,
      needsOutpassFollowup:!!pass && +now>+new Date(pass.planned_in),
      declaration:r.declaration_at ? { reason:r.declaration_reason, timely:r.declaration_timely, at:new Date(r.declaration_at).toISOString() }:null,
      note:notes.find(n=>n.student_id===r.id)?.note ?? null,
      needsMorningFollowup:collegeDay && +now >= +at(day,'08:30') && morning === 'not_verified' && !returned,
      needsEveningFollowup:+now >= +at(day,'20:30') && evening === 'not_verified' };
  });
  return { day, now:now.toISOString(), collegeDay, deadlines:{ departure:at(day,'08:15').toISOString(), declaration:at(day,'08:30').toISOString(), evening:at(day,'20:30').toISOString() }, roster };
}

export async function createNotice(db: Q, p: { audience:string; studentId?:string; hostelId?:string; key:string; kind:string; title:string; body:string; now:Date; due?:Date }) {
  const r = await db.query(`INSERT INTO notifications(audience,student_id,hostel_id,dedupe_key,kind,title,body,created_at,due_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(dedupe_key) DO UPDATE SET resolved_at=NULL WHERE notifications.resolved_at IS NOT NULL RETURNING id`,
    [p.audience,p.studentId??null,p.hostelId??null,p.key,p.kind,p.title,p.body,p.now.toISOString(),p.due?.toISOString()??null]);
  if (r.rows.length) {
    await queueNotice(db,{id:r.rows[0].id,audience:p.audience,studentId:p.studentId,hostelId:p.hostelId,kind:p.kind,title:p.title,body:p.body,now:p.now});
    publish({type:'notification',studentId:p.studentId,hostelId:p.hostelId});
  }
}

export async function processDaily(db: Db, now: Date) {
  const data = await dailyRoster(db, now), {day} = data;
  for (const r of data.roster) {
    if(r.needsOutpassFollowup && r.outpass){
      for(const audience of ['student','security'])await createNotice(db,{audience,studentId:audience==='student'?r.id:undefined,hostelId:r.hostelId,
        key:`outpass:${r.outpass.id}:overdue:${audience}`,kind:'outpass_overdue',title:'Outpass return is overdue',
        body:audience==='student'?'Your planned return time has passed. Verify your outpass return at the gate.':`${r.name} · Room ${r.room}: planned outpass return time has passed.`,now});
    }
    const resolvedMorning = r.morning !== 'not_verified' || !!r.returnAt, resolvedEvening = r.evening !== 'not_verified';
    if (resolvedMorning || resolvedEvening) await db.query(`UPDATE notifications SET resolved_at=$2 WHERE student_id=$1 AND resolved_at IS NULL AND
      ((kind IN ('morning_reminder','departure_missing') AND $3) OR (kind='evening_reminder' AND $4)) AND dedupe_key LIKE $5`, [r.id,now.toISOString(),resolvedMorning,resolvedEvening,`daily:${day}:%`]);
    const make = (kind:string,title:string,body:string,due?:Date) => createNotice(db,{audience:'student',studentId:r.id,hostelId:r.hostelId,key:`daily:${day}:${r.id}:${kind}`,kind,title,body,now,due});
    if (!resolvedMorning && +now >= +at(day,'07:45') && +now < +at(day,'08:15')) await make('morning_reminder','College departure reminder','Verify at the gate by 8:15 AM. Staying back? Notify security by 8:30 AM.',at(day,'08:15'));
    if (!resolvedMorning && +now >= +at(day,'08:15')) await make('departure_missing','Departure not verified','Tell security if you missed the scan or are staying back. Still verify at the gate by 8:30 PM.');
    if (!resolvedEvening && +now >= +at(day,'19:45')) await make('evening_reminder','Evening verification reminder','Verify at the gate by 8:30 PM. A morning declaration does not replace evening verification.',at(day,'20:30'));
  }
  for (const hostel of [...new Set(data.roster.map(r=>r.hostelId))]) {
    const rows = data.roster.filter(r=>r.hostelId===hostel);
    for (const phase of ['Morning','Evening'] as const) {
      const missing = rows.filter(r=>phase==='Morning'?r.needsMorningFollowup:r.needsEveningFollowup);
      const key = `daily:${day}:${hostel}:${phase}:followup`;
      if (missing.length) await createNotice(db,{audience:'security',hostelId:hostel,key,kind:'followup',title:`${phase} follow-up is ready`,body:'Open Needs attention for the current list. Missing verification does not establish absence.',now});
      else await db.query('UPDATE notifications SET resolved_at=$2 WHERE dedupe_key=$1 AND resolved_at IS NULL',[key,now.toISOString()]);
    }
  }
  return data;
}
