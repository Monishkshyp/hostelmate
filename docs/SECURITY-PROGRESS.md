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

Keys are purpose-separated HMACs, without raw email/IP in the counter table. A resend, another application
instance or a restart cannot reset quotas. Unknown addresses receive the same request response body and
status, without account/challenge creation. These are fixed windows, not sliding windows; boundary bursts
are possible. Response timing is not constant, particularly with an eventual external delivery adapter.
The existing login/gate limiters remain separate and in memory. Shared-NAT capacity and proxy trust still
need deployment-specific review; untrusted forwarding headers currently cannot select a new source IP.

The plaintext development verification message is deleted on resend, successful use or attempt exhaustion.
Expired messages are removed on startup, mailbox reads and every minute while the server runs. Expired
OTP hashes and quota rows are purged after one day plus the sweep interval. Backups retain their original
contents until backup retention removes them; deletion from the live database does not erase old backups.

Production has no development mailbox route and refuses OTP issuance with the development mailer (503).
There is still **no real email provider** in the server entry point. The explicit adapter interface is tested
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

## Remaining, one step at a time

4. Authorization and gate credentials: complete endpoint scope audit, administration MFA, gate-key rotation.
5. Production, proxy/database and browser controls: trusted forwarding, CSRF/CSP, TLS and least privilege.
6. Recovery, monitoring and the complete explicit abuse-test suite; independent review before official data.

Real email integration remains a deployment blocker. Outpass UI work and public deployment remain paused.
These changes do not complete the checklist or establish production readiness.
