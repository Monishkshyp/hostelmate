# Complaints & Guard Service Contacts — UI Data & API Contract

**Status (backend integration):** Persistent complaints are implemented on the server (`database/migrations/012_complaints.sql`, `apps/api/src/complaints.ts`, routes in `apps/api/src/app.ts`) and the UI prototype from PR #15 now reads and writes through them. Service contacts remain fictional placeholders. See §5 for what is done and what is still limited.

## 1. Student Identity Alignment

The Student UI reads identity directly from the existing `GET /api/student/dashboard` response (`data.student`):

```json
{
  "name": "Alex Morgan",
  "roll": "DEMO0001",
  "room": "102",
  "hostel": "Anna Residency"
}
```

On submission, the backend should derive `studentId`, `hostelId`, and `room` from the authenticated session and current `student_assignments` row—never trusting client-supplied identity or hostel fields.

## 2. Data Shapes Needed by the UI

### `ComplaintItem`
| Field | Type | Visibility | Source / Rule |
| :--- | :--- | :--- | :--- |
| `id` | `string` (UUID) | Student & Security | Server-generated primary key |
| `hostelId` | `'anna' \| 'ktm' \| string` | Student & Security | Derived from student's active hostel assignment |
| `hostelName` | `string` | Student & Security | Display label (`Anna Residency`, `KTM`) |
| `room` | `string` | Student & Security | Pre-filled from student's active assignment |
| `studentId` | `string` (UUID) | Security (owner-scoped for Student) | Authenticated student UUID |
| `studentName` | `string` | Student & Security | Authenticated student name (`data.student.name`) |
| `studentRoll` | `string` | Student & Security | Authenticated student roll (`data.student.roll`) |
| `category` | `'Plumbing' \| 'Electrical' \| 'Wi-Fi / Network' \| 'Furniture / Door' \| 'Cleanliness' \| 'Other'` | Student & Security | Selected by student on submission |
| `title` | `string` (max 100 chars) | Student & Security | Short issue summary |
| `description` | `string` (max 500 chars) | Student & Security | Detailed description |
| `status` | `'Submitted' \| 'Acknowledged' \| 'Work in progress' \| 'Resolved' \| 'Reopen requested'` | Student & Security | Lifecycle status (see transition table below) |
| `createdAt` | `string` (ISO-8601) | Student & Security | Server receipt timestamp |
| `updatedAt` | `string` (ISO-8601) | Student & Security | Last status/update timestamp |
| `studentUpdate` | `string \| null` | **Student & Security** | Student-visible progress update written by active-duty security |
| `privateSecurityNote` | `string \| null` | **Security only** | Internal guard handoff note; **must be omitted from student API responses** |
| `reopenReason` | `string \| null` | Student & Security | Required explanation when student requests reopening |

### `ServiceContact` (Security Role Only)
| Field | Type | Rule |
| :--- | :--- | :--- |
| `id` | `string` | Contact identifier |
| `role` | `string` | e.g., `Plumber`, `Electrician`, `IT / Network Support` |
| `name` | `string` | Fictional demo label until approved college directory is supplied |
| `phone` | `string` | Dialable `tel:` number exposed **only** on the security dashboard |
| `categories` | `ComplaintCategory[]` | Maps complaint category to the relevant staff contact |
| `availability` | `string` | Shift/availability window |

## 3. Allowed Status Transitions

| Current Status | Allowed Next Status | Actor & Guardrail |
| :--- | :--- | :--- |
| *(new)* | `Submitted` | `student` (authenticated; own room/hostel derived on server) |
| `Submitted` | `Acknowledged`, `Work in progress`, `Resolved` | `security` + **active duty** + matching `hostelId` |
| `Acknowledged` | `Work in progress`, `Resolved` | `security` + **active duty** + matching `hostelId` |
| `Work in progress` | `Resolved` | `security` + **active duty** + matching `hostelId` |
| `Resolved` | `Reopen requested` | `student` (owner only; requires non-empty `reason`) |
| `Reopen requested` | `Acknowledged`, `Work in progress`, `Resolved` | `security` + **active duty** + matching `hostelId` |

* Guards cannot set `Reopen requested` directly; only the owning student can request reopening from `Resolved`.
* Students cannot mutate status directly except via the `/reopen` action when status is `Resolved`.

## 4. Backend Endpoints (implemented)

| Method & Path | Role & Duty Requirement | Request Body | Notes / Guardrails |
| :--- | :--- | :--- | :--- |
| `GET /api/student/complaints` | `student` | — | Returns only complaints where `student_id = auth.studentId` (newest first, up to 100); omits `privateSecurityNote` and `studentId` |
| `POST /api/student/complaints` | `student` | `{ clientId, category, title, description }` | Server derives `studentId`, `hostelId`, and `room`; idempotent via `clientId`; rejects duplicate open complaint with same category/title |
| `POST /api/student/complaints/:id/reopen` | `student` (owner only) | `{ reason }` | Allowed only when current status is `Resolved`; sets status to `Reopen requested` |
| `GET /api/security/complaints` | `security` (hostel-scoped) | — | Returns complaints strictly for `me.hostelId` (including `privateSecurityNote`) plus `serviceContacts` |
| `POST /api/security/complaints/:id/status` | `security` + **active duty** | `{ status, studentUpdate?, privateSecurityNote? }` | Enforces `me.hostelId === complaint.hostelId`, `duty.onDutyHere`, and the allowed transition table above |

