import { useState, type FormEvent } from 'react';
import { fmt } from '../api';
import { Empty, Icon, Row } from './Shell';
import {
  INITIAL_DEMO_COMPLAINTS,
  complaintBadgeTone,
  normalizeHostelId,
  type ComplaintCategory,
  type ComplaintItem,
} from './complaintsData';

const CATEGORIES: ComplaintCategory[] = [
  'Plumbing',
  'Electrical',
  'Wi-Fi / Network',
  'Furniture / Door',
  'Cleanliness',
  'Other',
];

/** Matches `data.student` from GET /api/student/dashboard (`{ name, roll, room, hostel }`). */
interface StudentComplaintsProps {
  student: {
    name: string;
    hostel: string;
    room: string;
    roll: string;
  };
  onMessage: (msg: string) => void;
}

export function StudentComplaints({ student, onMessage }: StudentComplaintsProps) {
  const hostelId = normalizeHostelId(student?.hostel);
  const [items, setItems] = useState<ComplaintItem[]>(() => {
    // Strictly scope to this student's own roll number (never another student in the same hostel/room).
    return INITIAL_DEMO_COMPLAINTS.filter(
      c => c.hostelId === hostelId && c.studentRoll === student.roll
    );
  });

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [category, setCategory] = useState<ComplaintCategory>('Plumbing');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [reopenReason, setReopenReason] = useState('');

  const selected = items.find(c => c.id === selectedId) ?? null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    const cleanDesc = description.trim();
    if (!cleanTitle || !cleanDesc) return;

    const duplicate = items.some(
      c =>
        c.status !== 'Resolved' &&
        c.category === category &&
        c.title.toLowerCase() === cleanTitle.toLowerCase()
    );
    if (duplicate) {
      onMessage('An open complaint with the same category and summary already exists for your room.');
      return;
    }

    const now = new Date().toISOString();
    const created: ComplaintItem = {
      id: `cmp-demo-${Date.now()}`,
      hostelId,
      hostelName: student.hostel,
      room: student.room,
      studentId: 'demo-student',
      studentName: student.name,
      studentRoll: student.roll,
      category,
      title: cleanTitle,
      description: cleanDesc,
      status: 'Submitted',
      createdAt: now,
      updatedAt: now,
      isDemo: true,
    };

    setItems(prev => [created, ...prev]);
    setTitle('');
    setDescription('');
    setSelectedId(created.id);
    onMessage('Demo complaint recorded locally. Hostel security will update progress once backend wiring lands.');
  };

  const handleReopen = (e: FormEvent) => {
    e.preventDefault();
    if (!selected || !reopenReason.trim()) return;
    const now = new Date().toISOString();
    setItems(prev =>
      prev.map(c =>
        c.id === selected.id
          ? {
              ...c,
              status: 'Reopen requested',
              reopenReason: reopenReason.trim(),
              updatedAt: now,
            }
          : c
      )
    );
    setReopenReason('');
    onMessage('Reopen request recorded in demo state. Security will review the issue.');
  };

  if (selected) {
    return (
      <>
        <div className="kicker">
          <Icon name="settings" />
          ROOM {selected.room} · {selected.hostelName}
        </div>
        <h1 style={{ marginTop: 12, marginBottom: 8 }}>{selected.title}</h1>
        <p className="small mute" style={{ marginBottom: 14 }}>
          {selected.category} · Submitted {fmt(selected.createdAt)}
        </p>

        <div className="row" style={{ marginBottom: 16 }}>
          <span className={`badge ${complaintBadgeTone(selected.status)}`}>{selected.status}</span>
          <span className="badge grey">Demo data</span>
        </div>

        <div className="panel">
          <h2>Reported issue</h2>
          <p>{selected.description}</p>
        </div>

        <dl className="facts">
          <div>
            <dt>Assigned room</dt>
            <dd>
              {selected.hostelName} · Room {selected.room}
            </dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>{selected.status}</dd>
          </div>
          <div>
            <dt>Last updated</dt>
            <dd>{fmt(selected.updatedAt)}</dd>
          </div>
          {selected.studentUpdate && (
            <div>
              <dt>Status update</dt>
              <dd>{selected.studentUpdate}</dd>
            </div>
          )}
          {selected.reopenReason && (
            <div>
              <dt>Reopen note</dt>
              <dd>{selected.reopenReason}</dd>
            </div>
          )}
        </dl>

        {selected.status === 'Resolved' && (
          <div className="panel">
            <h2>Still unresolved?</h2>
            <p className="small mute">Request security to reopen this complaint if the fix did not hold.</p>
            <form onSubmit={handleReopen}>
              <label htmlFor="reopen-reason">What still needs attention?</label>
              <textarea
                id="reopen-reason"
                maxLength={300}
                required
                value={reopenReason}
                onChange={e => setReopenReason(e.target.value)}
                placeholder="Describe why the issue needs another look"
              />
              <button className="block" type="submit">
                Request reopening
              </button>
            </form>
          </div>
        )}

        <button className="block" style={{ marginTop: 14 }} onClick={() => setSelectedId(null)}>
          Back to all complaints
        </button>
      </>
    );
  }

  return (
    <>
      <div className="kicker">
        <Icon name="settings" />
        DEMO PREVIEW · LOCAL STATE ONLY
      </div>
      <h1 style={{ marginTop: 12, marginBottom: 8 }}>Complaints</h1>
      <p className="mute">
        Report a room or corridor issue. Your hostel and room are pre-filled from your account.
      </p>

      <div className="stats">
        <div className="stat">
          <span>Hostel</span>
          <h2>{student.hostel}</h2>
        </div>
        <div className="stat">
          <span>Room</span>
          <h2>{student.room}</h2>
        </div>
      </div>

      <div className="panel">
        <h2>Report an issue</h2>
        <form onSubmit={handleSubmit}>
          <label htmlFor="cmp-category">Category</label>
          <select
            id="cmp-category"
            value={category}
            onChange={e => setCategory(e.target.value as ComplaintCategory)}
          >
            {CATEGORIES.map(cat => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <label htmlFor="cmp-title">Short summary</label>
          <input
            id="cmp-title"
            maxLength={100}
            required
            value={title}
            onChange={e => setTitle(e.target.value)}
            placeholder="e.g. Leaking bathroom tap"
          />

          <label htmlFor="cmp-desc">Description</label>
          <textarea
            id="cmp-desc"
            maxLength={500}
            required
            value={description}
            onChange={e => setDescription(e.target.value)}
            placeholder="Describe the problem and where it is in your room"
          />

          <button className="primary block" type="submit">
            Submit complaint (Demo)
          </button>
        </form>
      </div>

      <div className="section-title">
        <h2>Your complaints</h2>
        <span>{items.length} demo records</span>
      </div>

      {!items.length ? (
        <Empty
          title="No complaints submitted"
          copy="Issues you report for your room will appear here with security status updates."
        />
      ) : (
        items.map(item => (
          <Row
            key={item.id}
            icon="settings"
            title={item.title}
            sub={`${item.category} · ${fmt(item.updatedAt)}`}
            onClick={() => setSelectedId(item.id)}
          >
            <div style={{ marginTop: 6 }}>
              <span className={`badge ${complaintBadgeTone(item.status)}`}>{item.status}</span>
            </div>
          </Row>
        ))
      )}
    </>
  );
}
