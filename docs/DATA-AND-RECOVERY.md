> Security stage 6 adds the encrypted backup CLI and verified restore workflow in
> [SECURITY-OPERATIONS.md](SECURITY-OPERATIONS.md). Use it for new operational backups. Older raw local
> archives described below remain private historical copies, not encrypted/off-device backups.

# Storage, source and recovery

The college roster fixture and application records are separate concepts. The eventual college database will
supply student identity and current allocations. Our database stores accounts, credentials, dated assignments,
gate events, declarations, leave records, messages and audit history. A permanent internal student UUID joins
these records; the account is not recreated because the hostel or year changes. Official sync is not built yet.

## Current locations

- Source, docs, SQL and fictional seed: this project; tracked by Git and pushed to the private
  https://github.com/Monishkshyp/hostelmate repository.
- Persistent local database: `.local/pgdata` (embedded PGlite), owned by one process at a time.
- Server HMAC secret: `.local/dev-secret`; kiosk pairing keys: `.local/kiosk-keys.json`.
  Back up the secret with the database or the HMAC-backed credentials cannot be verified after restore.
- Administrator factor secrets: encrypted in `admin_mfa`; decryption also requires APP_SECRET. Recovery
  codes are shown once to the administrator and stored only as keyed hashes. Keep saved recovery codes
  private and separate from the authenticator. A database-only restore without the master key cannot
  recover these factors. Live gate rotations return a replacement key once; older local key files may
  be stale after rotation. The database stores the current key hash/epoch, not a retrievable raw key.
- Gate's unsynced events: that gate browser's IndexedDB `hostelmate-gate-outbox`; pairing key is in that
  browser's localStorage. Raw PINs/passwords are never saved to the gate outbox.
- Auth email/OTP-step checkpoint: that browser tab's sessionStorage; actual verified stage: server database.
- Public offline app shell: service-worker cache on HTTPS/localhost. API responses are excluded.
- Original approved interactive previews: `design/previews`; their mock state is not application database data.
- Private local data archives: `../outputs/private-backups`. Source archives: `../outputs`.

Local archives are on the same Mac, so they do not protect against losing it. The private GitHub remote
provides an off-device source copy. Runtime databases, secrets, pairing keys and private backups have not
been uploaded; an encrypted off-device database backup and restore drill remain necessary before real use.

## Local database backup

Stop every server using this database before copying it. The ownership lock prevents two new instances
from opening the same local data directory. Normal shutdown closes live streams and then the database.

```sh
python3 scripts/local-server.py stop
python3 scripts/backup-local.py ../outputs/private-backups
python3 scripts/local-server.py start
```

The backup contains `pgdata`, the local development secret and kiosk keys. It excludes server logs and PIDs,
is created with owner-only permissions, and is not checked into Git. It contains credentials and must stay private.

To restore, stop the server, preserve the current `.local` in another private location, create a fresh `.local`,
and extract the archive there. Do not overwrite a running database. Run `node scripts/project.mjs migrate`,
then start the app. The automated test verifies restore into a separate directory with unchanged student IDs
and notifications; it does not overwrite the user's active database.

Never restore `pglite.lock` from an archive. A stale lock whose owner process no longer exists is reclaimed on
open. A live owner must be stopped. Runtime data and secrets are excluded from source archives and Git.

## Future online storage

`DATABASE_URL` selects a normal PostgreSQL server instead of PGlite. Deployment requires its own connection,
TLS/access configuration, database role privileges, automated backup schedule and restore drill. AWS selection
has not been reopened or replaced. No cloud resources, costs or production credentials have been provisioned.
Biometric hardware and templates are not present in this demo.
