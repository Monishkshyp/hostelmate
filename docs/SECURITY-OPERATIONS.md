# Security operations and recovery

These controls are implemented in the security branches. They have not been merged, applied to the
running demo or deployed. Only fictional records were used in drills. A local success is not evidence
of an off-device backup, delivered alert, real email or independent review.

## Production listener and trusted proxy

`APP_ENV` defaults to `production`; local demo mode requires explicit `APP_ENV=development`. The app binds
to loopback by default in development. `DEV_MAILBOX_ENABLED=true` is a separate local-only opt-in, and the
mailbox and its CSRF capability are available only to requests whose direct socket peer is loopback. Do
not put a publicly reachable reverse proxy in front of the development mailbox.

Production requires `TRUSTED_PROXIES` at startup. Set it to the direct peer address or CIDRs (no wider than /16 for IPv4 or /48 for IPv6; wider ranges are rejected at startup) of
the reverse proxies/load balancers that connect to the app. For an ALB, use only the private subnet CIDRs
that can reach the target service, plus any explicitly required internal proxy hop. Keep target ingress
restricted to those sources. Fastify uses trusted `X-Forwarded-For` and `X-Forwarded-Proto` headers to
derive the client IP and HTTPS scheme; forwarding headers from untrusted peers are ignored. Never set a
catch-all trusted range. The production smoke test exercises a configured proxy hop and verifies both
the forwarded client IP and HTTPS cookie behavior.

Login admission is decided BEFORE any password hashing. Every attempt counts against a 300-per-10-minute
source-IP budget (3,000 on a configured college network). Bad passwords then count against a 10-failure per-(email, IP) rolling-day budget (progressive
15-second-to-30-minute locks) and a 15-failure per-email rolling-day budget (progressive 30-second-to-one-hour
locks). While either lock is active, a request is refused with 429 without verifying the password, so a
correct guess cannot slip through a lockout and a locked caller costs no password work. A browser that has
signed in successfully holds a signed, HttpOnly, SameSite=Strict, per-account "trusted device" cookie; it
bypasses the locks (the password is still required), so targeted bad-password spam cannot lock the real user
out of the phone they normally use. The cookie is invalidated by any password change, reset or
sign-out-everywhere. A user on a new device during an attack must wait for the lock to expire (at most one
hour) or use the email-code reset path. Successful logins do not clear failure history. A burst of
simultaneous guesses admitted before the first failure is recorded is bounded by the password-work queue.
The remembered cookie is bearer proof of a previous successful password sign-in, not MFA or hardware
attestation. Its value is account/credential-epoch bound, rather than unique to each device; a copied
value remains usable until the epoch changes. The browser retains it for 90 days; there is no separate
server-side age check. The IP admission quota and password-work capacity limit still apply to trusted
browsers, including users sharing a college NAT. Do not promise uninterrupted access during an attack.

### Shared college networks

Many students share one public IP on campus. `COLLEGE_NETWORKS` lists the college's **public** ranges (comma-separated; no wider than
/16 for IPv4 or /32 for IPv6; internal ranges such as 10.x are refused at startup, because the server never sees them). Per IP and
ten minutes:

| | Any other network | College network |
| --- | --- | --- |
| Code requests | 60 | 1,500 |
| Code checks | 200 | 3,000 |
| Logins | 300 | 3,000 |

Unset means nobody gets the higher limits. An IPv6 /64 counts as one source, so if the campus Wi-Fi has IPv6, list its IPv6 range too:
otherwise a whole Wi-Fi network shares the ordinary limit. Accepted trade-off: someone on campus can try one common password against
up to ten times more accounts than before; per-email limits and locks are unchanged. The code-request limit is applied before the
roster lookup, so it does not reveal who is approved. List only networks the college controls, never a mobile operator's range.

`EMAIL_MAX_PER_SECOND` (1–50, default 1) sets how fast queued emails start. Read the account's maximum send rate in the SES console and
stay at or below it, leaving room for other senders. Codes expire after ten minutes, so the rate limits how many students can sign up
at once: about 600 per ten minutes at 1 a second. On staging, set `collegeNetworks` (list) and `emailMaxPerSecond` (number) in the
protected host config; `host-install.py` writes them, and leaves the environment file unchanged when they are absent.

