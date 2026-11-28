# Security operations and recovery

These controls are implemented in the security branches. They have not been merged, applied to the
running demo or deployed. Only fictional records were used in drills. A local success is not evidence
of an off-device backup, delivered alert, real email or independent review.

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
