import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './config.ts';
import type { Db } from './db.ts';
import { hmac, randomToken } from './crypto.ts';

/** Idempotent: loads the demo roster (mock "official source"). Returns pairing keys only for kiosks created/rotated now. */
export async function seedDemo(db: Db, secret: string, opts: { rotateKiosks?: boolean } = {}) {
  const r = JSON.parse(fs.readFileSync(path.join(ROOT, 'database/seeds/demo-roster.json'), 'utf8'));
  const kioskKeys: Record<string, string> = {};
  await db.tx(async (q) => {
    for (const h of r.hostels) await q.query(
      'INSERT INTO hostels(id,name,has_mess_scope) VALUES ($1,$2,$3) ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name', [h.id, h.name, h.hasMessScope]);
    for (const s of r.students) {
      const email = s.email.toLowerCase();
      const row = (await q.query<{ id: string }>(
        `INSERT INTO students(official_id, roll_no, name, email) VALUES ($1,$1,$2,$3)
         ON CONFLICT (official_id) DO UPDATE SET name=EXCLUDED.name, email=EXCLUDED.email RETURNING id`, [s.roll, s.name, email])).rows[0];
      const cur = (await q.query('SELECT hostel_id, room FROM student_assignments WHERE student_id=$1 AND effective_to IS NULL', [row.id])).rows[0];
      if (!cur) await q.query('INSERT INTO student_assignments(student_id,hostel_id,room) VALUES ($1,$2,$3)', [row.id, s.hostel, s.room]);
      await q.query(`INSERT INTO approved_accounts(email, role, student_id) VALUES ($1,'student',$2) ON CONFLICT (email) DO NOTHING`, [email, row.id]);
    }
    for (const role of ['security', 'mess'] as const)
      for (const a of r[role]) await q.query(
        'INSERT INTO approved_accounts(email, role, hostel_id) VALUES ($1,$2,$3) ON CONFLICT (email) DO NOTHING', [a.email.toLowerCase(), role, a.hostel]);
    for (const a of r.transport ?? []) await q.query(
      `INSERT INTO approved_accounts(email, role) VALUES ($1,'transport') ON CONFLICT (email) DO NOTHING`, [a.email.toLowerCase()]);
    for (const a of r.admin) await q.query(
      `INSERT INTO approved_accounts(email, role) VALUES ($1,'admin') ON CONFLICT (email) DO NOTHING`, [a.email.toLowerCase()]);
    for (const k of r.kiosks) {
      const exists = (await q.query('SELECT 1 FROM kiosks WHERE id=$1', [k.id])).rows.length > 0;
      if (exists && !opts.rotateKiosks) continue;
      const key = 'kiosk_' + randomToken();
      await q.query(
        `INSERT INTO kiosks(id,hostel_id,name,key_hash) VALUES ($1,$2,$3,$4)
         ON CONFLICT (id) DO UPDATE SET key_hash=EXCLUDED.key_hash,key_epoch=kiosks.key_epoch+1,disabled=false`, [k.id, k.hostel, k.name, hmac(secret, 'kiosk', key)]);
      kioskKeys[k.id] = key;
    }
  });
  return { kioskKeys };
}
