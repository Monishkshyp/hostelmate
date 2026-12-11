# Architecture and code map

## The running application

The built React app and Fastify API share one origin on port 3000. In development Vite serves the UI on
5173 and proxies API requests to 3000. The server decides identity, role, hostel scope and business rules.
The browser draws the relevant dashboard and submits actions; it cannot grant itself another role.

```text
React screens / paired gate
          |
          | same-origin HTTP + session cookie, or a gate pairing key
          v
Fastify API ── scoped live-update signal ──> browser refetches its authorised data
          |
          v
PGlite on one local computer  OR  PostgreSQL selected by DATABASE_URL
```

The official college source will later supply roster/allocation changes. It is not linked yet. The checked-in
seed is a fictional substitute, separate from app-generated gate events, notifications and accounts.

## Frontend

| Location | Responsibility |
| --- | --- |
| `src/App.tsx` | Load the session and select a role screen; `/gate` is separately paired |
| `src/api.ts` | HTTP client and scoped live-data refresh |
| `src/pages/` | Auth, Student, Security, Mess, Admin and Gate workflows |
| `src/components/Shell.tsx` | Mounted-page swipe track, tab dock, detail layer and viewport fit |
| `src/components/gesture.ts` | Snap/flick thresholds and touch capture-loss rules |
| `src/components/Inbox.tsx` | Notifications and read/snooze actions |
| `src/gateQueue.ts` | Durable IndexedDB outbox for already-identified gate actions |
| `public/sw.js` | Public app-shell caching; never caches API responses |
| `test/` | Frontend gesture regression tests |

Paths in this table are relative to `apps/web/`. Tabs stay mounted so an active drag can show two real
screens and preserve each scroll position. Ignore a child's bubbling capture-loss event during touch capture
transfer; cancelling on that event broke iPhone swipes. Text-editing controls keep normal editing gestures.

## Backend

| File in `apps/api/src/` | Responsibility |
| --- | --- |
| `server.ts` | Open/migrate DB, listen and shut down live streams/database |
| `app.ts` | Auth plumbing, authorised routes, guard duty, enrolment, gate events and live stream |
| `daily.ts` | IST calendar, declarations, deadlines, follow-up derivation and in-app reminders |
| `db.ts` | PostgreSQL/PGlite adapter, migrations and single-owner local DB lock |
| `crypto.ts` | Password hashes, HMACs, random codes and bounded password-work queue |
| `otpSecurity.ts` | Persistent OTP quotas, per-email database serialization and code retention |
| `sessionSecurity.ts` | Role/idle bounds, session validation, account locks and valid duty lookup |
| `mfa.ts` | Standard TOTP verification, encrypted factor secrets and random recovery credentials |
| `seed.ts`, `cli.ts` | Idempotent fictional roster and migration/seed commands |
| `email.ts` | Development outbox interface; mailQueue.ts adds encrypted SES jobs |
| `bus.ts` | Single-process live-update signals; clients refetch scoped endpoints |

Route groups are `/api/auth/*`, `/api/student/*`, `/api/security/*`, `/api/gate/*`, `/api/mess/*`,
`/api/admin/*`, `/api/notifications*` and `/api/stream`. Use `rg "app\\.(get|post)" apps/api/src/app.ts`
to inspect exact endpoints. A security write also requires the current active duty session. Gate actions
require a paired gate and a valid signed identification; a student's ordinary app session cannot substitute.

The current route file is a shared hotspot. Add focused changes and tests; extract coherent route modules
as features grow instead of duplicating permission logic in a second API.

## Database and offline state

- `database/migrations/001_init.sql`: students, dated hostel assignments, accounts, OTPs/sessions, duty,
  kiosks, enrolment, gate PINs, immutable gate events and audit/outbox records.
- `002_daily_loop.sql`: declarations, paper-approved leave, calendar, persisted notices/read/snooze,
  follow-up notes, demo clock and mess announcements.
- `003_gate_replay.sql`: one accepted action per signed identification.
- `005_otp_security.sql`: shared OTP quotas and per-email locks. Number 004 is reserved by the separate
  outpass branch; 005 is additive and works before or after 004 is merged.
- `006_session_security.sql`: account/OTP revocation epochs, live-session account index and shorter existing
  staff lifetimes. In-flight authentication checks the epoch; guard writes serialize with takeover.
- `007_authorization_gates.sql`: session password/email/MFA proofs, encrypted admin factors/recovery hashes,
  and gate credential epochs/revocation. Unversioned pre-migration grants are rejected after upgrade.
- `008_security_operations.sql`: persistent gate/login budgets, encrypted mail jobs and audit immutability.
- `009_security_monitoring.sql`: bounded hourly aggregate security counters.
- `010_review_findings.sql`: progressive lockout state and the OTP failure monitoring category.
- `011_notification_mail.sql`: encrypted `notice` outbox kind for security notifications such as password changed.

A stable student UUID joins history. New migrations must be additive and ordered; hostel/year changes must
not rewrite old gate events. A missing scan is not proof of absence. Record occurrence and server receipt
times separately, and preserve retry IDs across reconnects.

The local gate outbox is browser data, not the server database and not a biometric cache. It does not enable
new disconnected PIN identification. See [STATUS](STATUS.md#offline-limits) for the exact offline boundary.

## References and future areas

`design/previews/` is the approved visual reference with independent mock state. It does not call the API.
`packages/shared/` is reserved for future common contracts. `infra/` documents hosting plans; AWS resources
have not been provisioned. Current tests and code do not establish 1,000–2,000-user production readiness.

Production startup validates migrations/role privileges instead of running DDL. httpSecurity.ts owns origin/CSRF/CSP; rateSecurity.ts serializes PIN failure budgets; sealed.ts provides purpose-bound encrypted envelopes. Migration 008 adds those budgets, encrypted mail jobs and audit immutability.

Migration 009 adds bounded hourly security counters; migration 010 adds progressive lockout state and OTP failure counts. monitoring.ts records fixed aggregate categories; backup.ts and scripts/backup.mts provide authenticated backup/restore. SecurityStatus.tsx shows operational alerts in administrator Settings. No external alert/backup service is configured. The live event bus remains in-process and currently supports one API instance only.
