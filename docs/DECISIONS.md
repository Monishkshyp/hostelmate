# Current decisions

- Web app first; keep the React/API implementation for future mobile work.
- Reuse the existing Fastify/TypeScript and PostgreSQL schema. No hosting-platform migration now.
- Preserve approved dark/list UI references and original font scale. Refine the actual app through device testing.
- Fictional records only for the local demo: 2 hostels, 12 students, 2 shared security accounts, 2 mess accounts,
  1 admin. Supplied real college contacts remain in the original source outside this project.
- Demo gate PIN replaces fingerprint hardware. A Mac Touch ID reader is not a multi-student biometric database.
- Guard checks identity and issues the setup code; the student then completes activation at the gate.
- A shared hostel security account plus Start duty selects the active phone; no individual guard identity is claimed.
- Daily verification is separate from outpasses, formal paper-approved leave and food collection.
- Missing verification never establishes physical absence. A later return closes follow-up while preserving
  the missing morning departure in historical data.
- College-day calendar controls morning checks. Evening verification remains daily except recorded approved leave;
  departed outpasses use their own planned-return follow-up instead of ordinary evening follow-up.
- Notifications are currently in-app; real email, Google and OS push require later provider setup.
- Offline gate queuing supports an action selected shortly after online identification, with automatic syncing.
  Full disconnected identification needs a validated local hardware/cache design later.
- Keep secrets, official records and future biometric data outside source control.

- Demo outpasses use one gate PIN action to verify and record departure; no institution approval is inferred
  from creation. Trips use the planned same-day window, departure by 7:30 PM and planned return by 9 PM.
  Late returns, including next-day arrivals, are recorded and flagged. See [outpass contract](OUTPASSES.md).

- New outpasses for a date close after 7:30 PM in IST; future-date, same-day-trip booking remains allowed.
  Unused passes expire at the earlier of their planned return or departure cutoff. Exactly 7:30 PM remains
  inclusive. Already-departed passes remain returnable, including late returns. Retry IDs remain valid for
  an existing request after closure; a retry never creates a second pass.
- Outpass form validation must produce visible field messages and a summary instead of depending on native
  browser constraint popups. Preserve the original font scale, draft recovery and the approved monochrome UI.
- A new outpass's planned departure must not precede the current server time. Date/time inputs have minute
  precision: choose a future minute when the current minute has already started. Validate after the student
  lock wait; preserve idempotent retries of an already-created pass, including after its departure time.