OTP requests are capped at 5 per email per 10 minutes and 10 per email per rolling day, in addition to
source-IP quotas. Verification is capped at 5 attempts per issued code, 30 attempts per email per 10-minute
window, and 30 per rolling day. Ten consecutive incorrect codes start a progressive lock from one minute
to 30 minutes; successful verification clears the consecutive-failure state. Password reset sends a
notification through the configured email provider. Repeated invalid OTP checks are aggregated and trigger
the administrator's OTP-failure alert threshold; there is no external pager configured.

Gate identification requires the six-digit PIN plus the student's current room or roll number. Failures are
counted twice: per (gate, room/roll) with a progressive lock after five consecutive wrong entries (one minute
doubling to 30 minutes, reset by a correct identification), and per gate with a hard 60-failure daily ceiling
measured from the first failure. Temporary kiosk locks also escalate from five minutes to one hour;
expiry of a temporary lock does not clear the daily ceiling. A locked identifier or gate refuses even a
correct PIN, which is what bounds guessing; typos by one student therefore do not take the gate offline. The
on-duty guard of the same hostel can clear a gate's lockouts (and optionally one room/roll) with
`POST /api/security/gates/:id/unlock`; it is audited as `gate.lockout_cleared`. Room and roll numbers are
low-secrecy knowledge, so this is a second knowledge factor, NOT multi-factor authentication: it does not
stop a friend who knows your PIN and room from marking you in. A possession factor (QR/NFC) or hardware is
required for that. Provide an in-person staff fallback and monitor gate alerts.
In the guard app, open Services → Unlock gate, select the gate, and optionally enter the exact room or
roll number used at the gate. Only the current duty phone can submit. Leaving it blank clears gate-wide
limits (including the daily ceiling); entering it also clears that identifier's lock. Room and roll
aliases are separate counters, rather than a single student-wide lock.

SSE closes at shutdown and is capped at three streams per session, six per account and 1,000 per process.
Its event bus is in process: run one application instance until cross-instance pub/sub (for example,
PostgreSQL LISTEN/NOTIFY) is implemented and tested. Do not scale the web service horizontally while
expecting live updates to cross instances. Migration 011 (applied by the owner/migration role, like all
migrations) allows the encrypted `notice` outbox kind used for the password-changed email; deploy it before
the application version that sends that email.

## Deployment requirements and known limits

- Set `APP_ENV=production` explicitly on the host, and `TRUSTED_PROXIES` to the actual ALB subnet CIDRs.
- Apply migration `011_notification_mail.sql` using the owner/migration role before starting this app
  version. Keep the restricted runtime role for application traffic; never grant it migration rights.
- Run one API instance and Node >=24.7 (the repository currently supports Node 24).
- PIN plus room/roll is two knowledge factors, not MFA. Physical-device UI behavior has not been retested
  for the new unlock control.
- OTP daily caps can delay one person's email-code sign-in, including recovery during an attack.
- Real ALB/CloudFront forwarding, SES delivery/inbox receipt, and production database TLS remain untested.
  Local proxy tests, mocked queue delivery, and CI's disposable PostgreSQL TLS handshake cover only those
  fixtures; they do not verify the production host or sending account.
- Mess announcement limits, an approved-leave date cap, breached-password checking, HSTS/CSP tightening,
  and a Dockerfile pinned to Node 24 remain follow-ups after the 16 December demo.

## Separate the credentials

| Credential | Storage and purpose |
| --- | --- |
| APP_SECRET | Protected host secret/password manager; stable across restarts; never in Git or browser |
| Database runtime login | Restricted DML role, verified TLS; cannot migrate or rewrite history |
| Migration/restore login | Separate operator access; unavailable to the running web process |
| Backup encryption key | Separate random 32-byte file, owner-only mode 0600; second offline/password-manager copy |
| Administrator recovery codes | Private password manager/offline copy; each is single-use |
| Gate pairing key | Only paired browser/operator setup; revoke/rotate through fresh administrator MFA |
| SES access | Host IAM role/default credential chain, SendEmail scoped to the verified sending identity |

