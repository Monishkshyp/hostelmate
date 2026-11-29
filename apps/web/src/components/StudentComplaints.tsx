import { useRef, useState, type FormEvent } from 'react';
import { api, fmt, requestId, useLive } from '../api';
import { Empty, Icon, Row } from './Shell';
import {
  COMPLAINT_CATEGORIES as CATEGORIES,
  complaintBadgeTone,
  type ComplaintCategory,
  type ComplaintItem,
} from './complaintsData';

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

export function StudentComplaints({ student, onMessage, initialId }: StudentComplaintsProps & { initialId?: string | null }) {
  // Complaints are loaded from the server for the signed-in student only; live updates refresh the list.
  const { data, error, reload } = useLive<{ complaints: ComplaintItem[] }>('/api/student/complaints');
  const items = data?.complaints ?? [];

  const [selectedId, setSelectedId] = useState<string | null>(initialId ?? null);
  const [category, setCategory] = useState<ComplaintCategory>('Plumbing');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [reopenReason, setReopenReason] = useState('');
  const [busy, setBusy] = useState(false);
  // One request ID per distinct draft: a retry after a dropped connection reuses it (server de-duplicates),
  // while an edited draft gets a fresh one.
  const attempt = useRef<{ id: string; sig: string } | null>(null);

  const selected = items.find(c => c.id === selectedId) ?? null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    const cleanDesc = description.trim();
    if (busy || !cleanTitle || !cleanDesc) return;
    const sig = JSON.stringify([category, cleanTitle, cleanDesc]);
    if (!attempt.current || attempt.current.sig !== sig) attempt.current = { id: requestId(), sig };
    setBusy(true);
    try {
      const r = await api<{ complaint: ComplaintItem; duplicate: boolean }>('POST', '/api/student/complaints', {
        clientId: attempt.current.id,
        category,
        title: cleanTitle,
        description: cleanDesc,
      });
      attempt.current = null;
      setTitle('');
      setDescription('');
      setSelectedId(r.complaint.id);
      onMessage(r.duplicate ? 'That complaint was already recorded.' : 'Complaint sent to hostel security.');
      await reload();
    } catch (err: any) {
      onMessage(err?.status ? err.message : 'Could not reach the server. Nothing was lost on your side; try again when you are connected.');
    } finally {
      setBusy(false);
    }
  };

  const handleReopen = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !selected || !reopenReason.trim()) return;
    setBusy(true);
    try {
      await api('POST', `/api/student/complaints/${selected.id}/reopen`, { reason: reopenReason.trim() });
      setReopenReason('');
      onMessage('Reopen request sent. Security will review the issue.');
      await reload();
    } catch (err: any) {
      onMessage(err?.status ? err.message : 'Could not reach the server. Try again when you are connected.');
    } finally {
      setBusy(false);
    }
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
              <button className="block" type="submit" disabled={busy}>
                Request reopening
              </button>
            </form>
          </div>
        )}

        <button className="block" style={{ marginTop: 14 }} onClick={() => { onMessage(''); setSelectedId(null); }}>
          Back to all complaints
        </button>
      </>
    );
  }

  return (
    <>
      <div className="kicker">
        <Icon name="settings" />
        HOSTEL MAINTENANCE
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

          <button className="primary block" type="submit" disabled={busy}>
            Submit complaint
          </button>
        </form>
      </div>

      <div className="section-title">
        <h2>Your complaints</h2>
        <span>{items.length} total</span>
      </div>

      {error && <p className="status-banner error-banner">Connection interrupted. The list may be out of date.</p>}
      {!data ? (
        <p className="mute">Loading your complaints…</p>
      ) : !items.length ? (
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
            onClick={() => { onMessage(''); setSelectedId(item.id); }}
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
