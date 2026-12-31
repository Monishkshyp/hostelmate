# Security foundation — ordered progress

## 1. Password storage — implemented on security/password-storage

New and replaced passwords use Argon2id with memory 19,456 KiB, two passes, parallelism one, a random
16-byte salt and 32-byte tag. The PHC string records the policy. Node's asynchronous native implementation
is used; Node.js 24.7+ is required. There is no fallback to fast/general-purpose hashing.

Historic scrypt hashes issued by this app remain verifiable. A successful login upgrades them, preserving
the account ID. Failed login never rewrites credentials. Login locks/rechecks the account's credential
snapshot before upgrading and issuing a session, so a concurrent reset/disable can invalidate that attempt.
Unknown or malformed hash formats fail closed. Verification accepts only explicitly supported cost settings,
preventing an invalid stored value from requesting arbitrary work. Future policy changes must retain readers
for previously issued formats. No database migration or bulk password reset is needed.

Passwords are not trimmed, normalized or silently truncated. Both login and password creation enforce the
existing 200-code-unit upper bound before expensive hashing; non-string values are rejected. The existing
minimum password length remains unchanged in this step.

Validation on 28 November 2026:
- Seven targeted regression tests cover random salts, exact password handling, length bounds, malformed
  hashes, legacy compatibility, login upgrade, verified replacement/session revocation and reset/login races.
- Full accepted-main suite: 32 tests passed; TypeScript/build and HTTP/SSE/restart smoke passed.
- Independent argon2-cffi interoperability verified both directions using fictional passwords, with no new
  application dependency. Temporary Python test tooling is not part of the deployed app.
- Eight local hash+verify samples on the Mac: 41–133 ms, median 50.5 ms while other checks ran. This is not a
  hosted capacity result; measure latency/memory/concurrency on the selected host before public deployment.

References:
- https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
- https://nodejs.org/docs/latest-v24.x/api/crypto.html#cryptoargon2algorithm-parameters-callback

## 2. OTP verification — implemented on security/otp-hardening

Six-digit codes use cryptographic randomness and purpose/email-bound HMACs. Code lifetime remains ten
minutes. Issuance, resends and verification serialize on a per-email database row, across server processes.
At most five guesses are counted atomically. Success consumes the challenge and creates the account/session
in the same transaction; failures commit attempt counts. Resends invalidate older challenges and avoid
reissuing any still-unexpired code value. Expiry checks use database wall-clock time after lock waits.

Persistent, atomic fixed-window quotas apply to both approved and unknown email addresses:

| Endpoint | Per normalized email / 10 minutes | Per source IP / 10 minutes |
| --- | --- | --- |
| Request/resend | 5 | 60 |
| Verify | 30 | 200 |