Losing the backup key makes encrypted archives unrecoverable. Losing APP_SECRET makes database HMAC
credentials and encrypted MFA/mail unusable. A PostgreSQL dump does not contain APP_SECRET, database
roles, host configuration or gate-browser queues. Back up those recovery dependencies separately.
Local archives include dev-secret and kiosk-keys.json when present, so protect them even though encrypted.
Do not use the backup key as APP_SECRET. Keep the decryption key away from the archive's storage account.

## Create and verify encrypted backups

Use Node 24.7+ and the locked dependencies from this repository. From the project root:

```sh
ops_dir="$HOME/Library/Application Support/HostelMate/operations"
mkdir -p "$ops_dir"
chmod 700 "$ops_dir"
npm run backup -- keygen "$ops_dir/backup-encryption.key"
export BACKUP_KEY_FILE="$ops_dir/backup-encryption.key"
```

Key generation is exclusive and refuses to overwrite a file. Save another copy in a separate trusted
place before relying on it. Never paste its contents into chat, issues, CI or shell arguments.

For **local PGlite**, stop the owning server first. Substitute the actual stopped data directory:

```sh
npm run backup -- local /private/path/to/stopped-data "$ops_dir/demo.hmbak"
npm run backup -- restore-local "$ops_dir/demo.hmbak" /private/path/to/NEW-restored-data
```

The backup takes the same ownership lock used by the app, refuses an existing/uncertain owner and
copies only pgdata, dev-secret and kiosk-keys.json. It rejects links/special files. Do not delete a live
lock to force a backup. After a crash, resolve/reclaim the stale owner through the normal database start
procedure, stop it cleanly, then retry. Never copy an open PGlite directory.

Archives up to 4 GiB stream into AES-256-GCM ciphertext with a random nonce and authenticated format/time metadata.
The final output is published exclusively after the complete source succeeds, with mode 0600. Existing
archives are never overwritten. Output must be outside the local source data directory; larger datasets
require a reviewed backup/restore capacity increase before exceeding this limit. A crash may leave an encrypted .partial-* file; it is not a verified backup.
Restore authenticates the complete archive into an owner-only temporary directory before extraction.
It rejects traversal, absolute paths, duplicate entries and links, and requires a new destination. The
temporary plaintext is removed after success/failure. The system temporary volume must be private and
encrypted by the operating system; this is not secure erasure against a disk administrator.

For **PostgreSQL**, install trusted pg_dump/pg_restore matching the server major version. Use a dedicated
backup reader granted CONNECT, schema USAGE and SELECT on the required tables/sequences; review new
tables when migrations change. Use a different owner/migration login for restore. Supply credentials
through protected environment injection, not an argument/history or committed .env file:

```sh
# BACKUP_DATABASE_URL and, when needed, DB_CA_FILE come from the operator's secret store.
npm run backup -- postgres "$ops_dir/postgres.hmbak"
# Change BACKUP_DATABASE_URL to a NEW, EMPTY, ISOLATED restore database and restore-role credential.
npm run backup -- restore-postgres "$ops_dir/postgres.hmbak"
```

The CLI requires certificate-verified TLS (verify-full) and rejects URL connection overrides. pg_dump
creates a consistent custom-format snapshot while the server operates; it streams directly into
encryption. Restore verifies the full ciphertext first, checks that the destination has no user relations,
then uses one transaction with exit-on-error and no clean/drop option. Keep that new database isolated
from application traffic throughout the drill. Only restore trusted operator archives: SQL/functions
inside an authenticated database dump still execute under the restore role. Authentication proves the
archive key, not that a previously compromised source contained safe database code.

After a drill, verify student UUIDs/assignments, event counts and immutable history, password login,
administrator MFA/recovery, gate-key epochs and applicable schema migrations. Review source/target
configuration before switching traffic. Archive restored sessions/OTPs must not silently revive access
lost after the snapshot: keep the restored system isolated, revoke restored sessions/outstanding codes,
rotate gate credentials as appropriate, and reconcile newer events/queued records with staff before cutover.
Do not point users at the drill database or overwrite the original as a shortcut.

