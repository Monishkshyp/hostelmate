# Implementation status — 27 November 2026

## Working local application

The prior React/Node application and approved dashboard designs are consolidated into this project.
The original Downloads source and earlier phone previews are preserved outside this folder.

- React screens for sign-up/sign-in, student, shared hostel security, mess, admin and paired gate.
- Dark, monochrome UI; original 14px base and 34px student headline; floating four-item navigation,
  partial-drag tab selection, scroll compaction, right-swipe back within details and reduced-motion support.
- Finger-following page track: adjacent real screens stay mounted and slide continuously, including gestures
  starting on cards/buttons. Each tab retains its vertical scroll. Short paused drags cancel; deliberate flicks
  or a drag beyond 28% settle to the adjacent page. Dock dragging uses a forgiving 35% neighbour threshold.
  Detail swipe-back reveals the retained underlying page. Form inputs retain their normal editing gestures.
- Mobile viewport uses the drawable visual viewport, bounded by `innerHeight`/`innerWidth`; no forced
  large viewport height and no translucent iOS status-bar workaround. Manifest and public-shell service worker.
- Server allowlist, OTP expiry/attempt limits, password hashes, session cookies, role and hostel scope.
- Signup email/OTP checkpoint in session storage; verified account state resumes on the server. Passwords/OTP values are not checkpointed.
- Guard Start duty; previous phone loses write/approval access. Identity-checked guard-issued five-minute
  setup code, gate code redemption, emailed demo PIN, activation at the gate, replacement/revocation.
- PIN identification, single-action signed identification, explicit repeat confirmation, immutable gate events,
  occurrence and receipt times, idempotent client IDs and same-identification replay rejection.
- Daily college departure 8:15 AM, morning reminder 7:45 AM, staying-back reporting cutoff 8:30 AM,
  morning guard follow-up at 8:30 AM, evening reminder 7:45 PM and evening verification cutoff 8:30 PM, all IST.
- Late staying-back reports notify security but do not retrospectively satisfy departure verification.
- A return can close the current follow-up without inventing the missing morning departure. Historical morning
  status remains unverified. Follow-up notes / phone contact do not create a verification event.
- Paper-approved leave recording by active duty security; separate from the morning declaration.
- Weekday default college calendar, admin date overrides and a development-only demo clock.
- Durable notification records, account-specific read state and 10-minute snooze capped at the deadline.
  These are IN-APP notifications. Delivery while the app is closed via OS push is not implemented.
- Mess Start breakfast/lunch/dinner, duplicate warning, retry deduplication, today/yesterday history,
  hostel-specific student notification recipients. A send is confirmed only after server acknowledgement.
- Outpass creation/cancellation, gate-verified departure by 7:30 PM and return history. Returns after 9 PM
  are recorded and flagged. Active outpasses get separate overdue follow-up and do not appear as ordinary
  missing evening verifications. Guard recent activity contains outpass check-ins only.
- Generic parcel-received student notice; no parcel photo or marketplace identification.
- IndexedDB gate outbox written before transmission, automatic retry every 15 seconds, reconnect/resume retry,
  preserved IDs and captured times. A lost acknowledgement cannot create a duplicate action.
- Local database ownership lock; live streams close during shutdown so old clients reconnect.

## Offline limits

A new PIN identification or enrolment needs the server. A student already identified online has a 60-second
window to choose an action. That action can be queued and uploaded later (up to 72 hours), subject to
PIN/student/hostel validity at upload. Signed capture bounds keep delayed upload distinct from clock drift.
Permanent failures remain on the gate in Needs review; staff must resolve them. No failed upload is silently removed.
Browser storage loss, device damage or clearing site data can lose an unsynced outbox. A power failure prevents
new scans while power is absent; UPS and a supervised backup procedure are still hardware/deployment work.
Cold-launch offline caching requires HTTPS or localhost; plain LAN HTTP does not provide service-worker support.
Mess retry currently survives ordinary network failure within the open screen, not app closure; a durable mess
send queue and announcement correction workflow are still pending.

## Verified

- 36 automated tests pass: the original auth/gate tests plus deadlines, snooze, scope, leave/declarations,
  holiday rules, notices, parcel and mess deduplication, new enrolment, delayed upload, replay protection,
  stopped-database backup restoration, single-process locking and abrupt-process-exit persistence. New outpass
  coverage includes validation/scope, concurrent scans, duplicate requests, cutoffs, late/next-day returns,
  cancellation/expiry, delayed capture, chronology and three-to-four-migration upgrade.
- API and React TypeScript checks pass; Vite production bundle builds.
- Separate real HTTP smoke test passes: current guard-issued enrolment, gate actions, live SSE, retry
  deduplication, outpass departure/return and authenticated sessions/data retained across graceful server restart,
  using disposable data.
- Browser: OTP signup, password checkpoint after reload, student and security screens, guard-issued setup,
  PIN activation, gate recording during a stopped-server outage, queue survival after reload, automatic
  reconnect upload and both dashboards updating. Mess announcement reached the student inbox.
