// Complaints domain rules: validation, status transitions and role-specific views.
// Identity, hostel and room are never read from request bodies; routes derive them from the session.
export const CATEGORIES = ['Plumbing', 'Electrical', 'Wi-Fi / Network', 'Furniture / Door', 'Cleanliness', 'Other'] as const;
export const STATUSES = ['Submitted', 'Acknowledged', 'Work in progress', 'Resolved', 'Reopen requested'] as const;
export type Category = typeof CATEGORIES[number];
export type Status = typeof STATUSES[number];

/** Guard-allowed transitions (docs/COMPLAINTS-CONTRACT.md §3). Students only reopen via the dedicated route. */
export const GUARD_TRANSITIONS: Record<Status, readonly Status[]> = {
  'Submitted': ['Acknowledged', 'Work in progress', 'Resolved'],
  'Acknowledged': ['Work in progress', 'Resolved'],
  'Work in progress': ['Resolved'],
  'Resolved': [],
  'Reopen requested': ['Acknowledged', 'Work in progress', 'Resolved'],
};
export const MAX_REOPENS = 3, MAX_OPEN_PER_STUDENT = 10, MAX_NEW_PER_HOUR = 5;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const CLIENT_ID = /^[-A-Za-z0-9_]{8,64}$/;

/** Fictional placeholders until the college supplies an approved directory (never real numbers). */
export const SERVICE_CONTACTS = [
  { id: 'contact-plumber', role: 'Plumber', name: 'Demo Maintenance — Plumbing', phone: '+91 90000 01001', categories: ['Plumbing'], availability: '8:00 AM – 8:00 PM' },
  { id: 'contact-electrician', role: 'Electrician', name: 'Demo Maintenance — Electrical', phone: '+91 90000 01002', categories: ['Electrical'], availability: '24×7 hostel desk' },
  { id: 'contact-network', role: 'IT / Network Support', name: 'Demo Campus Network Desk', phone: '+91 90000 01003', categories: ['Wi-Fi / Network'], availability: '9:00 AM – 6:00 PM' },
  { id: 'contact-carpenter', role: 'Carpenter & Fixtures', name: 'Demo Maintenance — Carpentry', phone: '+91 90000 01004', categories: ['Furniture / Door'], availability: '9:00 AM – 5:00 PM' },
  { id: 'contact-housekeeping', role: 'Housekeeping Supervisor', name: 'Demo Hostel Housekeeping', phone: '+91 90000 01005', categories: ['Cleanliness', 'Other'], availability: '7:00 AM – 7:00 PM' },
] as const;

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
export const clean = (v: unknown, multiline = false): string | null => {
  if (typeof v !== 'string') return null;
  let s = v.normalize('NFC').replace(CONTROL, '').replace(/\r\n?/g, '\n');
  s = multiline ? s.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n') : s.replace(/\s+/g, ' ');
  return s.trim();
};

export function parseNew(body: any): { clientId: string; category: Category; title: string; description: string } | { error: string } {
  const b = body && typeof body === 'object' ? body : {};
  if (typeof b.clientId !== 'string' || !CLIENT_ID.test(b.clientId)) return { error: 'Missing or invalid request ID.' };
  if (!CATEGORIES.includes(b.category)) return { error: 'Choose a valid category.' };
  const title = clean(b.title), description = clean(b.description, true);
  if (title === null || title.length < 3 || title.length > 100) return { error: 'Title must be 3 to 100 characters.' };
  if (description === null || description.length < 5 || description.length > 500) return { error: 'Description must be 5 to 500 characters.' };
  return { clientId: b.clientId, category: b.category, title, description };
}

/** Optional text field: undefined = leave unchanged, '' = clear, otherwise the cleaned text. */
export function parseOptionalText(v: unknown, max: number): string | null | undefined | { error: true } {
  if (v === undefined) return undefined;
  if (v === null) return null;
  const s = clean(v, true);
  if (s === null || s.length > max) return { error: true };
  return s === '' ? null : s;
}

const iso = (v: any) => new Date(v).toISOString();
const base = (r: any) => ({
  id: r.id, hostelId: r.hostel_id, hostelName: r.hostel_name, room: r.room, studentName: r.student_name, studentRoll: r.student_roll,
  category: r.category, title: r.title, description: r.description, status: r.status, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
  studentUpdate: r.student_update ?? null, reopenReason: r.reopen_reason ?? null,
});
/** Student view: own rows only; no internal id of the student and never the private security note. */
export const studentView = (r: any) => base(r);
/** Security view: adds the student id and the private handoff note. Only used on hostel-scoped security routes. */
export const securityView = (r: any) => ({ ...base(r), studentId: r.student_id, privateSecurityNote: r.private_security_note ?? null, reopenCount: r.reopen_count });

export const COMPLAINT_SELECT = `SELECT c.*, h.name hostel_name, st.name student_name, st.roll_no student_roll
  FROM complaints c JOIN hostels h ON h.id=c.hostel_id JOIN students st ON st.id=c.student_id`;
