# Current decisions

- Web app first; keep the React/API implementation for future mobile work.
- Reuse the existing Fastify/TypeScript and PostgreSQL schema. No hosting-platform migration now.
- Preserve approved dark/list UI references and original font scale. Refine the actual app through device testing.
- Fictional records only for the local demo: 2 hostels, 12 students, 2 shared security accounts, 2 mess accounts,
  1 admin. Supplied real college contacts remain in the original source outside this project.
- Demo gate PIN replaces fingerprint hardware. A Mac Touch ID reader is not a multi-student biometric database.
- Guard checks identity and issues the setup code; the student then completes activation at the gate.
- A shared hostel security account plus Start duty selects the active phone; no individual guard identity is claimed.
- Taking duty on a recently signed-in phone signs out all other guard sessions for that hostel. The active
  phone can retry Start duty without extending its session. Role/idle limits and audited administrator
  revocation are enforced by the server; foreground interaction, rather than polling, records activity.
- Daily verification is separate from outpasses, formal paper-approved leave and food collection.
- Missing verification never establishes physical absence. A later return closes follow-up while preserving
  the missing morning departure in historical data.
- College-day calendar controls morning checks. Evening verification remains daily except recorded approved leave;
  active outpass exemptions will be implemented with the outpass module.
- Notifications are in-app, with opt-in phone push (Web Push, 12 Dec 2026, see PUSH.md); real email still needs SES production access.
- Offline gate queuing supports an action selected shortly after online identification, with automatic syncing.
  Full disconnected identification needs a validated local hardware/cache design later.
- Keep secrets, official records and future biometric data outside source control.
- Administration requires an authenticator after password proof in every environment. Email alone cannot
  replace an enrolled factor. Recovery codes are shown once, hashed in storage and single-use.
- Gate credentials can be rotated/revoked only by a recently password/MFA-verified administrator. Versioned
  grants and transaction-time PIN/allocation checks prevent use after revocation; old queued records need review.
- Security hardening proceeds one reviewed step at a time. OTP resends/verification use database locks
  and persistent quotas; the production server must refuse the development mailbox. Real recovery email
  delivery remains required before public hosting. See SECURITY-PROGRESS.md for limits and remaining work.

- Production uses explicit proxy CIDRs, an exact HTTPS origin, verified database TLS and a separate restricted runtime role. CSRF proofs bind to the current session. SES messages use an encrypted transactional queue; no real provider is enabled by local tests.

- Recovery uses a separate backup-encryption key and authenticated archives; restore must target a new isolated destination. Security summaries contain only fixed hourly aggregates. Off-device schedules and outbound alert delivery must be configured/tested at deployment; independent review is required before official records.

- Guard Services includes Unlock gate for the current duty phone, with an optional exact room/roll
  identifier. It clears the gate-wide daily ceiling and temporary lock; a supplied identifier also clears
  that identifier's lock. Every successful unlock is audited and requires an in-person identity check
  as the operating procedure. Server authorization remains authoritative if duty changes while the form is open.

- 29 November 2026: Keep the AWS Free plan; do not upgrade it. The public staging environment contains
  fictional test records only and uses the longest automatic RDS backup retention that this Free plan
  accepts. This is an explicit staging-only exception to the proposed seven-day retention, not a
  production security baseline. Track costs before credits with US$1/US$5 email alerts and keep a
  complete resource inventory/cleanup runbook. No merges into main are authorized.

## Outpass decisions (integrated from PRs #7/#14)

- Guard checks identity and issues the setup code; the student then completes activation at the gate.
- A shared hostel security account plus Start duty selects the active phone; no individual guard identity is claimed.
- Daily verification is separate from outpasses, formal paper-approved leave and food collection.
- Missing verification never establishes physical absence. A later return closes follow-up while preserving
  the missing morning departure in historical data.
- College-day calendar controls morning checks. Evening verification remains daily except recorded approved leave;
  departed outpasses use their own planned-return follow-up instead of ordinary evening follow-up.
- Notifications are in-app, with opt-in phone push (Web Push, 12 Dec 2026, see PUSH.md); real email still needs SES production access.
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
- 2026-11-29: The owner approved "Noir V1.1" as the new UI (supersedes the earlier monochrome/original-font-scale
  direction). Dark and light themes, Inter + Newsreader served from our own origin (/fonts, SIL OFL), Lucide-style
  icons, red used only for status. Student Home gets a verification card, quick actions (Outpass, Complaint, Staying
  back, Gate PIN) and a "Your day" timeline; a header bell opens the Inbox. Guard, Mess, Admin, Gate and login use the
  same tokens. Appearance follows the device on first use and the choice is remembered when storage is available.
  Built on branch `ui-playground`; not merged or deployed without the owner's approval. Release 2ff5936 is the fallback.

## Gate, activity and UI decisions (30 November 2026)

- "Going to college" and "Return to hostel" are each allowed once per Indian-Standard-Time day per student. The server
  enforces it (409 `already_out_today` / `already_in_today`); the lock lifts at 00:01 the next day. Outpass going out
  and coming in are separate gate actions with their own once-per-outpass transitions.
- Activity shows gate events and complaints. A complaint appears in Activity only after the guard acknowledges it;
  Home "Your day" shows its live status chip from the moment it is sent. Mess announcements stay out of both lists.
- Tapping an inbox item opens the related page (for a complaint, that complaint).
- Admin work is read-mostly: overview, search and filters first; destructive actions (revoke PIN, rotate/revoke gate key,
  sign out all devices) stay behind an explicit tap and always require a reason that goes to the audit log.
- Dropdowns, spacing and navigation labels follow one shared style across student, guard, mess and admin screens.


## Test runner and the Node 24 WebAssembly crash (15 December 2026)

- Every test command runs Node with `--no-wasm-code-gc`: `node scripts/project.mjs test|test:api|test:web`,
  `npm test -w apps/api`, and the CI step that reruns API files against PostgreSQL. Any new command that runs
  the API tests directly must pass it too. It is a V8 flag, so Node refuses it in `NODE_OPTIONS`.
- Why: Node 24 (every 24.x so far, V8 13.6.233.17) has a V8 bug in WebAssembly code garbage collection. An import
  wrapper that is already being freed can be handed out again, so V8 aborts the whole test process with
  `Check failed: jit_page.has_value()` or `Check failed: end > addr`. API tests open and close many PGlite
  (WebAssembly PostgreSQL) instances, which is the trigger. The file then counts as one failed test (186–187/188).
  Upstream: V8 fix 9b8ca54d5a; Node issues nodejs/node#66366 and #67556; backport PR nodejs/node#66376 (unmerged
  on 15 Dec 2026). Node 22 and 26 are not affected.
- The flag only stops V8 freeing unused compiled wasm code inside each short-lived test process. No test is skipped
  or changed, and test isolation is unchanged. The server, seed and backup commands do not use it.
- Remove the flag once the Node release pinned in `.nvmrc` contains the backport, after the suite passes without it
  repeatedly. Switching to another Node 24 patch release does not help until then.

## Shared campus network limits (31 December 2026)

- Higher per-IP sign-in limits apply only to the college's configured public ranges; raising them for everyone would weaken protection
  on the open internet. Per-email and per-account limits are never raised.
- The limit is the same for approved and unknown emails, because a difference would reveal who is on the roster.
- An IPv6 /64 is one source. IPv4 addresses still count individually.
- The browser repeats only sign-in and password creation, and only for `auth_busy`, which the server sends before changing anything.