- Browser: forgiving partial tab drag; 300px and 390px effective viewports without horizontal overflow;
  original font sizing and dock position; admin access, corrected demo clock, persisted snooze and profile.
- Browser: outpass form draft recovery, native time-field submission, gate departure/return, live student
  updates and guard history. Effective 300px/390px layouts had no horizontal overflow and retained 14px base.
- The project owner confirmed the corrected React finger-swipe behaviour on a physical iPhone. Broader
  Android/physical-device coverage is still pending; browser emulation does not establish that.

- Contributor setup verified from a source-only checkout with standard Node 24: clean locked install, repository
  check, all tests, production build, HTTP/restart smoke, seed and demo account creation.
- Repository includes setup/architecture/contribution guides, issue and PR templates, and a pinned CI workflow.
- Private source remote: https://github.com/Monishkshyp/hostelmate. First GitHub-hosted Ubuntu CI run passed
  locked installation, repository hygiene, the then-current 25 tests, TypeScript/build and HTTP/restart smoke.
  Evidence: https://github.com/Monishkshyp/hostelmate/actions/runs/46040893586
- Six unassigned issues capture the remaining feature/deployment/hardware work. No collaborator invitation
  has been sent; the owner will choose whom to invite. Branch protection is not configured.

## Remaining

1. Physical card/fingerprint replacement for demo outpass PIN verification; food-collection logging.
2. Complaints, service contacts and their guard actions.
3. College source import/connection, hostel/year transfers, graduation and biometric provisioning/deletion.
4. Real email, Google sign-in, OS push notifications, durable mess queue and announcement corrections.
5. Real fingerprint/card hardware; PIN remains a shareable demo substitute.
6. Hosted PostgreSQL verification, AWS hosting, HTTPS, external backups, load tests and full security review.
7. Encrypted off-device runtime-database backups. The private GitHub remote backs up source only.

The old student-generated enrolment-code endpoints remain for compatibility with the inherited test slice;
they are not exposed by the current UI. Remove them after the new workflow replaces all old callers.
The API rate limiter and live event bus are single-process. This is a local demonstration, not a tested
1,000–2,000-user production deployment. No AWS resources were created.

## Touch capture regression — corrected 27 November

The iPhone recording showed swipes stalling while tab taps worked. The parent handler incorrectly cancelled
on a bubbling `lostpointercapture` from the touched child when capture transferred to the parent. The fix
ignores descendant capture-loss events and cancels only when the gesture's actual owner loses capture.
This applies to the page surface and dock. Regression tests replay that touch-specific capture transfer.
Desktop browser drag checks pass, and the project owner subsequently confirmed the fix on the iPhone.
Pointer-event reference: https://www.w3.org/TR/pointerevents3/#implicit-pointer-capture

## Outpass form correction — 28 November 2026

The fix/outpass-form branch fixes the reported phone form and silent-submit failures. Date/time inputs
stay within the form width, with a single-column time layout on very narrow screens. Explicit field
validation replaces invisible native constraint blocking; each invalid field has a message, and server
errors are shown beside Create outpass. Native input events update the draft immediately, including
Safari date/time edits, and keyboard viewport changes keep the focused control in its scroller.

The server rejects new same-day requests after 7:30 PM, while preserving future-date booking and
idempotent retries of an already-created pass. An unused pass becomes Expired when its departure window
closes, rather than remaining Ready for gate until 9 PM. Verified departures can still return late;
no return is blocked by the departure cutoff. No database migration is needed for this correction.

Validation: 40 tests pass, TypeScript/Vite build, repository hygiene and real HTTP/SSE/restart smoke.
Disposable in-app browser: the reported 11:35 PM input shows cutoff/field errors; a future pass creates
and cancels with history retained. At 320px and 390px, measured form/field overflow is absent. Native
calendar/time edits clear stale errors and their values survive reload. No console errors observed.
These are browser viewport checks, not a new physical-iPhone keyboard/safe-area result. Security PRs and
public hosting remain separate; this branch does not merge or deploy them.

### Past-departure validation correction

New outpasses now reject a planned departure before the current server time, even when the return is
still in the future and the 7:30 PM cutoff has not been reached. At 3:17 PM, a 3:14 PM departure returns
400 departure_past and creates no row. The form highlights Time out with the same message. The server
refreshes its business clock after acquiring the student lock, so a stale browser/request snapshot cannot
approve a departure that passed while waiting. Already-created request IDs remain retry-safe after time
passes; existing records are retained rather than silently deleted.

Validation: all 42 tests, build and HTTP/outpass/restart smoke passed. A disposable browser submitted a
3:14 PM draft using a 3:13 PM snapshot while the fixture advanced the server to 3:17 PM; the Time out
error appeared and the form remained. Changing departure to 3:18 PM created a valid pass. Future-date
booking also passes API and form tests. The local preview was restarted with the new server rules.
