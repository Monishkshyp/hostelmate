import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, fmt, useLive } from '../api';
import { Empty, Icon, Row } from './Shell';
import {
  GUARD_NEXT,
  complaintBadgeTone,
  contactForCategory,
  type ComplaintItem,
  type ComplaintStatus,
  type ServiceContact,
} from './complaintsData';

interface GuardComplaintsProps {
  hostelName: string;
  dutyActive: boolean;
  onMessage: (msg: string) => void;
}

/** Hostel scope is enforced by the server from the signed-in guard account; nothing here selects a hostel. */
export function GuardComplaints({ hostelName, dutyActive, onMessage, initialId }: GuardComplaintsProps & { initialId?: string | null }) {
  const { data, error, reload } = useLive<{ complaints: ComplaintItem[]; serviceContacts: ServiceContact[] }>('/api/security/complaints');
  const scopedItems = data?.complaints ?? [];
  const contacts = data?.serviceContacts ?? [];
  const [filter, setFilter] = useState<'Open' | 'All' | 'Resolved'>('Open');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draftStatus, setDraftStatus] = useState<ComplaintStatus>('Acknowledged');
  const [draftStudentUpdate, setDraftStudentUpdate] = useState('');
  const [draftPrivateNote, setDraftPrivateNote] = useState('');
  const [busy, setBusy] = useState(false);

  const openCount = scopedItems.filter(c => c.status !== 'Resolved').length;
  const visibleItems = scopedItems.filter(c => {
    if (filter === 'Open') return c.status !== 'Resolved';
    if (filter === 'Resolved') return c.status === 'Resolved';
    return true;
  });

  const selected = scopedItems.find(c => c.id === selectedId) ?? null;
  const nextOptions = selected ? GUARD_NEXT[selected.status] : [];

  const openComplaint = (item: ComplaintItem) => {
    setSelectedId(item.id);
    setDraftStatus(GUARD_NEXT[item.status][0] ?? item.status);
    setDraftStudentUpdate(item.studentUpdate ?? '');
    setDraftPrivateNote(item.privateSecurityNote ?? '');
  };
  // Arriving from an inbox notice: open that complaint once the list has loaded.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || !initialId) return;
    const item = scopedItems.find(c => c.id === initialId);
    if (item) { opened.current = true; setFilter('All'); openComplaint(item); }
  });

  const handleUpdate = async (e: FormEvent) => {
    e.preventDefault();
    if (!selected || busy) return;
    if (!dutyActive) {
      onMessage('Start duty on this phone before updating complaint status.');
      return;
    }
    setBusy(true);
    try {
      await api('POST', `/api/security/complaints/${selected.id}/status`, {
        status: draftStatus,
        studentUpdate: draftStudentUpdate,
        privateSecurityNote: draftPrivateNote,
      });
      onMessage(`Complaint updated to "${draftStatus}".`);
      setSelectedId(null);
      await reload();
    } catch (err: any) {
      onMessage(err?.status ? err.message : 'Could not reach the server. The update was not saved; try again.');
      await reload();
    } finally {
      setBusy(false);
    }
  };

  if (selected) {
    const contact = contactForCategory(contacts, selected.category);
    const telHref = contact ? `tel:${contact.phone.replace(/[^+\d]/g, '')}` : '#';

    return (
      <>
        <div className="kicker">
          <Icon name="shield" />
          {hostelName} · COMPLAINT
        </div>
        <h1 style={{ marginTop: 12, marginBottom: 6 }}>{selected.title}</h1>
        <p className="small mute" style={{ marginBottom: 14 }}>
          {selected.studentName} ({selected.studentRoll}) · Room {selected.room}
        </p>

        <div className="row" style={{ marginBottom: 16 }}>
          <span className={`badge ${complaintBadgeTone(selected.status)}`}>{selected.status}</span>
          <span className="badge grey">{selected.category}</span>
        </div>

        <div className="panel">
          <h2>Student description</h2>
          <p>{selected.description}</p>
          <p className="small mute" style={{ marginTop: 8 }}>
            Submitted {fmt(selected.createdAt)} · Updated {fmt(selected.updatedAt)}
          </p>
        </div>

        {selected.reopenReason && (
          <div className="panel">
            <h2>Student reopen note</h2>
            <p>{selected.reopenReason}</p>
          </div>
        )}

        {contact && <div className="panel">
          <h2>Relevant service contact</h2>
          <p className="small mute">
            Fictional demo contact for {selected.category.toLowerCase()} issues. Official college numbers will replace demo contacts once supplied.
          </p>
          <dl className="facts" style={{ marginBottom: 14 }}>
            <div>
              <dt>{contact.role}</dt>
              <dd>
                {contact.name} · {contact.phone}
              </dd>
            </div>
            <div>
              <dt>Hours</dt>
              <dd>{contact.availability}</dd>
            </div>
          </dl>
          <a
            href={telHref}
            className="primary block"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              minHeight: 44,
              borderRadius: 14,
              textDecoration: 'none',
            }}
            onClick={() =>
              onMessage(`Calling ${contact.role} (${contact.phone} · fictional demo contact).`)
            }
          >
            <Icon name="shield" />
            <span>Call {contact.role.toLowerCase()} (Demo)</span>
          </a>
        </div>}

        <div className="panel">
          <h2>Update progress</h2>
          {!nextOptions.length ? <p className="small mute">Resolved complaints can only be reopened by the student.</p> : <form onSubmit={handleUpdate}>
            <label htmlFor="guard-cmp-status">Status</label>
            <select
              id="guard-cmp-status"
              value={draftStatus}
              onChange={e => setDraftStatus(e.target.value as ComplaintStatus)}
            >
              {nextOptions.map(st => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            <label htmlFor="guard-cmp-public">Student-visible update (optional)</label>
            <textarea
              id="guard-cmp-public"
              maxLength={500}
              value={draftStudentUpdate}
              onChange={e => setDraftStudentUpdate(e.target.value)}
              placeholder="Visible to the student, e.g. Plumber scheduled for 10 AM"
            />

            <label htmlFor="guard-cmp-private">Private security note (guards only)</label>
            <textarea
              id="guard-cmp-private"
              maxLength={1000}
              value={draftPrivateNote}
              onChange={e => setDraftPrivateNote(e.target.value)}
              placeholder="Internal handoff note; never shown to students"
            />

            <button className="primary block" type="submit" disabled={!dutyActive || busy}>
              Save status update
            </button>
          </form>}
          {!dutyActive && (
            <p className="status-banner" style={{ marginTop: 12 }}>
              Start duty on this phone before making changes.
            </p>
          )}
        </div>

        <button className="block" style={{ marginTop: 14 }} onClick={() => setSelectedId(null)}>
          Back to {hostelName} complaints
        </button>
      </>
    );
  }

  return (
    <>
      <div className="kicker">
        <Icon name="shield" />
        {hostelName}
      </div>
      <h1 style={{ marginTop: 12, marginBottom: 8 }}>Complaints</h1>
      <p className="mute">
        Hostel-scoped maintenance issues for {hostelName}. Open an item to update progress or call the assigned service contact.
      </p>

      <div className="stats">
        <div className="stat">
          <strong>{openCount}</strong>
          <span>Open in {hostelName}</span>
        </div>
        <div className="stat">
          <strong>{scopedItems.length}</strong>
          <span>Total complaints</span>
        </div>
      </div>

      <div className="filters">
        {(['Open', 'All', 'Resolved'] as const).map(f => (
          <button
            key={f}
            className={filter === f ? 'selected' : ''}
            onClick={() => setFilter(f)}
          >
            {f}
          </button>
        ))}
      </div>

      {error && <p className="status-banner error-banner">Connection interrupted. The list may be out of date.</p>}
      {!data ? (
        <p className="mute">Loading complaints…</p>
      ) : !visibleItems.length ? (
        <Empty
          title="No complaints in this view"
          copy="Switch filters or check back when students report an issue."
        />
      ) : (
        visibleItems.map(item => (
          <Row
            key={item.id}
            notice={item.status !== 'Resolved'}
            icon="settings"
            title={`${item.title} · Room ${item.room}`}
            sub={`${item.studentName} · ${item.category} · ${fmt(item.updatedAt)}`}
            onClick={() => openComplaint(item)}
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