### Implementation notes and decisions

- **Migration:** `012_complaints.sql`. Number 004 stays reserved for the outpass migration (PR #7). `complaints` is added to `database/runtime-grants.sql`; the runtime role gets SELECT/INSERT/UPDATE/DELETE like other application tables.
- **Identity:** `studentId`, `hostelId` and `room` are always derived from the session and the current `student_assignments` row. Any such fields in a request body are ignored.
- **Roles:** Student routes use `student` auth only. `GET /api/security/complaints` is hostel-scoped for any signed-in guard account and needs no duty. `POST …/status` additionally needs this phone to be the active duty phone, checked again inside the transaction.
- **Object access:** another student's complaint, or another hostel's complaint, returns `404` (never `403`) so existence is not revealed. Malformed ids return `400` from the global id guard.
- **Idempotency:** `clientId` (8–64 chars `[-A-Za-z0-9_]`) is unique per student. Replaying identical content returns `200` with `duplicate: true` and creates nothing; reusing the id with different content returns `409 request_conflict`. The web client reuses one id per draft and creates a new one when the draft changes.
- **Duplicate rule:** a second unresolved complaint with the same category and (case-insensitive, whitespace-normalised) title returns `409 duplicate_open`. A database partial unique index backs this up for concurrent requests. A resolved issue may be reported again.
- **Spam caps:** at most 10 unresolved complaints and 5 new complaints per hour per student (`429 complaint_limit`). A complaint can be reopened at most 3 times (`409 reopen_limit`).
- **Validation:** category from the fixed list; title 3–100, description 5–500, reopen reason 1–500, student update ≤ 500, private note ≤ 1000 characters; control characters are stripped and whitespace normalised.
- **Reopen:** only the owner, only from `Resolved`, with a reason. Repeating the same request while `Reopen requested` is a harmless `200 duplicate`; a different reason is `409`. Reopening fails with `409 duplicate_open` if an open copy of the same issue already exists.
- **Guard status route:** the target status must be a legal transition from the current status (the table in §3), so changing only a note without a status change is not allowed. Optional note fields: omitted = unchanged, empty string = clear. Concurrent identical updates apply once.
- **Live updates:** each create, reopen and status change publishes a `complaint` event scoped to the affected student and hostel (existing SSE; clients refetch through the authorised endpoints). Replays and rejected changes publish nothing.
- **Notices and audit:** a guard-visible notice is created for new and reopened complaints; the student gets a notice on each status change (student-visible text only). `audit_log` records `complaint.submitted`, `complaint.status` and `complaint.reopen_requested` without note text.

## 5. Done and remaining limits

**Done:** persistence (survives restart, tested); student submit, history, reopen; guard list, status and note updates; student ownership, hostel scope and active-duty enforcement on the server; validation; duplicate/retry protection; live updates; tests for unauthorised and cross-hostel access, off-duty writes, replays, transitions and persistence (`apps/api/test/complaints.test.ts`).

**Remaining limits (not done):**
- Service contacts are fictional constants in `apps/api/src/complaints.ts`, not a managed directory; no real college numbers.
- No per-complaint timeline: only the latest `studentUpdate` and `privateSecurityNote` are kept (the audit log records status changes but not note text).
- A guard cannot edit notes without changing status, and cannot move a complaint backwards.
- No attachments or photos, no student-side cancellation, no pagination beyond the newest 100 (student) / 200 (guard) rows, no retention/cleanup job.
- Live updates use the existing in-process event bus, so they work for a single API instance only.
- Complaint rate limits are per student, not per IP; shared-IP behaviour is separate (client-IP attribution is still under investigation).
- Browser evidence: a scripted headless Chromium run (390×844 phone viewport) against a local build passed the full student and guard flow (submit, duplicate message, guard on duty updates status and notes, student sees only the public update, resolve, reopen, student blocked from the guard API). It is not kept in the repository, and it was not run on a physical phone or on the hosted staging site.
- Transfers: a complaint keeps the hostel and room it was filed from. If a student is moved to another hostel, the old hostel's guards still handle old complaints and new-hostel guards do not see them.
- Not deployed. **Deployment order matters:** the owner/migration role must apply `012_complaints.sql` and then re-run `database/runtime-grants.sql` (the runtime role has no rights on the new table until then; `infra/aws/staging/operator.mts migrate` does both). A test (`complaints upgrade…` in `complaints.test.ts`, PostgreSQL only) proves the restricted runtime role passes the startup check and runs the whole flow after exactly that sequence.
