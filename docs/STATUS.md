# Implementation status

## Shared campus Wi-Fi limits — 31 December 2026

A simulated rush (fictional students, one public IP) showed the 61st sign-up code request and the 301st login in ten minutes refused,
email leaving at one a second at most, simultaneous logins refused beyond 20, and one IPv6 device escaping the per-IP limits by
changing address. Changes, in `apps/api/src/clientNetwork.ts`, `mailQueue.ts` and `apps/web/src/api.ts`:
- **College networks** (`COLLEGE_NETWORKS`, unset by default): 1,500 code requests, 3,000 code checks and 3,000 logins per IP per ten
  minutes. Every other network keeps 60 / 200 / 300. Per-email and per-account limits are the same everywhere.
- **IPv6:** a whole /64 counts as one visitor for these limits, the admin MFA limit and the per-(email, IP) login lock.
- **Email rate** (`EMAIL_MAX_PER_SECOND`, default 1 as before): must not exceed the SES account's own rate. Codes replaced by a resend
  no longer use up a sending slot.
- **Busy sign-in:** the app waits and retries up to three times on `auth_busy`, for sign-in and password creation only.

After: 100 of 100 code requests and 320 of 320 logins from one college IP, and 139 emails in 10 s at 14 a second with an instant
provider. 203 tests, build and the HTTP smoke test pass. **Not deployed.** Not tested with real SES, on the staging host or under real
load. It has no effect on the limits until the college's public ranges are set, and SES must leave its sandbox before launch.

## Security findings fixed — 23 December 2026

A CodeRabbit scan (AI-generated, 11 open: 0 critical, 0 high, 4 medium, 7 low) was checked finding by finding against the code; all 11
were real and are fixed on branch `fix/security-findings-1223`. Regression tests are in `apps/api/test/security-findings.test.ts`.
- **F-001 (DoS):** an anonymous `/api/auth/logout` woke every live stream into a database check. Only a real sign-out is announced now,
  and session events name their account, so only that account's streams re-check; overlapping re-checks on one stream are shared.
- **F-003 / F-008 (push):** push now applies the same sign-in rule as HTTP (revoked, absolute and **idle** limits, account still approved),
  when queueing and again before sending. A phone moved to another account or sign-in drops anything queued for the previous one.
  Consequence: an idle-expired guard phone stops receiving pushes until someone signs in again.
- **F-005 (gate):** the once-a-day rule now checks every movement in the day window (and the 00:00–00:01 carry-over), so a delayed
  offline upload cannot slip past a later movement. Logic moved to `apps/api/src/movementLock.ts`.
- **F-007 (outpasses):** create and cancel run inside the authenticated transaction, so a session revoked meanwhile cannot still write.
- **F-002 / F-006 / F-011 (backups, operator machine only):** the key is checked and read through one open file (no final symlink); the
  encrypted backup is written through one exclusively created descriptor and verified before and after publication; the local Python
  backup is private (0600) from its first byte and removed on failure.
