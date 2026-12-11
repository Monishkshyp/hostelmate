# Local demonstration

All checked-in identities are fictional. The seed contains six students in Anna Residency and six in KTM.
The development mailbox does not send real email.

## Accounts

- Students: alex@example.com, sam@example.com, isha@example.com, mira@example.com, noah@example.com,
  leo@example.com (Anna); ava@example.com, ben@example.com, cara@example.com, dev@example.com,
  emma@example.com, finn@example.com (KTM).
- Security: anna.security@example.com, ktm.security@example.com.
- Mess: anna.mess@example.com, ktm.mess@example.com.
- Admin: admin@example.com.

To demonstrate registration from scratch, seed a fresh local data directory and use Sign up, read the OTP
in the on-screen local development mailbox, and choose an app password. Closing the page after OTP verification
resumes password creation. After account creation the student visits the guard for gate setup.

For quick role testing on this existing demo, the optional helper was run while the server was stopped:

```sh
node --import tsx scripts/demo-accounts.mts
```

It creates only missing example.com accounts and never changes existing passwords. It refuses production
mode or a roster with non-example.com accounts. Newly created fixture accounts use `Demo hostel mate 2026!`.
During browser QA that same password was chosen for Alex and Anna security. This is a public demo password,
not a password for college use.

## Walkthrough

1. Student logs in with the approved email. The profile shows hostel, room and roll from the database.
2. In a separate browser profile or at `http://127.0.0.1:3000`, sign in as Anna security and tap Start duty.
   Each browser origin/profile shares its own login session; opening another tab on the same origin does not
   provide a separate role session.
3. Open Students → Alex → check identity → Issue setup code. The guard gives the five-minute code to Alex.
4. At `/gate`, paste Anna's pairing key from `.local/kiosk-keys.json` once (staff operation). Choose First-time
   setup and enter the guard's code. Check name/room and activate the PIN.
5. The student's Profile → Local demo mailbox shows the generated PIN. A real email provider replaces this
   mailbox later. Enter the PIN on the gate keypad, then choose Going to college or Return to hostel.
6. Student history and security verification status update through the backend. No phone is required at the gate.
7. Admin Settings → Demo clock simulates 7:45 AM, 8:15 AM, 8:30 AM, 7:45 PM and 8:30 PM in IST.
   Snooze persists after reload and cannot move the deadline. Restore real time afterwards.
8. Student Services → Morning declaration notifies security. After 8:30 AM it is a late explanation, not a
   verified morning departure. Signed-paper leave is recorded separately by the active guard.
9. Mess Start dinner creates a persisted notice only for students in that mess account's hostel.
   Security → Student → Notify parcel received creates the generic parcel message.

## Network drop test

Identify the student at the gate while online. Stop only this demo server, then choose an action within the
60-second identification window. The gate says Saved on this gate / sync pending. Reload at localhost to
check the public shell and IndexedDB queue. Restart the server and wait up to 15 seconds. The outbox empties
and the backend records one event. New identification is deliberately unavailable while disconnected.
Use a device/network test or separate server controls; do not clear browser storage to simulate an outage.

## Current verification log

25 automated tests and TypeScript/build checks passed on 27 November 2026. Browser QA covered registration,
checkpoint recovery, enrolment, gate queue/reload/reconnect, student/security updates, mess-to-student notices,
partial navigation drag, responsive layout, profile, admin demo time and persistent snooze.
Demo clock affects daily rules only; authentication expiry and signed gate permits always use real time.

A separate real-network check is available with `node scripts/http-smoke.mjs`. It uses disposable data
on loopback port 3111, never the active demo database, and checks SSE and graceful restart persistence.


## Transport in-charge (new)
Demo account `transport@example.com` (same fictional password). Students book a bus from Home → Bus; the in-charge page shows demand, confirms extra buses, delays or cancels, and students receive notices. See `docs/TRANSPORT.md`.
