export type ComplaintCategory = 'Plumbing' | 'Electrical' | 'Wi-Fi / Network' | 'Furniture / Door' | 'Cleanliness' | 'Other';
export type ComplaintStatus = 'Submitted' | 'Acknowledged' | 'Work in progress' | 'Resolved' | 'Reopen requested';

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
  studentId: string;
  studentName: string;
  studentRoll: string;
  category: ComplaintCategory;
  title: string;
  description: string;
  status: ComplaintStatus;
  createdAt: string;
  updatedAt: string;
  /** Visible to both the student and hostel security. */
  studentUpdate?: string;
  /** Internal security-only note; never returned to or rendered for students. */
  privateSecurityNote?: string;
  reopenReason?: string;
  isDemo: true;
}

// Fictional demo service contacts per CONTRIBUTING.md and Issue #2 (no real college phone numbers).
export const DEMO_SERVICE_CONTACTS: ServiceContact[] = [
  {
    id: 'contact-plumber',
    role: 'Plumber',
    name: 'Demo Maintenance — Plumbing',
    phone: '+91 90000 01001',
    categories: ['Plumbing'],
    availability: '8:00 AM – 8:00 PM',
  },
  {
    id: 'contact-electrician',
    role: 'Electrician',
    name: 'Demo Maintenance — Electrical',
    phone: '+91 90000 01002',
    categories: ['Electrical'],
    availability: '24×7 hostel desk',
  },
  {
    id: 'contact-network',
    role: 'IT / Network Support',
    name: 'Demo Campus Network Desk',
    phone: '+91 90000 01003',
    categories: ['Wi-Fi / Network'],
    availability: '9:00 AM – 6:00 PM',
  },
  {
    id: 'contact-carpenter',
    role: 'Carpenter & Fixtures',
    name: 'Demo Maintenance — Carpentry',
    phone: '+91 90000 01004',
    categories: ['Furniture / Door'],
    availability: '9:00 AM – 5:00 PM',
  },
  {
    id: 'contact-housekeeping',
    role: 'Housekeeping Supervisor',
    name: 'Demo Hostel Housekeeping',
    phone: '+91 90000 01005',
    categories: ['Cleanliness', 'Other'],
    availability: '7:00 AM – 7:00 PM',
  },
];

export const INITIAL_DEMO_COMPLAINTS: ComplaintItem[] = [
  {
    id: 'cmp-demo-101',
    hostelId: 'anna',
    hostelName: 'Anna Residency',
    room: '102',
    studentId: 'demo-student-1',
    studentName: 'Alex Morgan',
    studentRoll: 'DEMO0001',
    category: 'Plumbing',
    title: 'Leaking bathroom tap',
    description: 'The bathroom tap keeps dripping even when fully closed.',
    status: 'Acknowledged',
    createdAt: '2026-11-26T17:10:00+05:30',
    updatedAt: '2026-11-26T19:50:00+05:30',
    studentUpdate: 'Plumber scheduled for the morning maintenance round.',
    privateSecurityNote: 'Called plumber at 7:45 PM; spare washer needed for wing A.',
    isDemo: true,
  },
  {
    id: 'cmp-demo-102',
    hostelId: 'anna',
    hostelName: 'Anna Residency',
    room: '112',
    studentId: 'demo-student-4',
    studentName: 'Mira Chen',
    studentRoll: 'DEMO0004',
    category: 'Electrical',
    title: 'Desk tube light flickering',
    description: 'Main study light flickers continuously after switching on.',
    status: 'Submitted',
    createdAt: '2026-11-27T19:50:00+05:30',
    updatedAt: '2026-11-27T19:50:00+05:30',
    isDemo: true,
  },
  {
    id: 'cmp-demo-103',
    hostelId: 'anna',
    hostelName: 'Anna Residency',
    room: '102',
    studentId: 'demo-student-1',
    studentName: 'Alex Morgan',
    studentRoll: 'DEMO0001',
    category: 'Wi-Fi / Network',
    title: 'Corridor access point drops',
    description: 'Room loses Wi-Fi signal every evening around 9 PM.',
    status: 'Resolved',
    createdAt: '2026-11-24T21:15:00+05:30',
    updatedAt: '2026-11-25T14:20:00+05:30',
    studentUpdate: 'Router restarted and channel reset by network desk.',
    privateSecurityNote: 'AP-2F power adapter was loose; reseated with network tech.',
    isDemo: true,
  },
  {
    id: 'cmp-demo-201',
    hostelId: 'ktm',
    hostelName: 'KTM',
    room: '115',
    studentId: 'demo-student-7',
    studentName: 'Ava Shah',
    studentRoll: 'DEMO0007',
    category: 'Plumbing',
    title: 'Washbasin drain blocked',
    description: 'Water drains very slowly in the shared washroom.',
    status: 'Work in progress',
    createdAt: '2026-11-27T16:30:00+05:30',
    updatedAt: '2026-11-27T18:10:00+05:30',
    studentUpdate: 'Plumber is inspecting block A.',
    privateSecurityNote: 'Escalate to warden if pipe clearing takes past 8 PM.',
    isDemo: true,
  },
  {
    id: 'cmp-demo-202',
    hostelId: 'ktm',
    hostelName: 'KTM',
    room: '118',
    studentId: 'demo-student-10',
    studentName: 'Dev Singh',
    studentRoll: 'DEMO0010',
    category: 'Furniture / Door',
    title: 'Window latch loose',
    description: 'Balcony window latch does not lock properly.',
    status: 'Submitted',
    createdAt: '2026-11-27T20:05:00+05:30',
    updatedAt: '2026-11-27T20:05:00+05:30',
    isDemo: true,
  },
];

export function contactForCategory(category: ComplaintCategory): ServiceContact {
  return DEMO_SERVICE_CONTACTS.find(c => c.categories.includes(category)) ?? DEMO_SERVICE_CONTACTS[DEMO_SERVICE_CONTACTS.length - 1];
}

export function normalizeHostelId(hostelNameOrId?: string | null): 'anna' | 'ktm' {
  const v = (hostelNameOrId ?? '').toLowerCase();
  return v.includes('ktm') ? 'ktm' : 'anna';
}

export function complaintBadgeTone(status: ComplaintStatus): 'green' | 'red' | 'grey' {
  if (status === 'Resolved') return 'green';
  if (status === 'Reopen requested') return 'red';
  return 'grey';
}
