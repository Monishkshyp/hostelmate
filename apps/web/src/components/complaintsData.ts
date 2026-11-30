// Types and small helpers for complaints. All data comes from the server (/api/student/complaints,
// /api/security/complaints); nothing here is persisted or trusted for authorization.
export type ComplaintCategory = 'Plumbing' | 'Electrical' | 'Wi-Fi / Network' | 'Furniture / Door' | 'Cleanliness' | 'Other';
export type ComplaintStatus = 'Submitted' | 'Acknowledged' | 'Work in progress' | 'Resolved' | 'Reopen requested';

export const COMPLAINT_CATEGORIES: ComplaintCategory[] = ['Plumbing', 'Electrical', 'Wi-Fi / Network', 'Furniture / Door', 'Cleanliness', 'Other'];

export interface ServiceContact {
  id: string;
  role: string;
  name: string;
  phone: string;
  categories: ComplaintCategory[];
  availability: string;
}

export interface ComplaintItem {
  id: string;
  hostelId: string;
  hostelName: string;
  room: string;
  studentName: string;
  studentRoll: string;
  category: ComplaintCategory;
  title: string;
  description: string;
  status: ComplaintStatus;
  createdAt: string;
  updatedAt: string;
  /** Visible to both the student and hostel security. */
  studentUpdate: string | null;
  reopenReason: string | null;
  /** Security responses only; the server never sends these to students. */
  studentId?: string;
  privateSecurityNote?: string | null;
  reopenCount?: number;
}

/** Mirrors the server table (docs/COMPLAINTS-CONTRACT.md §3); the server remains the authority. */
export const GUARD_NEXT: Record<ComplaintStatus, ComplaintStatus[]> = {
  'Submitted': ['Acknowledged', 'Work in progress', 'Resolved'],
  'Acknowledged': ['Work in progress', 'Resolved'],
  'Work in progress': ['Resolved'],
  'Resolved': [],
  'Reopen requested': ['Acknowledged', 'Work in progress', 'Resolved'],
};

export function contactForCategory(contacts: ServiceContact[], category: ComplaintCategory): ServiceContact | null {
  return contacts.find(c => c.categories.includes(category)) ?? contacts[contacts.length - 1] ?? null;
}

export function complaintBadgeTone(status: ComplaintStatus): 'green' | 'red' | 'grey' {
  if (status === 'Resolved') return 'green';
  if (status === 'Reopen requested') return 'red';
  return 'grey';
}
