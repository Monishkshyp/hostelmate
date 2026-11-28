# Explicit abuse-test coverage

These automated checks use fictional data/disposable databases. Run `npm test`, `npm run build`,
`npm run test:http` and `npm run check:repo`. CI also checks dependency advisories, real pooled PostgreSQL,
runtime grants, a test-certificate TLS handshake and encrypted pg_dump/pg_restore. A passing check proves
the tested case at that commit; it is not a claim that the app cannot be hacked.

| Abuse attempt | Evidence |
| --- | --- |
| Malicious/oversized password, malformed stored work factor, legacy hash downgrade | passwords.test.ts; bounded native Argon2/scrypt work in hardening.test.ts |
| Guess/replay/resend OTP; concurrent verification; resend or restart to reset guesses | otp.test.ts; PG lock-wait/concurrency variants |
| Reissue OTPs repeatedly, spray requests to mailbox, or exhaust guesses across new OTPs | otp.test.ts daily request/verification caps, 5 guesses/code, 10-consecutive progressive lock and aggregate alert |
| Guess passwords through a lockout, flood password hashing, or lock the real user out with bad passwords | hardening.test.ts: admission before hashing (a correct password is refused while locked), trusted-device cookie keeps the real browser working, distributed guessing hits the account-wide lock, per-IP volume cut-off |
| Steal/revive old guard session during takeover, revoked login/OTP races | sessions.test.ts; old phone reads/writes denied; PG expiry after locks |
| Type /admin, choose role at signup, forge account/hostel fields | authorization.test.ts complete route-role inventory; mandatory MFA |
| Change object ID or use SQL-like ID to read/write another student/hostel | authorization.test.ts IDOR/assignment/allowlist cases; parameters rather than user SQL fragments |
| Bypass or replace admin factor with email; replay TOTP/recovery code | authorization.test.ts real enrolment, RFC vectors, replay, counters and recovery use |
| Forge gate key/grant, rotate key/PIN mid-request, upload duplicate identification | authorization.test.ts + flow.test.ts; key epoch/live PIN/scope checked in transaction |
| Reset PIN brute-force budget with a known valid PIN/restart/another app | hardening.test.ts persistent failure counter; successes do not reset it |
| Guess a PIN all day, lock the gate with typos, or use a known PIN without matching student context | hardening.test.ts per-(gate, identifier) and per-gate budgets, escalation, reset on success, guard unlock; flow.test.ts requires matching room or roll |
| Forge Origin/forwarded IP/HTTPS, steal/inject a CSRF cookie or reuse pre-login proof | hardening.test.ts raw HTTP boundary; apiSecurity.test.ts refresh-once/no unsafe write retry and stalled-response-body timeout |
| Omit trusted ALB proxy configuration or trust a spoofed client address | config validation requires bounded production `TRUSTED_PROXIES`; hardening.test.ts real proxy-hop forwarded-IP/HTTPS smoke |
| Hold an SSE connection past the socket timeout or open unlimited streams | sessions.test.ts holds streams beyond 15 seconds and checks headers; hardening.test.ts per-session and per-account caps |
| Reset a password in SES mode but lose its notification or require owner privileges at runtime | review2Integration.test.ts exercises full OTP recovery and notice delivery with mocked send; hardening.test.ts applies 011 as owner, rejects runtime DDL and repeats recovery through the restricted role |
| Unlock a gate from an off-duty phone, wrong hostel, or an erroneous client request | hardening.test.ts/review2Integration.test.ts duty and hostel boundaries; gateUnlock.test.ts form states, CSRF, optional identifier and server refusal |
| Run multiple API instances and assume a publish reaches every connected client | Not supported: the in-process event bus is single-instance only; deployment documentation requires one API instance until shared pub/sub is implemented |
| Oversized/malformed body; expose SQL/password/provider details in errors | hardening.test.ts sanitized 400/413/500; fixed log serializers and encrypted queue |
| Inject executable content in UI or frame the app | CSP script/object/frame restrictions tested in hardening.test.ts; React text rendering/no raw HTML sink in current source. Independent browser payload review remains required |
| Lose provider response/crash during mail delivery; resend/consume old code | hardening.test.ts encrypted payload, bounded retry, stale credential drop and lease recovery; provider acceptance can still duplicate mail after a crash |
| Use production DB owner/DDL privileges or rewrite immutable history | PG hardening.test.ts runtime grants/startup denial; audit/history mutation rejected |
| Disable TLS/override CA in URL or trust the wrong server certificate | configuration rejection + CI test-certificate PostgreSQL handshake, untrusted CA denial |
| Tamper with a backup, use a wrong key, restore unsafe links/path traversal, overwrite existing data | recovery.test.ts GCM, header/body/tag tampering, exclusive destination and archive validation |
| Restore credentials/history and actually use them | recovery.test.ts closed PGlite restore/login/MFA + CI real PostgreSQL custom dump/restore and history checks |
| Leak identities/secrets into security monitoring or read it without admin MFA | recovery.test.ts fixed aggregate schema, scoped endpoint, retention; role inventory covers other roles |
| Network loss/retry duplicates a gate action or loses its queued ID | HTTP smoke + flow/persistence tests; prior browser queue/reconnect evidence in verification.json |

Payment spoofing, price/negative quantity/coupon replay, AI prompt injection and file-upload abuse from the
reel do not correspond to implemented features in this branch. Do not mark those as tested protections.
Adding any such feature requires its own server validation, threat model and abuse cases. Outpass is a
separate paused branch; its time/form issues are not fixed by this security series.

Remaining independent/hosted checks: stored/reflected browser payloads across new collaborator features,
real host ingress and forwarding boundaries, certificate renewal, email sender/receipt/bounces, multi-device
revocation/queue reconciliation, off-device restore and rollback-after-snapshot revocations, external alert
delivery, dependency/secret scanning on the final combined branch, and load/device testing with representative
1,000–2,000-user traffic. Do not substitute a local latency sample for those checks.
