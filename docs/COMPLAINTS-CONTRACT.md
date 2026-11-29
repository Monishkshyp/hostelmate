# Complaints & Guard Service Contacts — UI Data & API Contract

**Branch:** `feat/complaints-ui` (Part of Issue #2 — UI prototype slice)  
**Status:** Frontend UI wired with clearly marked fictional demo data; `apps/api/src/app.ts`, auth, gate scanning, and `database/migrations/` are untouched in this PR.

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

## 4. Planned Backend Endpoints (Backend Integration PR)

| Method & Path | Role & Duty Requirement | Request Body | Notes / Guardrails |
| :--- | :--- | :--- | :--- |
| `GET /api/student/complaints` | `student` | — | Returns only complaints where `student_id = auth.studentId`; omits `privateSecurityNote` |
| `POST /api/student/complaints` | `student` | `{ clientId, category, title, description }` | Server derives `studentId`, `hostelId`, and `room`; idempotent via `clientId`; rejects duplicate open complaint with same category/title |
| `POST /api/student/complaints/:id/reopen` | `student` (owner only) | `{ reason }` | Allowed only when current status is `Resolved`; sets status to `Reopen requested` |
| `GET /api/security/complaints` | `security` (hostel-scoped) | — | Returns complaints strictly for `me.hostelId` (including `privateSecurityNote`) plus `serviceContacts` |
| `POST /api/security/complaints/:id/status` | `security` + **active duty** | `{ status, studentUpdate?, privateSecurityNote? }` | Enforces `me.hostelId === complaint.hostelId`, `duty.onDutyHere`, and the allowed transition table above |

## 5. What Is Still Mocked in This PR

- Complaint persistence uses component-local React state seeded from `apps/web/src/components/complaintsData.ts` (reloading resets demo edits).
- Service contacts use fictional `+91 90000 0100x` numbers per `AGENTS.md` / `CONTRIBUTING.md`.
- Server-side permissions, duplicate protection, SQL migrations, and `/api/stream` SSE invalidation are deferred to the backend integration PR.
