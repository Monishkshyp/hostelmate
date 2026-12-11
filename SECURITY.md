# Security and data boundaries

This is a development demo. It has tested access controls and regression checks, but is not an independently
audited production system. The current development mailbox exposes demo messages by email on the local
server and is deliberately unavailable in production mode. Only fictional demo identities belong here.

## Keep out of this repository

- `.env`, service credentials, personal access tokens and private keys.
- `.local`, persistent databases, database exports, backups and kiosk pairing keys.
- Official student records, private phone lists, fingerprint/face templates and real biometric images.
- Logs or screenshots that expose student data or credentials.

The tracked `.env.example` contains placeholders only. The well-known example.com account password in the
demo guide is a fictional demo credential. Never reuse it for an official deployment.

`npm run check:repo` flags forbidden tracked paths, common token patterns and non-fictional demo-roster
emails. It is intentionally a limited hygiene check, not a complete secret detector or security audit.

## Changes needing careful review

Authentication/session changes, account/hostel permissions, enrollment or gate keys, retry/idempotency rules,
offline data, migrations and external data imports. Preserve the server-side role and hostel checks, append-only
events, occurrence/receipt timestamps and the separation of missing verification from physical absence.

Before college use, complete real email/push setup, hosted database/restore verification, HTTPS, hardware
validation, retention/access decisions and a fuller security and load review. See [STATUS](docs/STATUS.md).

## Reporting a problem

Report suspected credential exposure or a cross-student/hostel access flaw privately to the repository owner.
Use fictional reproduction data. Keep actual secrets and student details out of Issues, PR comments and logs.
If a secret is committed, restrict access and rotate that credential; deleting its current file does not remove
it from Git history. Agree on the cleanup before rewriting a collaborator's branches.

## Ordered hardening

Password storage has been upgraded to Argon2id with legacy migration. See [security progress](docs/SECURITY-PROGRESS.md)
for exact parameters, validation evidence and remaining tasks. The full release checklist is not complete.
