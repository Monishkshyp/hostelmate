# Authorization inventory — 28 November 2026

The API derives roles and object scope from the server account, allowlist and current student assignment.
Body/query role, account, student and hostel overrides cannot grant access. Removed allowlist entries,
disabled accounts, checked-out students and missing current assignments fail closed. New logins are checked
against the same eligibility as session reads. All SQL user inputs remain parameterized.

`authorization.test.ts` enumerates the routes below and rejects anonymous/unrelated-role callers. It also
checks object IDs, cross-hostel student writes, inbox receipt ownership, stale authorization after locks,
MFA bypass/replay and rotated/revoked gate grants. An unclassified new route fails the inventory test.
This covers the routes on this security branch; paused outpass PR #7 and future complaints endpoints need
matching authorization tests when integrated. This is not an independent penetration test.

All authenticated mutation groups recheck their session inside the database write transaction. Guard writes
serialize on account, hostel and student rows; gate writes on kiosk then student/PIN. Role/allocation and
key/PIN validity are checked after lock waits. Reads already authorized before revocation may finish.
Notifications are scoped to audience + student/hostel and receipts to the signed-in account.

Admin MFA is required in every environment. Bootstrap requires recent email proof and password proof;
existing factors cannot be replaced through email alone. Admin reads require a verified MFA version;
privileged writes additionally require password and MFA proof within fifteen minutes. Recovery codes are
one-time credentials, not an email bypass. No production/test-environment bypass exists in application code.
Unrelated test suites provision explicit fictional MFA fixtures; full MFA flow tests use the real endpoints.

Gate keys are bearer credentials, stored as HMACs and versioned. Rotation/revocation invalidate old keys and
all old-epoch grants immediately for new writes. New keys are returned once, with no-store, only to a recently
password/MFA-verified administrator. Credential reasons and epoch metadata, never keys, enter the audit.
The gate still stores its pairing key in localStorage; CSP/browser hardening is step 5. A stolen live key is
usable until revoked; this is not hardware attestation. PIN remains a shareable demo substitute.

## Route inventory

| Method | Route | Required authority / scope |
| --- | --- | --- |
| GET | `/api/health` | Public health metadata |
| GET | `/api/dev/mailbox` | Development/test only; private fictional demo mailbox; absent in production |
| POST | `/api/auth/otp/request` | Public authentication entry point; allowlist, attempts/quota and credential proof |
| POST | `/api/auth/otp/verify` | Public authentication entry point; allowlist, attempts/quota and credential proof |
| POST | `/api/auth/password` | Signed-in eligible account; restricted auth/setup allowed before admin MFA |
| POST | `/api/auth/login` | Public authentication entry point; allowlist, attempts/quota and credential proof |
| POST | `/api/auth/mfa/password` | Admin password account; restricted setup/challenge flow, rate limits and proof checks |
| POST | `/api/auth/mfa/enrol` | Admin password account; restricted setup/challenge flow, rate limits and proof checks |
| POST | `/api/auth/mfa/confirm` | Admin password account; restricted setup/challenge flow, rate limits and proof checks |
| POST | `/api/auth/mfa/verify` | Admin password account; restricted setup/challenge flow, rate limits and proof checks |
| POST | `/api/auth/activity` | Signed-in eligible account; restricted auth/setup allowed before admin MFA |
| POST | `/api/auth/logout` | Idempotent logout of supplied session; clear cookie; no new authority |
| POST | `/api/auth/logout-all` | Signed-in account, fresh proof; admin requires fresh password/MFA |
| GET | `/api/me` | Signed-in eligible account; restricted auth/setup allowed before admin MFA |
| GET | `/api/student/dashboard` | Student with password; own permanent student ID/current assignment |
| POST | `/api/student/enrolment-code` | Student with password; own permanent student ID/current assignment |
| POST | `/api/security/start-duty` | Security account, own hostel; mutations require active duty (except Start duty) |
| GET | `/api/security/dashboard` | Security account, own hostel; mutations require active duty (except Start duty) |
| POST | `/api/security/enrolment/redeem` | Security account, own hostel; mutations require active duty (except Start duty) |
| POST | `/api/security/enrolment/:id/authorise` | Security account, own hostel; mutations require active duty (except Start duty) |
| POST | `/api/security/enrolment/:id/cancel` | Security account, own hostel; mutations require active duty (except Start duty) |
| GET | `/api/gate/status` | Current non-revoked gate key; writes recheck epoch, PIN/student/assignment inside transaction |
| POST | `/api/gate/identify` | Current non-revoked gate key; writes recheck epoch, PIN/student/assignment inside transaction |
| POST | `/api/gate/setup/complete` | Current non-revoked gate key; writes recheck epoch, PIN/student/assignment inside transaction |
| POST | `/api/gate/action` | Current non-revoked gate key; writes recheck epoch, PIN/student/assignment inside transaction |
| POST | `/api/admin/accounts/:id/revoke-sessions` | Admin + MFA; mutations require fresh password/MFA; global college scope |
| GET | `/api/admin/overview` | Admin + MFA; mutations require fresh password/MFA; global college scope |
| POST | `/api/admin/students/:id/revoke-pin` | Admin + MFA; mutations require fresh password/MFA; global college scope |
| POST | `/api/admin/gates/:id/credential` | Admin + MFA; mutations require fresh password/MFA; global college scope |
| POST | `/api/security/students/:id/setup-code` | Security account, own hostel; mutations require active duty (except Start duty) |
| POST | `/api/gate/enrol` | Current non-revoked gate key; writes recheck epoch, PIN/student/assignment inside transaction |
| GET | `/api/notifications` | Signed-in account; audience + own student/hostel; admin MFA; snooze is student-only |
| POST | `/api/notifications/:id/read` | Signed-in account; audience + own student/hostel; admin MFA; snooze is student-only |
| POST | `/api/notifications/:id/snooze` | Signed-in account; audience + own student/hostel; admin MFA; snooze is student-only |
| POST | `/api/student/declaration` | Student with password; own permanent student ID/current assignment |
| POST | `/api/security/students/:id/followup` | Security account, own hostel; mutations require active duty (except Start duty) |
| POST | `/api/security/students/:id/approved-leave` | Security account, own hostel; mutations require active duty (except Start duty) |
| POST | `/api/admin/calendar` | Admin + MFA; mutations require fresh password/MFA; global college scope |
| POST | `/api/admin/demo-clock` | Admin + MFA; mutations require fresh password/MFA; global college scope |
| GET | `/api/mess/dashboard` | Mess with password; own hostel only |
| POST | `/api/mess/announce` | Mess with password; own hostel only |
| POST | `/api/security/students/:id/parcel` | Security account, own hostel; mutations require active duty (except Start duty) |
| GET | `/api/stream` | Signed-in eligible account + admin MFA; scoped refresh signals, periodic revalidation |

GET /api/auth/csrf is public and issues a signed session-bound browser proof; GET /api/ready is public and returns only readiness.

GET /api/admin/security requires a password-backed administrator session and current MFA; it returns only aggregate operational counts.
