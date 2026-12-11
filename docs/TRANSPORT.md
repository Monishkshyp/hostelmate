# College bus module

Status: **implemented and tested locally (166 tests); deployed to staging on 6 December 2026 (release `4453681`, then `64ab677` with the hostel-only drop and 20-minute cutoff); not yet checked on a physical phone.** The rules below are first proposals
from the professor's brief. Items marked **SAMPLE** are placeholders to confirm with the college.

## Who does what
- **Student** — "Bus" on the home screen. Sees today and tomorrow and reserves one seat per day. There is no destination to choose: every bus drops students at their own hostel.
- **Transport in-charge** — a new college-wide role with its own page. A "Show students from" dropdown switches between all hostels and one hostel; counts and rider lists follow it. Sees counts per bus and per hostel, the rider list
  (name, roll number, hostel, room), and keeps the final say: confirm, delay, cancel, mark left, mark arrived, change seats/minimum,
  remove a rider. Every change sends an in-app notice to the booked students.

## Buses (per day)
| Time | Kind | Starts as | Notes |
|---|---|---|---|
| 4:00 PM | Regular | Confirmed | Always runs unless the in-charge cancels |
| 5:00 PM | Extra | Waiting for demand | In-charge confirms; page shows how many more students are needed |
| 7:00 PM | Extra | Waiting for demand | Same |

Times, seats (**SAMPLE** 50) and the extra-bus minimum (**SAMPLE** 15) live in `apps/api/src/transport.ts`.
The minimum is advice to the in-charge; confirming is always a manual decision.

## Rules
1. One active seat per student per day (database-enforced).
2. Reserving, switching or cancelling is allowed until **20 minutes before departure**; after that only the in-charge can change a seat.
3. Today and tomorrow only. A full bus refuses new bookings. A cancelled, departed or arrived bus takes no bookings.
4. Booking another bus the same day moves the seat. Cancelling a bus frees all its riders to book another.
5. Status flow: waiting → confirmed → left → arrived; cancel is possible only before the bus leaves. A delay (0–180 min) can be set or cleared before it leaves.
6. The drop point is the student's current hostel (taken from their hostel assignment). Students without a hostel cannot book.
7. A new booking updates the in-charge page immediately (live event), with a 30-second refresh as a fallback.

## Notifications
In-app only (same inbox as other notices): confirmed, delayed / back on time, cancelled (with reason), left, arrived, seat removed.
No SMS or push. The Bus card on the student's home shows today's seat and status.

## Privacy
The in-charge sees names, roll numbers, hostel and room only for students who booked a bus. Changes are written to the audit log without personal details.

## Operations
- Migration `014_transport.sql` adds `bus_trips`, `bus_requests` and the `transport` role. `database/runtime-grants.sql` must be re-run so the runtime role can use the new tables.
- Demo account: `transport@example.com` (fictional). On a real deployment, add the in-charge's email with `node --import tsx apps/api/src/cli.ts approve <email> transport`; they then sign up with an emailed code.

## Not built yet
Waiting list, recurring/standing bookings, per-stop timings, SMS/push, no-show tracking, attendance of riders on the bus, integration with the college timetable.
