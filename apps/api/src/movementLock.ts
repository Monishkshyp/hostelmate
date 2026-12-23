import type { Q } from './db.ts';
import { at, dayAt } from './daily.ts';

/** "Going to college" and "Return to hostel" are each allowed once per IST day: after one is recorded it stays locked until 00:01 the next day. */
export async function movementLock(q: Q, studentId: string, action: 'OUT_COLLEGE' | 'IN_HOSTEL', when: Date): Promise<Date | null> {
  // Every movement whose day window covers `when` counts, not just the latest one: a delayed offline upload from earlier
  // the same day (or 00:00-00:01 carry-over from the previous day) must still be refused.
  const start = at(dayAt(when), '00:00');
  const rows = (await q.query(`SELECT occurred_at FROM gate_events WHERE student_id=$1 AND action=$2 AND occurred_at>=$3 AND occurred_at<$4`,
    [studentId, action, new Date(+start - 86_400_000).toISOString(), new Date(+start + 86_400_000).toISOString()])).rows;
  let locked: Date | null = null;
  for (const r of rows) {
    const dayStart = at(dayAt(new Date(r.occurred_at)), '00:00'), until = new Date(+dayStart + 86_400_000 + 60_000);
    if (+when >= +dayStart && +when < +until && (!locked || +until > +locked)) locked = until;
  }
  return locked;
}