## Off-device retention and alerts — deployment work still pending

The tools do not schedule or upload anything. Before release, configure an encrypted off-device destination
with a separate access boundary/versioning, daily backups, a retention policy and a regular restore drill.
Initial planning targets: recovery point within 24 hours and recovery within one hour. These are targets,
not measured guarantees. Demonstrate them on the selected host and confirm retention/funding with the owner.
Alert on a missed backup, failed restore drill and approaching storage/credit limits. A local file or receipt
does not prove that an off-device copy is readable. Do not delete older raw demo backups automatically;
privately inventory, encrypt/retire them under the owner's retention decision.

Administrator Settings shows aggregate failed logins, current-hour threshold alerts and credential-mail
queue failures/delays. No raw email, IP, password, PIN, OTP, key, token or SQL is stored in security counters.
Six fixed categories are aggregated by database hour and retained seven days. Mail terminal metadata is
retained seven days, with message payload removed on completion/expiry. These counters help investigation;
they are not an external pager or tamper-proof monitoring service. A database outage can prevent recording
an event, so monitor sanitized server logs and /api/ready from outside the process as well.

Current-hour thresholds: any server error, five authentication throttles, any gate throttle, any failed
credential email or a pending email older than five minutes. Coarse hourly buckets can alert at boundaries;
measure normal shared-NAT load before tuning. No outbound alert recipient/webhook is configured. Before
release, connect an operator-owned receiver, test delivery and verify a database/provider/network outage.
Do not label an alert service active until that real delivery test passes.

## Incident and lost-administrator procedure

1. Restrict public traffic if credentials, database contents or gate keys may be compromised. Preserve
   sanitized logs and an encrypted incident snapshot. Keep untrusted input/provider diagnostics private.
2. With a working administrator, use recent password/MFA proof to revoke affected sessions and rotate/revoke
   affected gate keys. A former guard knowing the shared password can sign in again: change that password
   when access must be removed. Review pending offline gate events; do not silently erase them.
3. For a lost authenticator, sign in with the password and one unused recovery code, then replace the
   authenticator and store the new recovery codes. Email/password recovery alone cannot remove MFA.
4. If all factors/recovery codes are lost, there is no web support bypass. The database/college owner must
   independently establish ownership with a second reviewer, record the reason/approval and use a
   maintenance window. Before a narrowly scoped owner-level factor reset, snapshot data; lock the exact
   administrator account, revoke its sessions and outstanding OTPs/increment its epoch, remove only that
   account's factor/recovery rows, and append an attributed audit record in one transaction. Verify affected
   row counts and require fresh password/email plus new MFA enrolment before reopening administration.
   This is an operator procedure, with no web reset endpoint. The runtime role still needs to mutate
   authentication rows for normal flows; compromise of that database login can alter application
   authorization state and must be treated as a critical incident. Restricted SQL grants protect
   schema/server access and history, not every consequence of arbitrary database writes. No reset was
   executed or pre-approved.
5. APP_SECRET compromise/rotation is a separate maintenance migration: it binds password-independent
   HMACs, sessions, gate PINs/keys, OTPs and encrypted factors/mail. Do not replace it casually. Preserve
   the old key privately long enough for an independently reviewed re-encryption/re-enrolment and revocation
   plan; prove recovery with the new configuration before resuming. Native password hashes do not use it.

## Independent review and release gate

Give a second reviewer the stacked security PRs, SECURITY-PROGRESS.md, SECURITY-ABUSE-TESTS.md, the exact
CI commit/results, migrations 005–009 and runtime grants, plus a fictional disposable setup. Review code
and evidence, attempt the abuse cases independently, and record findings/fixes and sign-off against the
actual merged commit. This agent's implementation/tests are not independent sign-off. No real keys,
archives, contact list, database or MFA seeds belong in that handoff.

Before official records: merge reviewed changes in order, resolve migration/outpass integration, demonstrate
host HTTPS/proxy/CA/runtime-role checks, SES sender/IAM and email receipt/bounce handling, off-device
backup/restore, external alert delivery and realistic concurrency/device tests. Public hosting stays paused
until that deployment work is explicitly resumed.