Since 31 December 2026, configured college networks have higher per-IP limits and an IPv6 /64 counts as one source; see
[SECURITY-OPERATIONS](SECURITY-OPERATIONS.md#shared-college-networks).

Keys are purpose-separated HMACs, without raw email/IP in the counter table. A resend, another application
instance or a restart cannot reset quotas. Unknown addresses receive the same request response body and
status, without account/challenge creation. These are fixed windows, not sliding windows; boundary bursts
are possible. Response timing is not constant, particularly with an eventual external delivery adapter.
At this step login/gate limits were still in memory; step 5 replaces them. Shared-NAT capacity and proxy trust still
need deployment-specific review; untrusted forwarding headers currently cannot select a new source IP.

The plaintext development verification message is deleted on resend, successful use or attempt exhaustion.
Expired messages are removed on startup, mailbox reads and every minute while the server runs. Expired
OTP hashes and quota rows are purged after one day plus the sweep interval. Backups retain their original
contents until backup retention removes them; deletion from the live database does not erase old backups.

Production has no development mailbox route and refuses OTP issuance with the development mailer (503).
At this step there was no real provider in the server entry point; step 5 adds the encrypted SES adapter. The explicit adapter interface is tested
with a fictional in-memory transport; this does not establish real delivery. Before enabling recovery on a
host, implement a durable mail queue/provider with bounded retries and sanitized logs. An external send
cannot be undone by a database rollback, so the mock/DB-outbox rollback test is not a delivery guarantee.
Do not enable the development mailbox on a public host. Use a stable, protected APP_SECRET: changing it
invalidates HMAC credentials and counter keys, so ordinary restarts must preserve it.

Validation on 28 November 2026:
- Twelve focused OTP tests cover concurrency, replay, malformed/expired codes, resends, quotas, disk restart,
  account/IP throttling, retention, transaction rollback and production mailer rejection.
- Full suite: 44 tests passed locally; TypeScript/build, repository hygiene and HTTP/SSE/restart smoke passed.
- CI also runs this OTP suite against isolated PostgreSQL 17 schemas and a pooled multi-connection adapter,
  including an extra lock-wait expiry regression. Its result is recorded with the PR.

References:
- https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html
- https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html
- https://www.postgresql.org/docs/17/functions-datetime.html#FUNCTIONS-DATETIME-CURRENT

## 3. Sessions and guard handover — implemented on security/session-handover

Session validity is checked by the server against database wall-clock time, on every authorization. The
effective absolute expiry is the smaller of the stored expiry, role maximum and configured global cap.
Legacy staff sessions are shortened by additive migration 006 and remain subject to the runtime bounds.

| Role | Absolute maximum | Idle limit |
| --- | --- | --- |
| Student | 30 days | 7 days |
| Guard | 12 hours | 2 hours |
| Mess | 12 hours | 2 hours |
| Administrator | 8 hours | 15 minutes |

Only explicit activity reports and authorized guard writes refresh last_seen_at. The browser reports
foreground trusted pointer/key/touch/wheel interaction at most once a minute. Polling, page focus, SSE and
clock/calendar simulation do not renew inactivity or absolute expiry. Expired/revoked sessions cannot be
revived by an activity call. This is inactivity tracking, not proof of a human: a stolen valid token could
call the activity endpoint, but its absolute lifetime is still bounded.

The shared-hostel, one-tap Start duty flow remains. A different phone must have signed in within fifteen
minutes. Taking duty serializes on account then hostel locks, rechecks the caller after waits, revokes every
other guard session for that hostel (including standby phones), rotates the surviving token and records an
audit event. The prior phone loses read and write access. Simultaneous takeovers have one winner. Retrying
Start duty on the already-active phone does not rotate again, extend expiry or duplicate the audit record.
If a rotation commits but its response/cookie is lost, that phone must sign in again; no old-token grace
window is introduced. Already-issued gate/setup grants are not retroactively erased by session revocation.

Every existing protected guard write repeats the session/duty check inside its write transaction using
the same lock order as takeover. A request paused after its pre-handler cannot write after takeover commits.
Other endpoint groups still receive their ordinary per-request authorization; the complete endpoint and
in-flight authorization audit remains step 4. Reads already authorized before revocation may finish.

Administrator Settings now provides an account selector, required reason and Sign out all devices action.
The server requires an administrator password/session and a sign-in within fifteen minutes. Self logout-all
is also available at POST /api/auth/logout-all with the same freshness requirement. Both revoke sessions,
clear associated duty and increment an account epoch. The epoch blocks in-flight password logins and OTPs
issued before revocation from silently recreating access. Legitimate new sign-ins remain possible. This
does not change a shared password: anyone who still knows it can sign in again. Rotate that password when
access should be withdrawn; individual guard identities have deliberately not been introduced.

Password replacement rechecks its one-time authorization under the account lock, rotates the current
token, revokes other sessions/duty and invalidates older OTPs. It preserves the session's absolute deadline.
Ordinary logout clears current duty and is safe to retry. Open SSE connections revalidate before each signal
and every 25 seconds, closing on expiry/revocation or database failure. Streams still send only refresh
signals, not student data. The browser rechecks authentication after pending mutations settle so token
rotation does not make the surviving phone sign itself out, and returns expired sessions to sign-in.

Validation on 28 November 2026:
- Eighteen API tests and two foreground-activity tests pass locally, covering expiry, takeover/revocation
  races, stale requests, password reset reuse, OTP/login resurrection, streams and restart persistence.
- Full suite: 64 passed; build, repository hygiene and real HTTP/SSE/restart smoke passed.
- Browser with disposable in-memory data: administrator account selector/reason, self sign-out-everywhere,
  return to sign-in, guard Start duty, token rotation and reload retaining duty; no console errors observed.
  No new physical-phone validation is claimed.
- CI runs OTP and session suites against pooled PostgreSQL 17, with additional lock-wait expiry regressions.
  The PR records the result. This does not establish hosted capacity or a complete independent security audit.

Reference: https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html

## 4. Authorization, administrator MFA and gate credentials — implemented on security/authorization-gates

[Authorization inventory](AUTHORIZATION.md) lists all 43 registered routes and their authority/scope. Tests
enumerate the route source, reject unclassified additions and exercise anonymous and unrelated-role access.
Object-scope cases cover cross-hostel guard operations, another student's inbox IDs, forged role/hostel
fields and SQL-like identifiers. Eligible accounts must still match the server allowlist; students need an
active record/current assignment. New logins and existing sessions enforce the same eligibility.

The remaining signed-in write groups now revalidate sessions in their write transaction. Guard student
writes lock/recheck current allocation. Gate writes lock/recheck the kiosk key/epoch, student assignment
and live PIN inside the transaction. PIN revocation uses the same student serialization; a request that
was paused after initial authorization cannot commit after revocation/transfer is applied through these
controls. Guard cancellation follows the same student-before-enrolment lock order as activation. Database
operators changing state directly must still follow the documented locking protocol; arbitrary concurrent
SQL outside the application is not made safe by an HTTP pre-handler.

Administrator MFA is mandatory in every environment, with no application test/dev bypass. Password login
alone permits only restricted authentication/setup flows. Initial enrolment requires password and email
proof within fifteen minutes. Pending setup is encrypted, session-bound and expires after ten minutes.
The UI supports manual setup-key entry in a standard authenticator app. It does not use an external QR
image service. Production bootstrap still needs the real email provider; the demo mailbox remains blocked.

OTPAuth 9.6.0 implements standard six-digit SHA1 TOTP, a thirty-second period and a ±one-period drift
window. An account lock plus persisted last_counter prevents code replay, including across app instances.
Password step-up and factor attempts have separate persistent eight-attempt/ten-minute account quotas,
enrolment has five/ten minutes, and MFA requests share a 100/ten-minute source-IP ceiling. Failures commit
their counters. Privileged admin writes require both password and MFA proof within fifteen minutes.

Authenticator secrets are AES-256-GCM encrypted with randomized twelve-byte nonces and account-bound AAD.
The key is HKDF-SHA256 derived from APP_SECRET with a dedicated purpose. This protects secrets in a database
copy without the master key; losing/stealing the master key remains critical. Secret management/rotation
and encrypted off-device backup are later steps. Pending ciphertext is cleared on expiry by the existing
auth retention sweep. There is no plaintext-secret readback endpoint.

Ten random 128-bit recovery codes are displayed once after confirmation. Only purpose/account-bound HMACs
are stored; each code is consumed atomically. Email/password recovery alone does not disable or replace an
existing factor. Replacement requires fresh password and existing-factor/recovery proof, revokes other
sessions and invalidates older recovery codes/OTPs. Losing the authenticator and every recovery code can
lock out the administrator. No email-only support backdoor has been added; a documented, independently
verified break-glass/restore process remains step 6. A token refresh after verification does not extend its
absolute session lifetime. TOTP is not phishing-resistant; passkeys/security keys remain a future option.

Administrator Hostels controls rotate or revoke a gate key with a required reason and fresh password/MFA.
Keys are random bearer credentials, stored only as HMACs; raw replacement keys are returned once with
no-store and remain only in the current UI until hidden/navigation. Audit records contain reason, gate ID
and epoch, never the key. Rotation/revocation increments the epoch and invalidates old signed grants even
if uploaded with a replacement key. Seed-tool rotations also increment the epoch. A revoked gate can be
re-enabled only by issuing another key. The gate UI can pair again while preserving its IndexedDB outbox;
old-epoch queued records need staff review and are not silently discarded. Migration 007 also rejects
previously issued unversioned grants; resolve queued demo records before migrating a running gate.

Gate keys remain in localStorage and can be copied from a compromised browser until revoked. The design
does not establish hardware attestation or offline PIN identification. PIN is still a shareable demo
credential. Browser/CSP hardening, persistent gate/login throttling and hosted configuration remain step 5.

Validation on 28 November 2026:
- Seventeen new tests pass, including independent RFC 6238 vectors, encryption tampering/account binding,
  real MFA enrolment/recovery/replay, the complete route-role matrix, IDOR/hostel boundaries and key/PIN
  revocation races. Existing suites use explicit fictional MFA fixture setup only when testing other areas.
- Full suite: 81 passed locally; TypeScript/Vite, repository hygiene and real HTTP/SSE/restart smoke passed.
- Disposable browser fixture: password login shows an MFA challenge, a valid authenticator unlocks admin,
  and MFA replacement/gate-credential controls render; no console errors observed. API tests exercise actual
  enrolment and rotation. No real account/factor was changed or new physical-device result claimed.
- CI runs authentication and authorization suites with pooled PostgreSQL 17; see the PR result. Locked
  dependency installation reported zero known vulnerabilities at this check, not a permanent guarantee.

References:
- https://github.com/hectorm/otpauth
- https://www.rfc-editor.org/rfc/rfc6238
- https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html
- https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html

## 5. Production, proxy/database and browser controls — implemented on security/production-hardening

The browser obtains a signed, one-hour CSRF proof bound to its current session. Cookie/header equality,
HMAC validation, exact Origin and Fetch Metadata checks precede mutations. Session rotation requires a
new proof; the client retries only a CSRF rejection, before application effects. Gate writes use explicit
bearer keys instead of cookie authority, while retaining Origin checks. API responses are never cached.
Production uses __Host- cookies, HTTPS, a fixed PUBLIC_ORIGIN and HSTS. Only explicitly configured proxy
addresses/CIDRs are trusted; broad /0 networks are refused. Configure the actual last proxy hop/network
and prevent direct access to the application port; headers alone are not proof of a trustworthy proxy.

CSP permits self-hosted scripts and blocks plugins, framing and external connections. Inline styles remain
permitted for the approved React layout; inline scripts/eval are not. The offline public-shell cache
preserves response headers. Body size is bounded at 16 KiB, request/connection timeouts are set, password
work has four active slots and sixteen queued slots, and database pools have connection/query/lock bounds.
Unexpected errors return a generic 500/request ID. Log serializers omit raw URLs, query strings, headers,
bodies, SQL errors and provider details. Known validation/session failures retain controlled messages.

Login quotas are persistent and are enforced before password hashing: 300 attempts per source IP per ten
minutes, a 10-failure per-email/IP and a 15-failure per-email rolling-day threshold with progressive backoff, and
a trusted-device cookie that keeps the real user's usual browser working during a targeted attack. Gate PIN
identification requires the current room or roll number plus the PIN, with a per-(gate, identifier) five-failure
progressive lock, a per-gate 60-failure rolling-day budget, and an audited guard unlock. OTP requests and
verification have per-email rolling-day caps and consecutive-failure backoff; these can be used to delay a
specific person's email-code sign-in and should be tuned (a password-holder is unaffected). Quotas persist across
restarts/processes; the password concurrency cap is per process. Review follow-ups are on `fix/review2`; see
[SECURITY-OPERATIONS](SECURITY-OPERATIONS.md) for current thresholds and
[SECURITY-ABUSE-TESTS](SECURITY-ABUSE-TESTS.md) for abuse coverage.

Production requires PostgreSQL, a random stable master secret of at least 32 bytes, certificate-verified
TLS and no URL options that can override TLS settings. Startup checks migrations and rejects owner/admin
roles, broad server-file roles, schema/database creation rights and mutable-history grants. It never runs
DDL automatically. database/runtime-grants.sql prepares an existing dedicated runtime role; migrations use
a separate owner credential. Audit records now reject update/delete/truncate. Operators must still protect
owner credentials: an owner can alter triggers/grants. TLS configuration tests are not a hosted handshake.

An SES v2 adapter now writes encrypted, credential-linked delivery jobs within the OTP/PIN transaction.
No address, subject, body or code is stored plaintext in this queue. Leased jobs retry at most five times,
with bounded requests/backoff; expired/consumed/revoked credentials are dropped and terminal payloads
cleared. Completed metadata is retained seven days. A crash after provider acceptance can duplicate mail;
a concurrent revocation cannot recall an already in-flight send. Code validation remains single-use.
The development adapter remains inaccessible in production. Health exposes only liveness; readiness checks
the database and rejects a missing production mail adapter. Provider acceptance is not inbox delivery.

No AWS resources, real messages, running-demo migrations or public deployment were performed. SES needs a
verified sender, appropriate account sending access, an IAM role limited to the chosen identity, and real
delivery/bounce monitoring before release. Configure the canonical HTTPS/proxy/CA/roles on the host and
verify them there. Production checks deliberately fail closed until configured.

Validation: 87 local tests passed, TypeScript/Vite and real HTTP/SSE/restart smoke passed. Six new suites
exercise CSRF/session binding, proxy forgery, secure cookies, malformed/oversized requests, sanitized
failures, persistent login/gate budgets, bounded password work and encrypted mail retry/lease recovery.
CI passed 87 tests and 56 PostgreSQL checks, including the real runtime grants (run 46126941872). The first attempt hit a native Node/V8 JIT crash; the fresh-runner retry passed without suppressing tests.

References:
- https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html
- https://fastify.dev/docs/latest/Reference/Server/#trustproxy
- https://node-postgres.com/features/ssl
- https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/client/sesv2/command/SendEmailCommand/

## 6. Recovery, monitoring and explicit abuse coverage — implemented on security/recovery-monitoring

Encrypted backups stream through AES-256-GCM with random nonces and authenticated headers. They use a
separate owner-only 32-byte key and exclusive output publication; a failed source cannot publish a backup.
Local PGlite backup holds the existing ownership lock, refuses running/uncertain ownership and includes
only database/dev-secret/pairing-key files. Restore authenticates the entire archive before extraction,
rejects links/traversal/absolute paths/duplicates and requires a new destination. Temporary cleartext has
private permissions and is removed afterwards; operating-system disk encryption remains necessary.

PostgreSQL uses consistent custom-format pg_dump snapshots and verified archive authentication before
pg_restore. The operator CLI enforces verified TLS and an empty isolated destination, restoring in one
transaction without clean/drop. Matching trusted PostgreSQL client tools are required. Database roles,
APP_SECRET, host configuration and browser queues are separate recovery dependencies. Snapshot rollback
can resurrect historical sessions/codes: isolate the restore, revoke/reconcile access and newer events
before any cutover. The runbook documents these boundaries; no actual running-demo backup was touched.

Six fixed security-event categories are aggregated by database hour, without identities/credentials or
attacker-controlled labels, and retained seven days. Administrator Settings exposes an MFA-protected
summary, coarse current-hour alerts and failed/delayed mail counts. No external receiver or off-device
backup is configured, and the UI says so. Database outages can stop counters; external liveness/readiness,
log, backup-freshness and delivery monitoring still need host setup. The production mailbox capability is
explicit so the UI does not offer the local demo mailbox in production.

SECURITY-ABUSE-TESTS.md maps explicit attacks to tests and calls out absent payment/upload/AI features.
SECURITY-OPERATIONS.md covers encrypted backup commands, key custody, incident revocation, lost factors,
owner-only break-glass with a second reviewer, restored-access reconciliation and the review/release gate.
There is no new email-only MFA bypass and no owner-level reset was executed. This implementation is not
an independent security sign-off.

Local validation: 93 tests, TypeScript/Vite build, repository hygiene and real HTTP/SSE/restart smoke.
New drills recover stable student IDs, immutable events, usable passwords and administrator MFA; they
reject wrong keys/corruption, failed sources, unsafe archives and overwrite attempts. Browser API tests
check signed-proof refresh and refusal to blindly retry network/500 failures. CI run 46128021647 also passed 93 tests plus 63 PostgreSQL checks, including a real custom-format
dump/restore and a trusted/untrusted-certificate handshake. A disposable browser verified password login,
MFA recovery-code entry, session reload and the Settings security panel with no console errors observed.
No physical-device, real mail or hosted deployment result is claimed; final commit checks are linked in PR #13.

## Before release

Both remaining code stages are prepared for review, not deployed. Independent review, merge/integration,
real HTTPS/proxy/CA/runtime-role validation, verified SES sending/receipt/bounces, off-device backup/restore,
external alert delivery and representative capacity/device tests remain release gates. Hosting and outpass
work remain paused; official records must wait for those gates. No claim of being impossible to hack or
ready for 1,000–2,000 users is made.