- **F-010:** the source archiver never includes `DATA_DIR` or runtime files (`pgdata`, `dev-secret`, `kiosk-keys.json`).
- **F-004 / F-009:** the retired `docs/archive/inherited-smoke.sh` was removed (superseded by `scripts/http-smoke.mjs`).
Deployed to staging as `e98897d` on 27 December (PR #61). The fixes are covered by automated tests; they were not tried by hand on
staging. The backup and archiver fixes only take effect where those scripts are run.

## Quicker page swipes — 15 December 2026

After a swipe is released, pages now arrive about a quarter sooner (`apps/web/src/components/gesture.ts`):
flick 338 → 250 ms, swipe 300 → 250 ms, paused release past half 196 → 154 ms, short drag back 188 → 146 ms. A normal
flick may now pick up slightly (at most about a third above the release speed) so it can finish in 250 ms; fast flicks
still only slow down, and nothing overshoots the page. `apps/web/test/gesture.test.ts` checks these bounds (189 tests).
Deployed to staging as `70108dc` on 15 December (PR #57). Not yet tried on a physical phone.

## Test suite no longer aborts on the Node 24 WebAssembly bug — 15 December 2026

API test files sometimes died with `# Fatal error in , line 0` / `Check failed: jit_page.has_value()` (6 of 40 CI attempts
since 6 Dec), leaving 185–187/188. This was a V8 bug in every Node 24 release, triggered by the PGlite instances the API tests
open and close. Every test command now runs Node with `--no-wasm-code-gc`; no test was skipped or changed. Cause, upstream
links and when to remove the flag are in [DECISIONS](DECISIONS.md#test-runner-and-the-node-24-webassembly-crash-15-december-2026).
Checked: 10 local `node scripts/project.mjs test` runs on macOS with no V8 abort, and 11 CI runs (PR + 10 reruns on GitHub ubuntu), all green with no V8 abort. The crash never reproduced on
this Mac without the flag either (16 runs), so the evidence comes from CI and upstream reports. Separate flake, now fixed in the test:
`hardening.test.ts` "live-update streams are capped…" could get 200 instead of 429 (2 of 28 local suite runs) because it dropped
each fetch `Response`; Node cancels a garbage-collected response's body, closing a counted stream early. Forcing GC reproduced it
every time; the test now keeps the responses until it ends and passes under forced GC. Server cap logic unchanged. Not deployed.

## Faster swipe settle and direct dock taps — 15 December 2026

Owner feedback (screen recording): swipes felt slow, and tapping a dock icon slid through every page in between.
- **Dock and bell taps** now switch straight to the chosen page, like a native tab bar; only the dock pill slides. Dragging along
  the dock still scrubs through pages.
- **Release motion** is quicker but still starts at the finger's speed and never overshoots: a flick now arrives in at most
  340 ms (was 420 ms); a paused release settles in about 195 ms (was about 300 ms). Regression tests hold these limits.
Checked in a phone-sized browser on a local copy (dock tap draws no in-between pages; swipes still land). Deployed to staging as
17f7b07 on 15 December (PR #53). Not yet confirmed on a physical iPhone.

## Swipe glitch fixes — 15 December 2026

Owner still saw glitches after 49c1399. Reproduced with real touch input (Chromium, phone size) and fixed on PR #52:
- **Kick after release:** the spring pulled the page to ~2.5x the finger's speed in one frame. Release now continues at exactly the
  finger's speed and only slows down (ease-out glide; a slow release far from the page eases in from the finger's speed; spring kept
  for paused or reversed releases). The glide clock starts at the last finger sample, so the first frame after release is not a pause.
- **Slide undone by a touch:** tapping or starting a vertical scroll while a page was still sliding sent it back to the previous page
  (and a scroll could leave it frozen half-way). Such a touch now lets the slide finish where it was heading.
- **Dock label lag:** the bold label switched ~300 ms after the pill arrived; it now follows the pill.
- A second flick during a slide moves one more page; a released swipe picks its page from the real track position; rotating
  mid-slide finishes at the destination instead of reverting.
Deployed to staging as 1561f7c on 15 December. Not yet confirmed on a physical iPhone.

## Continuous page completion — 15 December 2026

Deployed as 49c1399, following the owner's Instagram reference recording. Page swipes now use one critically damped,
velocity-aware trajectory after release. The active page commits only when the slide reaches its resting position,
instead of changing React page state at release and starting a second transition. The dock marker follows the
same actual position throughout. A paused drag returns unless it crosses half a page; a deliberate flick can
complete a shorter movement. Held drags, reversals and interrupted motion remain interactive. Rotation fix retained.
Physical iPhone confirmation of the resulting feel remains pending.

## Rotation recovery and swipe response — 15 December 2026

Deployed to staging as bbd062c after the owner reported a shifted/clipped screen following phone rotation and continued swipe resistance.
Normal screen dimensions now follow CSS dynamic viewport units. A visual viewport offset is applied only while a
focused editor has a keyboard-sized height reduction. Orientation events trigger follow-up fitting after the browser settles.
Swipes engage at 5 CSS pixels, commit paused drags at 18% of a page, settle in 90–190 ms according to remaining distance,
and stop an interrupted page transition as soon as the next pointer goes down. Tiny drags and direction reversals still cancel.
Keyboard fitting, pinch zoom and existing font sizes are preserved. Physical iPhone confirmation is still required.

## Swipe responsiveness candidate — 14 December 2026

An owner-supplied iPhone recording reports sticky swiping during the hosted rehearsal. The candidate
uses one pending animation frame with the latest drag position, reuses the gesture width while painting,
and discards stale velocity after a held touch. Gesture regression tests cover resuming a flick after a hold.
Deployed to staging as aac0bef on 14 December. Public assets match the build and health checks pass.
Physical iPhone swipe verification remains pending. Keep navigation rehearsal pending.

## Phone notifications — 12 December 2026
Live on staging (cd230ac, then c0a490a; see docs/PUSH.md): opt-in Web Push for students, guards and mess; every in-app notice is
also pushed. 175/175 tests including an encrypt/decrypt round trip and VAPID signature check. **Verified on a real iPhone; Android not yet tried.**

## Current state — 30 November 2026 (showcase day)

Live staging runs release `e98897d` (`main`, PR #61: security fixes; on top of PR #57's quicker page swipes, PR #53's direct dock taps and PRs #49–#52's swipe and rotation fixes;
on top of PR #46's service worker takeover and PR #44's phone notifications; deployed 27 December 2026, see
[AWS-STAGING-RESULTS.md](AWS-STAGING-RESULTS.md)) on the AWS Free plan, on top of PR #41's hostel-only bus drop and PR #39's bus
module and phone-network 403 fix. Database migrations 001–015 are all applied. Automated tests: 194 pass. The bus module, the
phone-network fix and the swipe fixes are not yet checked on a physical phone (phone notifications were checked on an iPhone).
The sections below are a dated log; where they disagree with this section, this section wins.

Delivered since 29 November (PRs #28–#37, all merged into `chore/staging-readiness`, deployed by hand):

- **Student:** confirm-password box on sign-up; Home "Your day" shows complaint chips (Sent, blinking yellow, then
  Acknowledged in green and so on); Activity shows a complaint only after the guard acknowledges it; mess notices
  are not shown in Activity or Your day; tapping an inbox item opens the right page (including the right complaint).
- **Inbox:** category icon, colour and label per notice, Today/Yesterday day groups, filter chips, unread emphasis.
- **Gate:** "Roll number" label, Reset PIN, "Going to college" and "Return to hostel" each usable once per IST day
  (server-enforced; the API answers 409 `already_out_today` or `already_in_today`, lock lifts at 00:01 next day),
  plus "Outpass going out" and "Outpass coming in" buttons that follow the same once-a-day rule. Cancel on the
  repeat-confirmation page returns to the actions.
- **Navigation and layout:** floating dock with page labels (collapsed bar shows the current page), consistent
  spacing, restyled dropdowns everywhere, and an iPhone keyboard fix that pins the app to the visual viewport
  (confirmed on a phone by the owner).
- **Admin:** reworked into coloured icon tiles, hostel cards with progress, short Recent activity, People search and
  filters, gate cards with on-demand key management, and collapsible Settings sections. All admin API calls unchanged.
- **Repository:** prepared for public release (cloud identifiers and the live address replaced with placeholders,
  MIT licence added). `main` is unchanged and still lacks the security series and staging work.

Checked: CI on every PR, 160 automated tests, deployed files byte-identical to local builds, health and ready
endpoints, no crash restarts after install. Reviewed by the owner on a phone: dropdowns, inbox, admin screens and the keyboard fix.
Not checked: behaviour under real load, real fingerprint/card hardware, SES delivery to arbitrary recipients
(sandbox mode), mobile-data access (a 403 seen on one mobile network is unexplained; use Wi-Fi or a hotspot).

Known follow-ups (not blockers for the demo): foundation template IAM follow-up, SES recipient verification, manual
RDS snapshot, proper sender domain, closing stale stacked PRs, removing old local deploy worktrees, roster sync (#4),
hosted deployment hardening (#5) and gate hardware (#6).

## Historical log below (27 November onward)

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
- Server allowlist, OTP expiry/attempt limits, Argon2id password hashes with legacy scrypt upgrade, session cookies, role and hostel scope.
- Signup email/OTP checkpoint in session storage; verified account state resumes on the server. Passwords/OTP values are not checkpointed.
- Guard Start duty; previous phone loses read and write access. Identity-checked guard-issued five-minute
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

- 108 automated tests pass on the complete security branch: the original auth/gate tests plus password/OTP/session/authorization hardening, deadlines, snooze, scope, leave/declarations,
  holiday rules, notices, parcel and mess deduplication, new enrolment, delayed upload, replay protection,
  stopped-database backup restoration, single-process locking and abrupt-process-exit persistence.
- API and React TypeScript checks pass; Vite production bundle builds.
- Guard Services includes an on-duty-only Unlock gate form with optional room/roll and server error
  feedback. Rendering/action tests cover duty disabling and CSRF-protected requests; real API tests cover
  two-room isolation, guard scope and audited unlocking. The new control has not been tested on a physical phone.
  A subsequent in-app browser check verified off-duty disabling, duty activation, identifier and gate-wide
  success feedback, and connection failure feedback. See [browser evidence](GUARD-UNLOCK-VERIFICATION.md).
- SES-configured password recovery is tested through real OTP/reset endpoints and the encrypted queue
  with external delivery mocked. CI also exercises the owner-applied 011 upgrade and restricted runtime
  role. These fixtures do not establish live SES inbox delivery or production database TLS.
- Separate real HTTP smoke test passes: current guard-issued enrolment, gate actions, live SSE, retry
  deduplication and authenticated sessions/data retained across graceful server restart, using disposable data.
- Browser: OTP signup, password checkpoint after reload, student and security screens, guard-issued setup,
  PIN activation, gate recording during a stopped-server outage, queue survival after reload, automatic
  reconnect upload and both dashboards updating. Mess announcement reached the student inbox.
- Browser: forgiving partial tab drag; 300px and 390px effective viewports without horizontal overflow;
  original font sizing and dock position; admin access, corrected demo clock, persisted snooze and profile.
- The project owner confirmed the corrected React finger-swipe behaviour on a physical iPhone. Broader
  Android/physical-device coverage is still pending; browser emulation does not establish that.

- Contributor setup verified from a source-only checkout with standard Node 24: clean locked install, repository
  check, all tests, production build, HTTP/restart smoke, seed and demo account creation.
- Repository includes setup/architecture/contribution guides, issue and PR templates, and a pinned CI workflow.
- Private source remote: https://github.com/Monishkshyp/hostelmate. First GitHub-hosted Ubuntu CI run passed
  locked installation, repository hygiene, 25 tests, TypeScript/build and HTTP/restart smoke.
  Evidence: https://github.com/Monishkshyp/hostelmate/actions/runs/46040893586
- Six unassigned issues capture the remaining feature/deployment/hardware work. No collaborator invitation
  has been sent; the owner will choose whom to invite. Branch protection is not configured.

## Remaining

Refreshed 16 December 2026 against the code, the migrations applied on staging (001–015) and the GitHub issues. The earlier list
named outpasses, complaints and service contacts, OS push, the durable mess queue and announcement corrections as missing; those
are now built and live on staging (issues #1, #2 and #3 are closed). What is still open:

1. **Physical-phone checks.** Not yet confirmed on a real phone: the quicker swipes and direct dock taps (live since 70108dc), the bus module,
   the phone-network 403 fix and the outpass form. Phone notifications are verified on an iPhone only; Android is untried.
2. **Features not built.** Food-collection logging; Google sign-in; college source import/connection, approved roster updates,
   hostel/year transfers, graduation and biometric provisioning/deletion (issue #4). Service contacts are demo placeholders until
   the college supplies real ones, which stay outside Git.
3. **Gate hardware (issue #6).** Real fingerprint/card hardware and offline identification; the PIN remains a shareable demo
   substitute.
4. **Before real students use it (issue #5).** Production deployment is not verified. Staging runs on AWS with HTTPS and a private
   PostgreSQL database, but still needs:
   - client-IP attribution: corrected and checked from a hotspot and an AWS host on 29 November, and from home Wi-Fi over IPv4 and
     IPv6 on 16 December (all forged headers refused; see CLIENT-IP-CHECK.md); a phone on mobile data and behaviour with many
     students behind one shared campus IP are still pending;
   - email: SES is in sandbox mode, so delivery to arbitrary student inboxes and a proper sender domain are unconfirmed;
   - production-equivalent load (1,000–2,000 users) and recovery checks, and a full security review;
   - backups: staging has a one-day RDS automatic backup only; production retention and a restore drill are not designed or
     verified. The private GitHub remote backs up source only.
5. **Smaller clean-ups.** Remove the old enrolment-code endpoints (below); live event delivery is in-process and supports one API
   instance only.

The old student-generated enrolment-code endpoints remain for compatibility with the inherited test slice;
they are not exposed by the current UI. Remove them after the new workflow replaces all old callers.
Authentication, OTP and gate failure budgets are persisted in the database and shared across API processes. Live event delivery remains in-process and therefore supports one API instance only. This is a local demonstration, not a tested
1,000–2,000-user production deployment. The subsequent AWS preparation status is recorded below.

## Complaints integration — 29 November 2026

Persistent complaints replace the PR #15 prototype's local demo data: migration `012_complaints.sql`, student
submission/history/reopening, guard status and notes, and live updates through the existing event stream. The
server derives student, hostel and room from the session, scopes guards to their hostel, and requires the
active duty phone for guard writes. Duplicate and retried submissions are de-duplicated and capped. Evidence:
`apps/api/test/complaints.test.ts` (14 tests, also run against a real PostgreSQL 16) plus the existing suite.
Limits and decisions are listed in [COMPLAINTS-CONTRACT.md](COMPLAINTS-CONTRACT.md). **Not deployed:** staging
needs migration 012 applied by the migration role; the UI has not been tried on a physical phone or on staging.
Outpasses are untouched.

## Touch capture regression — corrected 27 November

The iPhone recording showed swipes stalling while tab taps worked. The parent handler incorrectly cancelled
on a bubbling `lostpointercapture` from the touched child when capture transferred to the parent. The fix
ignores descendant capture-loss events and cancels only when the gesture's actual owner loses capture.
This applies to the page surface and dock. Regression tests replay that touch-specific capture transfer.
Desktop browser drag checks pass, and the project owner subsequently confirmed the fix on the iPhone.
Pointer-event reference: https://www.w3.org/TR/pointerevents3/#implicit-pointer-capture

## Password hardening — 28 November 2026

Seven new password tests pass, including migration and reset/login races. The accepted-main suite has 32
passing tests; build and real HTTP/restart smoke pass. See [security progress](SECURITY-PROGRESS.md).
This branch starts from accepted main and excludes the paused, unmerged outpass work.

## OTP hardening — 28 November 2026

Twelve OTP tests pass locally: single use under concurrent requests, five-attempt enforcement, resend
invalidation, persistent account/IP quotas across restart, wall-clock expiry, retention and rollback.
The complete suite has 44 passing tests; build, repository hygiene and real HTTP/restart smoke pass.
CI includes a separate pooled PostgreSQL run and lock-wait regression; see the PR for its result.
Production refuses the development mailer; a real delivery adapter/queue is still required before hosting.
This step is stacked on the unmerged password PR. Sessions/guard handover are next and are not changed here.

## Session and guard handover hardening — 28 November 2026

Role-specific absolute and idle expiry now apply to new and legacy sessions. Background polling/SSE do not
keep a session active. Start duty requires a recent sign-in on a new phone, rotates its token and fully
revokes previous hostel guard sessions. Protected guard writes recheck after locks, so stale requests
cannot commit after takeover. Administrator Settings includes audited sign-out-everywhere with a reason.
Password replacement and logout clear stale duty; session epochs prevent older OTPs and racing logins
from bypassing revocation. Browser sessions return to sign-in after expiry/revocation.

Twenty new tests pass locally (18 API, two browser-activity logic tests); full suite 64, build, repository
hygiene and HTTP/restart smoke pass. Disposable browser checks verified admin self-revocation, return to
sign-in and guard token rotation/reload; no new physical iPhone compatibility result is claimed. CI also
runs pooled PostgreSQL regressions. See SECURITY-PROGRESS.md for exact limits and remaining shared-password
limitations. This PR is stacked on OTP PR #9; none of these security PRs has been merged or deployed here.

## Authorization, MFA and gate credentials — 28 November 2026

Administrator password login is restricted until authenticator verification. Initial setup requires fresh
password/email proof, with encrypted factor storage and ten single-use recovery codes. Factor replacement
requires existing-factor/recovery proof. Admin Hostels controls rotate/revoke gate keys; normal responses
and audit records never contain a private key. Gate grants carry the credential epoch and fail after rotation.
All current routes are inventoried and role-tested. Signed-in writes recheck authorization in their transaction;
gate actions recheck current key, PIN and assignment after locks. Removed allowlist/checked-out records lose access.

Seventeen new tests pass; full suite 81, build, hygiene and HTTP/restart smoke pass. Disposable browser checks
verified the MFA challenge/unlock and new controls. The PostgreSQL CI suite includes these cases. See
AUTHORIZATION.md and SECURITY-PROGRESS.md for the exact scope, upgrade/queued-record implications and
remaining limits. This step is stacked on session PR #10; public hosting and outpass work remain paused.

## Production hardening branch — 28 November 2026

Stage 5 adds signed CSRF, restrictive script CSP, exact HTTPS origin/proxy checks, certificate-verified
PostgreSQL configuration, runtime-role/migration checks, persistent login/gate limits, bounded hashing,
sanitary server errors and an encrypted SES queue. 87 local tests, build and HTTP restart smoke pass.
The branch is pending review/merge and has not changed the running app. No real sender or hosted TLS was
configured; provider/IAM/host validation remain deployment requirements. See SECURITY-PROGRESS.md.

## Recovery and monitoring branch — 28 November 2026

Stage 6 adds authenticated encrypted local/PostgreSQL backups, exclusive restores into new destinations,
restore drills that preserve password/MFA/history, aggregate security counters and an MFA-protected
Settings panel. The operations runbook and explicit abuse matrix record independent/deployment checks.
No off-device backup, external alert receiver or independent sign-off is claimed. The running demo is
untouched; all security stages are review branches. Stage 5 CI passed 87 tests plus 56 PostgreSQL checks
on a fresh-runner retry after an initial native V8 crash. See SECURITY-OPERATIONS.md for recovery commands.

## AWS staging preparation — 29 November 2026

The CLI login is verified and the owner's SES email identity is verified in ap-southeast-2. SES is still
in sandbox mode; no actual application OTP/notice inbox delivery has been demonstrated. Real contacts
remain outside source control. The AWS connector login is separate and has not been repaired by the CLI login.

The [costed staging proposal](AWS-STAGING-PLAN.md) describes an AWS-provided CloudFront URL, one API host,
a private ALB and a separate private RDS PostgreSQL database. Main is unchanged. Staging-readiness PR #18's existing Node pin
and browser-verification commit passed CI; these documentation updates require only the repository check.

## Free-plan staging deployment — 29 November 2026 (completed)

The seven-day RDS request was rejected by the AWS Free plan and the first stack rolled back. The retry uses
one-day automatic backups, the maximum AWS accepted (two days was refused). This is a staging-only exception
for fictional data; production backup policy is unchanged. No main merges are authorized.

Budget `HostelMate-Staging-Monthly-Gross-Usage` has actual-cost email alerts above US$1 and US$5 (API readback
verified; inbox receipt not verified; warnings only, not a spending stop). Templates pass cfn-lint 1.61.0 and
cfn-guard 3.4.0 with twelve negative probes. Evidence of the live checks is in the next section and in
[AWS-STAGING-RESULTS.md](AWS-STAGING-RESULTS.md); the cleanup order is in
[the staging runbook](../infra/aws/staging/README.md).

## AWS Free-plan staging is online — 29 November 2026

Public URL: https://<staging-domain>.cloudfront.net. Account remains FREE/ACTIVE; no upgrade or main merge.
Fictional records only. RDS accepts one-day automatic backups and rejects two days; this is a staging-only
recovery exception. US$1/US$5 gross-usage email budget alerts are configured and API-readback verified.
The public security/stream smoke and live DB TLS/runtime-role checks pass. SES accepted the test OTP
and the worker cleared its encrypted payload; inbox receipt and live password-change notice remain unverified.
See [full evidence and limits](AWS-STAGING-RESULTS.md) and [cleanup runbook](../infra/aws/staging/README.md).
Exact operational resource IDs and random demo credentials are saved outside Git in protected files.

## Staging release and client-IP result — 29 November 2026

After PR #19 was merged into staging-readiness PR #18, release `5d3c66736e41ce2e27630e36bad2c1476fb0d951`
was deployed to the AWS staging URL. Public health returned 200, plain HTTP was refused, and the temporary
client-IP route returned 404 when disabled. The route was briefly enabled for diagnosis: the app-derived
client address did not match three independent public-IP services on either the Mac's original network or
its iPhone hotspot; on both networks, the independent checks agreed with one another. A forged
`X-Forwarded-For` did not change the result. The probe key and temporary upload objects were removed, the
service is healthy, and the unkeyed route returns 404. Treat client-IP attribution as unresolved and do not
rely on per-IP quotas until the proxy chain is diagnosed and both network checks pass. PR #18 remains open;
nothing was merged into `main`.

## Client-IP forwarding corrected — 29 November 2026

The ALB appends a public CloudFront edge IP; the former private-only trust traversal stopped there. Staging
now forwards CloudFront-Viewer-Address, validates it in Nginx realip from ALB peers, and replaces XFF after
the origin-key/HTTPS checks. No proxy ranges were broadened. Live checks passed from the Mac hotspot and
an independent AWS-host client, including spoofed headers. Isolated actual-Nginx IPv4/IPv6 and rejection
tests passed. Home Wi-Fi recheck and shared-campus-IP load remain pending. Probe disabled/keys removed;
public health/CSRF 200, probe 404. See CLIENT-IP-CHECK.md. Main remains unchanged.

## Outpasses (integration branch `feat/outpasses-integration`)

- PRs #7/#14 merged onto the secured staging-readiness base locally; migration `004_outpasses.sql` must apply after 011 and grants must be re-applied (`outpasses` is in `runtime-grants.sql`).
- Not deployed, not applied to staging, not independently reviewed. See `docs/OUTPASSES.md`.

## Mess announcement queue (branch `feat/mess-queue`, issue #3 item)

- The mess screen saves an announcement on the phone before sending, retries it after a reload, reopening or reconnect, and
  reuses the same request id, so the server's existing duplicate check prevents a second announcement. Records expire after
  ten minutes (never sent late), are scoped to the signed-in account, and permanent errors are shown and forgotten.
- Verified: web unit tests and a headless phone-size browser run (offline send stays unconfirmed, reopening sends it once,
  further reloads do not resend, an 11-minute-old record is not sent). Not tested on a physical phone; not deployed.
- Still open in #3: announcement corrections with history, and OS push notifications.
