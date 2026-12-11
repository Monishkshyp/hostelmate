# Outpass workflow and API

This module replaces the demo's personal-trip register entries. It is separate from daily college travel,
morning staying-back declarations and signed paper leave. The demo PIN stands in for physical identity
verification; no official card-reader integration or college approval service is claimed.

## Lifecycle

`created → departed → returned`, or `created → cancelled / expired`.

- Creation does not record movement. Only one unused or departed pass may be open per student.
- The form records contact number, destination, purpose, date, planned departure/return and optional
  accompanying-person name/contact. If accompanying details are supplied, provide both fields.
- Trips have same-day planned departure/return. Departure must be within the planned window and no later
  than **7:30 PM IST**, inclusive. Planned return cannot be later than **9 PM IST**.
- At the gate, identification is bound to the student's current pass. The departure button verifies and
  records the actual departure in one transaction. No second paper-register signature is needed in the demo.
- A departed pass gets its own return action. Ordinary college/hostel actions cannot close it by accident.
- A return after 8:30 PM but by 9 PM remains on time for this outpass. Any return after 9 PM, including the
  following day, is recorded and flagged; the system never refuses to record a late return.
- A planned return time that has passed produces an outpass-specific student/guard notice and follow-up.
  Departed passes remain separate from ordinary 8:30 PM verification follow-up until returned.
- A pass that was merely created never exempts the student from daily verification. An outpass return can
  close a current follow-up, but does not fabricate a missing morning college departure.
- Cancellation is allowed only before departure and retains history. Unused expired passes cannot depart;
  creating a replacement expires them transactionally. History is not deleted.

## Endpoints

All student endpoints require an authenticated student account with a completed app password. Student ID,
hostel and room come from the server assignment, never the submitted form.

| Method / path | Behaviour |
| --- | --- |
| `GET /api/student/outpasses` | `{now, items}`; this student's latest records, open passes first |
| `POST /api/student/outpasses` | Validate and create; returns `{duplicate, outpass}` |
| `POST /api/student/outpasses/:id/cancel` | Owner only; retry-safe cancellation of an unused pass |
| `GET /api/security/dashboard` | Adds hostel-scoped `outpasses` and `outpassCheckins`; recent check-ins contain outpass returns only |
| `POST /api/gate/identify` | Adds `outpass` or null and a signed, short-lived pass-bound ticket |
| `POST /api/gate/action` | Accepts `OUTPASS_DEPARTURE` / `OUTPASS_RETURN` with `outpassId`, using the existing gate protocol |

Example creation payload (fictional):

```json
{
  "clientId": "outpass_demo_request_001",
  "day": "2026-11-27",
  "timeOut": "17:00",
  "timeIn": "21:00",
  "contactPhone": "0000000000",
  "destination": "Demo town",
  "purpose": "Shopping",
  "companionName": "",
  "companionPhone": ""
}
```

Times use `HH:mm`, in IST. The frontend reads native form values and normalizes time controls that include
seconds. Form drafts and their request IDs survive reload within the browser tab's session storage; no
password, PIN or identification ticket is saved there. Closing/clearing a browser session may remove the draft.

Outpass DTOs include `id`, `studentId`, `studentName`/`roll` when joined, `hostelId`, `room`, contact/trip fields,
`plannedOut`, `plannedIn`, `status`, `createdAt`, `departedAt`, `returnedAt`, `late` and `overdue`. Timestamps are
ISO UTC. Historical hostel/room are captured at creation; assignment changes cannot move an old record.
Lists currently cap at 100 records with open passes first; pagination is required before a larger rollout.

## Transactions, retries and delayed uploads

Migration `004_outpasses.sql` adds the pass table, event reference and unique movement constraints. It leaves
existing daily events unchanged and retains the append-only event trigger. An integration test upgrades an
actual three-migration fixture and confirms its records remain intact.

Creation uses a student-scoped client ID. Retrying identical details returns the existing pass, even after its
window closes; reusing that ID with changed details is rejected. Pass creation/cancellation and gate movements
lock the student before changing pass state. A transition and its event commit together, so concurrent scans
cannot create two departures or leave a pass changed without an event.

The gate keeps its existing write-before-send IndexedDB outbox and automatic retry. An already identified
outpass action can upload later within the signed capture/upload bounds. The server revalidates the PIN,
current assignment, bound pass, state, cutoff and chronology. A delayed departure that conflicts with a later
gate movement remains for staff review rather than overwriting the current state. No new offline identity
recognition is introduced.

Signed tickets distinguish real identification/capture times from business time. Production cutoff evaluation
uses signed server time plus elapsed capture time; it cannot be backdated before identification. The development
clock can be deliberately frozen: its signed snapshot is used unchanged, avoiding future events while a demo
operator spends seconds choosing an action. Real authentication/token expiry still uses real time.

## Verification and remaining limits

Automated tests cover scope, validation, idempotency, concurrency, cutoff boundaries, late/next-day returns,
cancellation/expiry, signed delayed capture, chronology, daily exemptions and migration/backup persistence.
The real HTTP smoke also creates, departs and returns a pass and verifies it after a server restart.
Browser review covered the native time form, live student → gate → guard flow and narrow-screen layout.
Physical iPhone/Android review of the new form and hardware/card replacement are still pending.
