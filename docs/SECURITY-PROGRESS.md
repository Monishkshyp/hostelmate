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

## Remaining, one step at a time

2. OTP/recovery: atomic attempts/consumption, persistent throttling and real transport/retention.
3. Sessions and guard handover: role-specific expiry, real inactivity, revocation and controlled takeover.
4. Authorization and gate credentials: complete endpoint scope audit, administration MFA, gate-key rotation.
5. Production, proxy/database and browser controls: trusted forwarding, CSRF/CSP, TLS and least privilege.
6. Recovery, monitoring and the complete explicit abuse-test suite; independent review before official data.

Outpass UI work and public deployment remain paused. This change does not claim to complete the checklist,
fix OTP concurrency, make rate limits persistent, or establish production readiness.
