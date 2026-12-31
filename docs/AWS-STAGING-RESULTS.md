# AWS Free-plan staging results — 29 November 2026

Public app: **https://<staging-domain>.cloudfront.net**.

This is a fictional-data staging deployment of the reviewed security branch, not a production rollout.
The AWS plan remains **FREE / ACTIVE**. No upgrade and no merge into main were performed.

## Configuration and recovery exception

- Region ap-southeast-2; CloudFront is global. One EC2 t3.small API host, Node 24.22.3, 20 GB encrypted gp3.
- Private Single-AZ RDS PostgreSQL 18.7 on db.t4g.micro with 20 GB encrypted gp3, forced TLS and deletion protection.
- **One-day automatic backup retention is staging only.** AWS accepted one day and rejected two days with
  `FreeTierRestrictionError`, establishing the maximum accepted by this Free-plan project. The original
  seven-day request failed before a database was created. Production recovery policy must be approved
  separately and must not inherit this reduced setting.
- Internal ALB, private CloudFront VPC origin and a custom zero-TTL cache policy. No public SSH or DB ingress.
  The API listens only on 127.0.0.1:3000 behind Nginx. Origin-key and HTTPS/Host checks remain enforced.
- Reused the private release bucket, log group and three secrets retained by the first rollback; no duplicates.
  The app role cannot read the RDS-managed owner secret. Migrations run locally through an SSM tunnel;
  the server connects directly to RDS and does not depend on the laptop tunnel.
- App release: `5d3c66736e41ce2e27630e36bad2c1476fb0d951`, SHA-256
  `7b32f6a48b519720eedc66faaf48bf36ff8ba117a0af81255ee6d366475f0d14`.
  This release includes the gated client-IP diagnostic endpoint from PR #19. The endpoint is currently
  disabled because its one-network check did not pass; see the client-IP result below.
  The corrected host installer is from `89ed449`; the edge's explicit cache policy is recorded at `cacf665`.
  Application auth/backend behavior was not relaxed to make hosting work.

## Budget alerts

`HostelMate-Staging-Monthly-Gross-Usage`: monthly COST budget, USD 5 limit, separate actual-cost email
alerts **above USD 1** and **above USD 5** to the approved owner address (kept out of Git). API readback
verified both thresholds and each subscriber. Credits/refunds are excluded so consumed credits are visible.
This is a warning mechanism, not a spending stop, and billing evaluation/delivery can be delayed. API
configuration does not prove inbox receipt. Normal staging usage also counts toward these thresholds.

## Live evidence

- Schema checks passed with cfn-lint 1.61.0. Project cfn-guard 3.4.0 checks and twelve negative probes pass,
  including the staging-only one-day bound, no public/unencrypted/unmanaged/unprotected database,
  no public host ingress, required IMDSv2, exact Single-AZ setting, zero caching and HTTPS-only viewers.
- Owner applied all ten migration files through 011. Runtime startup checks pass; runtime DDL is refused.
  Live DB connection negotiated TLS 1.3; incorrect CA and incorrect TLS hostname were both refused.
- Host IAM could not read the owner secret. Private proxy refused requests missing the origin key,
  requests with an HTTP signal, and wrong application Hosts; valid private requests succeeded.
- Public HTTPS shell loaded. Plain HTTP was refused at the edge. Fictional student sign-in, production
  `__Host-sid` cookie Secure/HttpOnly/Path attributes and uncached dashboard responses passed.
- Student access to the admin API was refused. Development mailbox returned 404. Cross-origin writes
  and writes without CSRF were refused. Off-duty guard unlock was refused; on-duty unlock succeeded;
  a different hostel's gate returned 404. SSE stayed open beyond 15 seconds and delivered its heartbeat.
- The hosted sign-in page rendered in the in-app browser. This is not a physical iPhone compatibility result.
- The temporary client-IP probe was enabled for two diagnostic sessions and then disabled. On both the
  Mac's original network and its iPhone hotspot, `req.ip` did not match three independent public-IP checks,
  which agreed with one another on each network. A forged `X-Forwarded-For` value did not change the result.
  This is a **failed client-IP attribution check**: the CloudFront → ALB → Nginx → app chain still needs
  diagnosis. The temporary probe key and upload objects were removed; an unkeyed public request now returns
  404. Do not rely on per-IP quotas until the mismatch is explained and the test passes from both networks.
- The real public OTP request returned 200. The SES-configured worker recorded `sent` on its first attempt
  and cleared the encrypted queue payload. This establishes SES acceptance, **not inbox delivery**.
  No OTP value was printed or saved in source. Live password-change notice delivery was not exercised.
- App, Nginx and log agent are active; the app's CloudWatch log stream contains events.

## Resource inventory and cleanup

The active stacks are `hostelmate-staging-free`, `hostelmate-staging-origin` and
`hostelmate-staging-edge-v2`. The original foundation and first edge attempts remain rollback stack
records for audit/cleanup; the first edge's resources were rolled back after AWS rejected the managed
cache-policy identifier. The replacement edge defines its own policy with all TTLs zero.

The owner has a private human-readable `staging-resources.md` and machine-readable
`staging-resource-inventory.json` outside Git, listing exact IDs/ARNs, retained resources, attached EBS,
service ENIs/security groups, RDS owner-secret ARN, snapshots and budget. Refresh with `inventory.py`
from [the runbook](../infra/aws/staging/README.md); never fetch secret values just to make an inventory.
Random fictional test passwords and gate keys also stay in protected files outside source control.

Follow the runbook's explicit cleanup order after the demo. Retained buckets/logs/secrets and database
backups need deliberate cleanup; deleting a stack record or stopping EC2 alone is insufficient.

## Limits before production

Fictional records only. One API instance and Single-AZ database; no high availability. Default CloudFront
certificate allows legacy TLS clients, and private origin hops use HTTP as documented in the staging plan.
The production-mode database TLS checks above do not verify a separate future production environment.
Shared-campus-IP load, physical-device behavior, live password-change inbox delivery, hosted backup/restore
and external security-alert delivery remain follow-ups. PIN plus room/roll remains knowledge-based, not MFA.

## Client-IP correction — 29 November 2026

The failed checks above were traced to the ALB appending a public CloudFront edge IP, outside the private
trusted ranges. The origin request policy now forwards CloudFront-Viewer-Address. Nginx validates its
IP:port using realip only from the two ALB subnets, retains origin-key/HTTPS checks, refuses missing/invalid
viewer addresses and replaces XFF with the viewer IP. TRUSTED_PROXIES was not widened.

The corrected chain passed from two independent clients: Mac on iPhone hotspot (three agreeing external
IP services) and the AWS host (its own external address). Forged XFF and CloudFront-Viewer-Address were
ignored; the Mac also forged X-Real-IP and Forwarded. Isolated actual-Nginx tests passed IPv4/IPv6 parsing,
forged XFF, absent/malformed/private addresses, origin-key and HTTPS controls. The home Wi-Fi has not been
rechecked after correction. Probe key and temporary S3 object were removed; public health/CSRF return 200
and the disabled probe returns 404. The application release remains 5d3c667; this is an edge/Nginx config fix.
Shared-campus-IP capacity/load testing remains outstanding.

## Release 6308f02 deployed to staging (29 Nov 2026, evening)

Source: the deployment assistant's final report (Claude Code on the owner's Mac, run with the owner's approval at two "go" points).
The planning session could not reach AWS and has **not independently verified** these results; the owner's phone check is still pending.

- Commit `6308f025988fac891a47ba46af93c0df19f46ba2` (`chore/staging-readiness`; CI green). Artifact SHA-256
  `96a7f5c2e154a9d3f160cf5b043afd943f42dbb7b005b1a3823449763fd46270` (48 files).
- Migrations applied by the owner role: `004_outpasses.sql` and `012_complaints.sql` only (12 of 12 now applied).
- Previous release `5d3c667` (SHA-256 `7b32f6a4…475f0d14`) remains on the server and in the bucket as the rollback.
- Live checks reported as passing: student and guard sign-in, guard Start duty, Complaints and Outpasses present (no "implementation pending"),
  complaint submit → guard status → student sees update, outpass rejects a past time and a past date, mess announcement reaches students,
  `/api/_ip-probe` and `/api/dev/mailbox` return 404, plain HTTP refused, cross-origin and CSRF-less writes refused, student blocked from admin,
  off-duty gate unlock refused, live updates stay connected (10/10 earlier smoke checks).
- Database/host: existing accounts, passwords, students and kiosk keys unchanged and no accounts created; runtime role can read/write the new tables and
  runtime DDL is still refused; TLS 1.3 with wrong CA/hostname refused; service active, 0 restarts, 127.0.0.1:3000 only; Nginx config and systemd unit
  byte-identical to before; trusted proxies, public URL and `APP_ENV=production` unchanged; CloudFront unchanged.

Deviations and leftovers:
- **No manual RDS snapshot** was taken (owner's choice); the one-day automatic backup is the only safety copy.
- The old host config and S3 `config/host.json` still say `releaseId: 97f07d1` although the live site was on `5d3c667`. They were left alone; this install
  used a new host copy at `/etc/hostelmate/staging-config-6308f02.json` that differs only in the release ID. Reconcile before the next deployment or rollback.
- Test data left on staging (fictional): one complaint "Staging check 6308f02" (Resolved) and one extra dinner announcement to the Anna hostel students.
- Private staging access file in the old Codex folder was rewritten by the migrate step; no accounts were added.
- Not tested: a valid future-date outpass, the mess queue's offline behaviour, and any physical phone or gate flow.

## Release 2ff5936 deployed to staging (29 Nov 2026, ~23:10 IST)

Source: Claude Code on the owner's Mac with the owner's `hostelmate` profile, following `DEPLOY-STAGING-6308f02.md` and the same rules.
Every item below was observed directly in that session's command output, not taken from someone else's report.

- Commit `2ff593634381a3def60db911e0aeb9b955ff0d74` (`chore/staging-readiness`, PR #26 mess corrections; CI "Repository, tests and build" success).
  Built from a clean detached worktree with Node 24.22.3: `check:repo`, `typecheck` and `build` passed; tests 150/150.
- Artifact SHA-256 `51960cb66cf251a987f39fad176b7373c49fe50cba9af8fcc8dbc2554ea015ac` (49 files; manifest commit equals the SHA above),
  uploaded as `releases/2ff5936-20261129.tar.gz` (+ `.json`) and hash-verified on the host before unpacking.
- Migration by the owner role through the SSM tunnel: `Owner migrations applied: 013_mess_corrections.sql` and no others (13 of 13 now applied).
  Runtime grants re-applied; runtime checks passed and runtime DDL refused; TLS 1.3, wrong CA and wrong hostname refused.
  0 accounts created; the private access file was byte-identical before and after (existing passwords and kiosk keys untouched).
- Host: `current` → `/opt/hostelmate/releases/2ff5936…`; service active, 0 restarts, listening only on 127.0.0.1:3000;
  `nginx.conf` and the systemd unit hashes identical to before the install. Trusted proxies, public URL, `APP_ENV=production` and CloudFront unchanged.
- **Stale release ID fixed:** S3 `config/host.json`, the local private host config and `/etc/hostelmate/staging-config.json` now carry the full
  2ff5936 SHA instead of `97f07d1`. Before use, the new host config was checked to equal `staging-config-6308f02.json` in every field except
  `releaseId`. The previous S3 version is kept (versioned bucket). The private operator config still says `97f07d1` in a field `operator.mts` does not read.
- Public checks: `/api/health` and `/api/ready` 200 `{"ok":true}` (after install and again after the mess test); `/api/_ip-probe` and
  `/api/dev/mailbox` 404; plain HTTP 403. Account plan still FREE / ACTIVE.
- Mess corrections, live (fictional Anna Residency mess account and one Anna student; 6 recipients each step):
  announce breakfast 200 → student sees "Breakfast is ready"; correct to lunch 200 → student sees "Correction: Lunch is ready"
  ("Please ignore the earlier "Breakfast is ready" notice. Lunch is being served."); withdraw that correction 200 → student sees
  "Mess notice withdrawn" ("Please ignore the earlier "Correction: Lunch is ready" notice. It was sent by mistake.").
  A second correction of the original was refused with 409 `already_corrected`. Mess history shows announce → correct → withdraw, each pointing at the previous row.

Deviations and leftovers:
- **No manual RDS snapshot** (same choice as for 6308f02); the one-day automatic backup was restorable to 17:28 UTC just before the migration.
- Test data left on staging (fictional): the breakfast announcement, its lunch correction and the withdrawal, with their notices to the six Anna students.
- Rollback targets on the host and in the bucket: `6308f02` and `5d3c667`. Rolling back the app does not require dropping the 013 columns.
- Not tested: the mess correction screens on a physical phone, the 3-hour correction-window expiry, and the guard/complaints/outpass flows (unchanged code, not re-run).

## Releases deployed on 30 November 2026

Each release was packaged from a clean copy of `chore/staging-readiness`, checked (install, repo check, typecheck,
build, tests), checked for pending migrations (read-only; 13 of 13 applied, none applied), uploaded to S3 and installed
with `host-install.py`; the release ID was updated in the three config places with the old version backed up first.
Account remained on the Free plan; no other AWS changes.

| Release | PR | What changed | Checked live |
| --- | --- | --- | --- |
| `9b9ae53` | #33 | Complaint chips, inbox navigation, activity rules, gate once-per-day (out), Reset PIN | Health/ready 200, served files match build |
| `abccacf` | #34 | Spacing, dropdown restyle, nav labels, keyboard fix, return-once-per-day, outpass gate buttons | Same; dropdown fix confirmed by owner on a phone |
| `e286d3c` | #35 | Inbox redesign, last spacing fixes | Same; confirmed by owner on a phone |
| `a89b6cb` | #36 | Admin dashboard rework | Same; 0 crash restarts, up after 84 s; owner checked admin tabs |

Previous release IDs stay in the release bucket for rollback. Not checked in any of these: behaviour under real
load or on real gate hardware.

## Release 4453681 deployed to staging (6 Dec 2026, ~10:55 IST)

Source: Claude Code on the owner's Mac with the owner's `hostelmate` profile; the owner approved each AWS or database step
separately. Every item below was observed directly in that session's command output.

- Commit `44536814f6d9016f13cf4345f7bd4df84a4aec94` (`chore/staging-readiness`, PR #39: college bus module and the
  IPv6 viewer-address fix). Node 24.22.3: tests 166/166 (0 skipped); clean worktree `npm ci`, `check:repo`, `typecheck`, `build` passed.
- Artifact SHA-256 `2404aee04bbf8fea9af4e18a41b417bcfc9097b5539f338a7fb1375d3cb34417` (58 files; manifest commit equals the SHA above),
  uploaded as `releases/4453681-20261206.tar.gz` (+ `.json`) and hash-verified on the host before unpacking.
- Preflight (read-only): plan FREE / ACTIVE; live release `a89b6cb`, 0 restarts; 13 of 13 migrations; `a89b6cb` present on the host and in the bucket.
- `test-proxy.py` was run on the app host's real Nginx 1.30.7 (temporary loopback instance, live config hash unchanged):
  **PASS** for IPv4, bracketed and unbracketed IPv6, forged XFF, missing/malformed/private viewer, origin key and HTTPS.
  It was not run on the Mac (no Nginx installed there).
- Migration by the owner role through the SSM tunnel: `Owner migrations applied: 014_transport.sql` and no others (14 of 14,
  recorded 05:22:58 UTC). Runtime grants re-applied: the runtime role has SELECT/INSERT/UPDATE/DELETE on `bus_trips` and
  `bus_requests`; runtime checks passed; runtime DDL refused; TLS 1.3; wrong CA and wrong hostname refused.
  **One fictional account was created** (`transport@example.com`, from the new demo roster); its random password is only in
  the private access file, which was backed up first. No other accounts, passwords or kiosk keys changed.
- Host: `host-install.py` from the release wrote the new Nginx viewer-address parsing; `nginx -t` passed and Nginx reloaded with
  no errors; the API restarted (active, 0 restarts, 127.0.0.1:3000 only). The systemd unit hash is unchanged; `nginx.conf` changed
  as intended. Release ID updated in S3 `config/host.json` (versioned), the local private host config and
  `/etc/hostelmate/staging-config.json`; the new host config differed from the previous one only in `releaseId`.
  The previous host config, Nginx config and unit are backed up on the host with an `a89b6cb` suffix.
- Public checks: `/api/health` and `/api/ready` 200 `{"ok":true}`; `/` 200 and the served `index.html` is byte-identical to the
  build; `/api/_ip-probe` and `/api/dev/mailbox` 404; plain HTTP 403; `/api/transport/mine` answers 401 when signed out.
  An IPv6 request from the Mac returned 200 (not a mobile-network test).
- Transport in-charge: the owner's email (kept out of Git) was approved with `cli.ts approve <email> transport`, run on the host as
  the app user with the host's environment file. Read back: role `transport`, no hostel; no account yet (the owner signs up with an emailed code).

Deviations and leftovers:
- **No manual RDS snapshot** (owner's choice); the one-day automatic backup was restorable to 05:13 UTC just before the migration.
- Test data added: the fictional `transport@example.com` account and the owner's transport approval.
- Rollback target: `a89b6cb` on the host and in the bucket. Its code tolerates migration 014, but reinstalling it also restores the
  old Nginx parsing (the phone-network 403).
- Not tested: the site on a phone over mobile data, a signed-in student opening Home → Bus, the in-charge sign-up and Transport
  page, in-app bus notices, and email delivery of the sign-up code.

## Release 64ab677 deployed to staging (6 Dec 2026, ~20:36 IST)

Source: Claude Code on the owner's Mac with the owner's `hostelmate` profile; the owner approved the install step. Every item below
was observed directly in that session's command output. App code only: no migration, no Nginx, infra or dependency change
(confirmed by diff against `4453681`).

- Commit `64ab6776dfd65f004a95d871aa45cd6e79afeea9` (`chore/staging-readiness`, PR #41: bus drops at the student's own hostel,
  per-hostel view for the in-charge, 20-minute cutoff). The hostel name is stored in the existing `bus_requests.destination` column.
  Node 24.22.3: tests 166/166 (0 skipped); clean worktree `npm ci`, `check:repo`, `typecheck`, `build` passed.
- Artifact SHA-256 `601536c7e00db8585777428a4ea56d26db21abe9646114a9d6dd3312ae0a7688` (58 files; manifest commit equals the SHA above),
  uploaded as `releases/64ab677-20261206.tar.gz` (+ `.json`) and hash-verified on the host before unpacking.
- Preflight (read-only): plan FREE / ACTIVE; live release `4453681`, 0 restarts; 14 of 14 migrations.
- Host: `host-install.py` switched `current` to `64ab677`, restarted the API and reloaded Nginx; `nginx -t` passed. Hashes of
  `nginx.conf`, the systemd unit and the app environment file were identical before and after. Release ID updated in S3
  `config/host.json` (versioned), the local private host config and `/etc/hostelmate/staging-config.json` (differed only in `releaseId`);
  previous copies kept with a `4453681` suffix.
- Checks: `/api/health` and `/api/ready` 200 `{"ok":true}`; served `index.html`, JS and CSS bundles and `sw.js` byte-identical to the
  build; API active with 0 restarts and no error lines in the recent API log; `schema_migrations` still 14 of 14 (last
  `014_transport.sql`, nothing applied); `/api/_ip-probe` and `/api/dev/mailbox` 404; `/api/transport/mine` 401 when signed out.
- No accounts created or changed; the private access file was not touched.

Rollback target: `4453681` on the host and in the bucket (no schema difference). Not tested: booking as a signed-in student
(hostel drop, 20-minute cutoff), the in-charge's per-hostel view, and any phone.


## Release 0a28b58 deployed to staging (30 Nov 2026, web-only, no migration)

Source: Claude Code on the owner's Mac with the owner's `hostelmate` profile, same procedure and rules as for `2ff5936`.
Every item below was observed directly in that session's command output.

- Commit `0a28b589941051a3d3fe1e64ff4f05681c95241d` (`chore/staging-readiness`, PR #28 Noir V1.1 UI and self-hosted fonts).
  Changes since `2ff5936` are web and docs only; `apps/api`, `database`, `infra` and the lockfile are unchanged.
  Built from a clean detached worktree with Node 24.22.3: `npm ci`, `check:repo`, `typecheck` and `build` passed; tests 154/154.
- **No migration applied.** Read-only status check before anything else: `operator.mts <config> status` through the SSM tunnel
  (skips migrate, seed and grants) reported 13 of 13 migrations applied by name, matching the 13 files in the commit. TLS 1.3;
  runtime checks passed; runtime DDL refused; wrong TLS CA and wrong hostname refused. Tunnel closed straight afterwards.
- Artifact SHA-256 `c8ca95d8db5d83311a29f3b3e9ea2c584ed0fd809130691b4ded6a3e59f47343` (56 files; manifest commit equals the SHA above),
  uploaded as `releases/0a28b58-20261130.tar.gz` (+ `.json`), re-hashed from S3, and hash-verified on the host before unpacking.
  Dependencies installed as the unprivileged user; release files root-owned afterwards.
- Release ID updated to the full 0a28b58 SHA in S3 `config/host.json` (previous version kept in the versioned bucket), the local private
  host config and `/etc/hostelmate/staging-config.json`. Each previous copy was backed up (`-2ff5936` suffix) and checked to differ only in `releaseId`.
- Host: `host-install.py` from the new release; `current` → `/opt/hostelmate/releases/0a28b58…`; API and Nginx active, 0 restarts,
  listening only on 127.0.0.1:3000; `nginx.conf` and the systemd unit hashes identical to before the install.
- Public checks: `/api/health` and `/api/ready` 200 `{"ok":true}`; `/fonts/inter-400.woff2` 200 `font/woff2`, hash equal to the repo file;
  live index serves the new build assets; `/api/_ip-probe` and `/api/dev/mailbox` 404; plain HTTP 403. Account plan still FREE / ACTIVE.

Deviations and leftovers:
- No manual RDS snapshot (nothing touched the database). The RDS CA bundle was not re-downloaded; the existing one was kept.
- Rollback targets on the host and in the bucket: `2ff5936` and `6308f02` (also `5d3c667`). No database rollback is needed for either.
- Not tested: the new UI on a physical phone, sign-in and the student/guard/mess flows (server code unchanged, not re-run).

## Release cd230ac deployed to staging (12 Dec 2026, ~14:35 IST)

Source: Claude Code on the owner's Mac with the owner's `hostelmate` profile (staging account, plan FREE / ACTIVE); the owner
approved each AWS, server and database step separately. Every item below was observed directly in that session's command output.

- Commit `cd230acd8baf498ab713a856a5be48e345057489` (`chore/staging-readiness`, PR #44: phone notifications via Web Push).
  Changes since `64ab677`: app code, migration `015_push.sql`, `runtime-grants.sql` (adds `push_subscriptions`, `push_outbox`) and the
  `web-push` 4.0.0 dependency. No Nginx, `infra/` or AWS resource change; VAPID keys are derived from the existing `APP_SECRET` (no new secret).
- Tests on Node 24.22.3 from a clean worktree: the first full run crashed inside V8 (`Check failed: end > addr`, while freeing
  WebAssembly code from the local PGlite test database) during `otp.test.ts`; no assertion failed. That file then passed 3 of 3 runs on
  its own and two further full runs passed **175/175** (0 skipped). Cause of the crash not established. `check:repo`, `typecheck`, `build` passed.
- Artifact SHA-256 `83830d0a7302ecc07e15696a009068d3668d8acc97c220fc6f273d6f4b280bf6` (61 files; includes `apps/api/src/push.ts`,
  `package-lock.json` with `web-push`, `015_push.sql`), uploaded as `releases/cd230ac-20261212.tar.gz` (+ `.json`).
- Preflight (read-only): live `64ab677`, 0 restarts; 14 of 14 migrations; push tables absent; automatic backup restorable to 08:53 UTC.
- Install (no switch yet): hash verified on the host; `npm ci` as the app user installed `web-push` 4.0.0.
- Migration by the owner role through the SSM tunnel: `Owner migrations applied: 015_push.sql` and no others (15 of 15, 09:03:29 UTC).
  Runtime role has SELECT/INSERT/UPDATE/DELETE on `push_subscriptions` and `push_outbox`; runtime DDL refused; TLS 1.3; wrong CA and
  wrong hostname refused. 0 accounts created; the private access file's content was unchanged (backed up first).
- Switch: release ID updated in S3 `config/host.json` (versioned), the local private host config and `/etc/hostelmate/staging-config.json`
  (differed only in `releaseId`; previous copies kept with a `64ab677` suffix). `host-install.py` switched `current`, restarted the API
  (09:04:46 UTC) and reloaded Nginx; `nginx -t` passed; hashes of `nginx.conf`, the systemd unit and the app environment file identical before and after.
- Checks: `/api/health` and `/api/ready` 200 `{"ok":true}`; served `index.html`, JS and CSS bundles and `sw.js` byte-identical to the package
  (the service worker includes the push handler); API active with 0 restarts at 09:07:21 UTC; `schema_migrations` 15 of 15 and both push
  tables present; **0 "Push worker failed" lines** in the API log, and 0 error-level lines among the 47 written since the switch;
  `/api/push/key` and `/api/transport/mine` 401 when signed out; `/api/_ip-probe` and `/api/dev/mailbox` 404; plain HTTP 403.
- Outbound HTTPS from the host: `fcm.googleapis.com` answered 404 and `web.push.apple.com` 405, both with valid TLS (reachable; a bare
  request is not a push). The npm registry was reachable for `npm ci`.

Deviations and leftovers:
- **No manual RDS snapshot**; the one-day automatic backup was restorable to 08:53 UTC before the migration.
- Rollback target: `64ab677` on the host and in the bucket; its code tolerates migration 015 (no schema rollback needed).
- Not tested: push delivery to a real Android phone or iPhone (Home Screen app), the permission flow, re-linking after sign-in, and
  pushes stopping after sign-out.
- Later the same day, read-only diagnosis after the first iPhone test: one Apple (`web.push.apple.com`) subscription, `failures` 0,
  a `last_success_at` time, empty outbox, no push errors in the API log. Apple accepted the push; the phone was still on the previous service worker.

## Release c0a490a deployed to staging (12 Dec 2026, ~15:01 IST)

Source: Claude Code on the owner's Mac with the owner's `hostelmate` profile (staging account, plan FREE / ACTIVE); the owner approved
the install step. Every item below was observed directly in that session's command output. Web only: no migration, dependency,
Nginx, `infra/` or AWS change (confirmed by diff against `cd230ac`: only `apps/web/public/sw.js` and `apps/web/src/main.tsx`).

- Commit `c0a490a34664c3b772346d663fd8f4e0b89a8d2b` (`chore/staging-readiness`, PR #46: the service worker becomes
  `hostelmate-shell-v3`, calls `skipWaiting()` and `clients.claim()`, and is registered with `updateViaCache: 'none'` and an immediate update check).
  Node 24.22.3 from a clean worktree: tests **175/175** (0 skipped, no crash); `npm ci`, `check:repo`, `typecheck`, `build` passed.
- Artifact SHA-256 `04150aca534c34a5a6b9a634294fed6da6780faeb18e0be39b8fb04b13915658` (61 files), uploaded as
  `releases/c0a490a-20261212.tar.gz` (+ `.json`) and hash-verified on the host before unpacking.
- Preflight (read-only): live `cd230ac`, 0 restarts; 15 of 15 migrations.
- Host: `host-install.py` switched `current` to `c0a490a`, restarted the API (09:31:17 UTC) and reloaded Nginx; `nginx -t` passed.
  Hashes of `nginx.conf`, the systemd unit and the app environment file identical before and after. Release ID updated in S3
  `config/host.json` (versioned), the local private host config and `/etc/hostelmate/staging-config.json` (differed only in `releaseId`);
  previous copies kept with a `cd230ac` suffix.
- Checks: `/api/health` and `/api/ready` 200 `{"ok":true}`; `/` 200; plain HTTP 403; served `index.html`, JS and CSS bundles and `sw.js`
  byte-identical to the build; the served `sw.js` contains `hostelmate-shell-v3` and `clients.claim` and is sent with
  `cache-control: public, max-age=0`; API active with 0 restarts at 09:33:13 UTC; `schema_migrations` still 15 of 15; 0 "Push worker failed" lines.

Rollback target: `cd230ac` on the host and in the bucket (no schema difference). Not tested in the deployment session: a real phone picking up the new
worker and taking over an open app, and push still reaching the iPhone after the update. The owner's later check below covers the iPhone.

Later:
- Owner check on a real iPhone (Home Screen app): test notification received after the update without closing the app.

## Swipe release aac0bef deployed on 14 December 2026

- Owner authorized staging deployment of PR #49. No merge to main.
- Commit aac0bef8aacef6e22140abc1ccd2c10c6c1ecd29, artifact SHA-256
  51d8a83afa354d40928be7ed6ed9ccc80dd12268761ed25f6cce09443582f015.
- CI passed on that commit. Local full suite 175/176, stream-cap test passed alone afterwards.
- Hash verified on host. Dependencies installed as hostelmate, then release made root-owned.
- Current symlink switched to new release and existing service restarted. Active, zero restarts.
- Public shell, JS/CSS byte equality with build, worker byte equality, health endpoint passed.
  Development mailbox and diagnostic IP probe return 404.
- S3 versioned host configuration and protected host configuration updated to the deployed release.
- Previous c0a490a release retained for rollback. No database migrations or infrastructure changes.
- Physical iPhone swipe feel remains pending. Reopen the Home Screen app or refresh to load the new bundle.

## Outpass wording release 0073f60 deployed on 15 December 2026

- Owner authorized staging deployment of PR #50. No merge to main.
- Commit 0073f60f8b4a7613a59c2440789694eb3fcf8f95 changes the shared departed outpass card label to Outside.
- Artifact SHA-256 634b9e90c2af7a5bf3b3f8a926f55fb43837ef1fa36e23c683081c512166fc18 verified on host.
- Local build, type checks and repository hygiene passed. GitHub CI still running at deployment time.
- Public shell and JS/CSS byte equality, worker byte equality, health and disabled diagnostic endpoints passed.
- Existing service restarted successfully; previous aac0bef release retained for rollback.
- Versioned S3 and protected host configuration release IDs updated. No database or infrastructure changes.
- Physical iPhone confirmation of the new Outside label remains pending.

## Rotation and swipe release bbd062c deployed on 15 December 2026

- Source bbd062c10aec9ca6d669bbae21b23b507158ec10, PR #51 stacked on #50. No merge into main.
- Artifact SHA-256 a806cca5ec0d257e4372a79c20c348c688ee038c6b10883a4f14fbe28f77c55d, verified on host.
- 181/181 automated tests passed locally. Type checks, build, repository hygiene and HTTP/SSE/restart smoke passed.
- Isolated Shell fixture passed WebKit/Chromium rotation cycles, stale viewport offset, held drag,
  interrupted settling, short-drag cancellation and rotated details checks. Chromium touch dispatch
  passed one-to-one tracking and native vertical scrolling. Temporary fixture was removed after testing.
- Existing service active after rollout. Previous 0073f60 retained for rollback. No database or infrastructure changes.
- Physical iPhone orientation recovery and swipe feel still require owner verification. GitHub CI was running during rollout.

## Continuous page-motion release 49c1399 deployed on 15 December 2026

- Owner confirmed rotation fix but requested the swipe behavior demonstrated in their Instagram recording.
- Source 49c13993dc52eb38d6707eba43fdca0398726c49, PR #52 stacked on #51. No merge into main.
- Artifact SHA-256 48a82b7085ed2daaca6d64dc6fbb3148aea7264b04fb8da72aa314facc78db67 verified on host.
- Page state now commits at rest after one velocity-aware trajectory. Dock follows actual page position.
- 183/183 tests, type checks, build, repository hygiene and HTTP/SSE/restart smoke passed locally.
- WebKit/Chromium isolated Shell checks verified no page commitment while held past halfway or while
  release motion is unfinished, then commitment at rest. Rotation, interruption, details and short cancellation
  checks passed. Chromium touch tracking and native vertical scrolling passed.
- Physical iPhone feel remains pending. CI was running during rollout.
- Previous bbd062c retained for rollback. No database or infrastructure change.

## Swipe glitch fix release 1561f7c deployed on 15 December 2026

Source: Claude Code on the owner's Mac with the owner's `hostelmate` profile (staging account, plan FREE / ACTIVE); the owner approved
the install step. Every item below was observed directly in that session's command output. Web only: no migration, dependency,
Nginx, `infra/` or AWS change (diff against `49c1399`: `apps/web/src/components/Shell.tsx`, `gesture.ts`, the gesture test and docs).

- Commit `1561f7c4b97602ce4d6ffec6c24c703e64cffd15` (`chore/staging-readiness`, merge of PR #49 with #50–#52: release kick,
  slides undone by a touch, dock label lag). Node 24.22.3 from a clean worktree: tests **187/187** (0 skipped, no crash);
  `npm ci`, `check:repo`, `typecheck`, `build` passed. The HTTP smoke test was not run for this release.
- Artifact SHA-256 `2e4061c506429980ae52eb78642d061387e6151f99944a888718f931b29895cc` (61 files), uploaded as
  `releases/1561f7c-20261215.tar.gz` (+ `.json`) and hash-verified on the host before unpacking.
- Preflight (read-only): live `49c1399`, 0 restarts; 15 of 15 migrations. The operator's local private host config still named
  `c0a490a` (the three releases in between were deployed another way); it differed from the live S3 config only in `releaseId`,
  so the new config was built from the live S3 copy and the local copy brought up to date.
- Host: `host-install.py` switched `current` to `1561f7c`, restarted the API (09:42:12 UTC) and reloaded Nginx; `nginx -t` passed.
  Hashes of `nginx.conf`, the systemd unit and the app environment file identical before and after. Release ID updated in S3
  `config/host.json` (versioned), the local private host config and `/etc/hostelmate/staging-config.json` (differed only in `releaseId`);
  previous copies kept with a `49c1399` suffix.
- Checks: `/api/health` and `/api/ready` 200 `{"ok":true}`; `/` 200; plain HTTP 403; served `index.html`, JS and CSS bundles and `sw.js`
  byte-identical to the build; API active with 0 restarts at 09:44:04 UTC; `schema_migrations` still 15 of 15; 0 "Push worker failed" lines.

Rollback target: `49c1399` on the host and in the bucket (no schema difference). Not tested: the swipe fixes on a physical phone.

## Swipe speed and dock tap release 17f7b07 deployed on 15 December 2026

Source: Claude Code on the owner's Mac with the owner's `hostelmate` profile (staging account, plan FREE / ACTIVE); the owner asked for
PR #53 to be merged and deployed and approved the install step. Every item below was observed directly in that session's command output.
Web only: no migration, dependency, Nginx, `infra/` or AWS change (diff against `1561f7c`: `Shell.tsx`, `gesture.ts`, the gesture test, STATUS).

- Commit `17f7b07a25dae961fcaf3a093f958ff1ba780c9e` (`chore/staging-readiness`, merge of PR #53: dock and bell taps switch straight to
  the page; release glide capped at 340 ms, stiffer settle spring). Its tree is identical to the tested PR commit `645c7ef`.
- Tests on Node 24.22.3 from a clean worktree: the first full run hit the intermittent V8 crash (`Check failed: end > addr`) in the
  unchanged `transport.test.ts`; two further full runs passed **188/188** and that file passed alone. PR CI likewise crashed once
  (`jit_page.has_value()`, in `otp.test.ts`) and passed on rerun. `npm ci`, `check:repo`, `typecheck`, `build` passed. The HTTP smoke
  test was not run for this release.
- Artifact SHA-256 `a112fce243e551f40196f2c1168b096a848934c956752c9eca503e199cc4b608` (61 files), uploaded as
  `releases/17f7b07-20261215.tar.gz` (+ `.json`) and hash-verified on the host before unpacking.
- Preflight (read-only): live `1561f7c`, 0 restarts; 15 of 15 migrations; S3 and local host configs identical.
- Host: `host-install.py` switched `current` to `17f7b07`, restarted the API (10:07:15 UTC) and reloaded Nginx; `nginx -t` passed.
  Hashes of `nginx.conf`, the systemd unit and the app environment file identical before and after. Release ID updated in S3
  `config/host.json` (versioned), the local private host config and `/etc/hostelmate/staging-config.json` (differed only in `releaseId`);
  previous copies kept with a `1561f7c` suffix.
- Checks: `/api/health` and `/api/ready` 200 `{"ok":true}`; `/` 200; plain HTTP 403; served `index.html`, JS and CSS bundles and `sw.js`
  byte-identical to the build; API active with 0 restarts at 10:09:08 UTC; `schema_migrations` still 15 of 15; 0 "Push worker failed" lines.

Rollback target: `1561f7c` on the host and in the bucket (no schema difference). Not tested: the new swipe and dock feel on a physical phone.

## Quicker swipe release 70108dc deployed on 15 December 2026

Source: Claude Code on the owner's Mac with the owner's `hostelmate` profile (staging account, plan FREE / ACTIVE); the owner asked for
PR #57 to be merged and deployed and approved the install step. Every item below was observed directly in that session's command output.
First release deployed from `main` (which now matches `chore/staging-readiness` plus PR #57). Web only at runtime: no migration,
dependency, Nginx, `infra/` or AWS change. The diff against `17f7b07` also carries the test-only PRs #54 (`--no-wasm-code-gc` for test
commands, including the `test` script in `apps/api/package.json`) and #55 (stream-cap test fix), which do not run on the host.

- Commit `70108dc3e2a6610c9ef213c694bb0dd584de58fb` (`main`, merge of PR #57: release glide capped at 250 ms, stiffer paused-release
  spring).
- Tests on Node 24.22.3 from a clean worktree: **189/189** on the first run, with no V8 crash. PR CI passed. `npm ci`, `check:repo`,
  `typecheck`, `build` passed. The HTTP smoke test was not run for this release.
- Artifact SHA-256 `99d51f90ba8d2f5a60a13ee5bdcac68b59269957adca74f88defa28b5b0e3d08` (61 files), uploaded as
  `releases/70108dc-20261215.tar.gz` (+ `.json`) and hash-verified on the host before unpacking.
- Preflight (read-only): live `17f7b07`, 0 restarts; 15 of 15 migrations; S3 and local host configs identical.
- Host: `host-install.py` switched `current` to `70108dc`, restarted the API (12:04:38 UTC) and reloaded Nginx; `nginx -t` passed.
  Hashes of `nginx.conf`, the systemd unit and the app environment file identical before and after. Release ID updated in S3
  `config/host.json` (versioned), the local private host config and `/etc/hostelmate/staging-config.json` (differed only in `releaseId`);
  previous copies kept with a `17f7b07` suffix.
- Checks: `/api/health` and `/api/ready` 200 `{"ok":true}`; `/` 200; plain HTTP 403; served `index.html`, both assets and `sw.js`
  byte-identical to the build. About two minutes after the switch: API active, 0 restarts, 15 of 15 migrations (`015_push.sql`),
  0 "Push worker failed" lines.
- Rollback target: `17f7b07`. **Not verified:** how the quicker swipes feel on a physical phone.

## Security fixes release e98897d deployed on 27 December 2026

Source: Claude Code on the owner's Mac with the owner's `hostelmate` profile (staging account, plan FREE / ACTIVE); the owner asked for
this commit to be deployed and approved the install step. Every item below was observed directly in that session's command output.
API code, tests, docs and local scripts only: no migration, dependency, Nginx, `infra/` or AWS change, and no web change.

- Commit `e98897dc1dfb75d8850ab82d5e6cdfdfe3b9655b` (`main`, merge of PR #61: the 11 CodeRabbit findings of 23 December; see STATUS).
- Tests on Node 24.22.3 from a clean worktree: **194/194** on the first run, none skipped. PR CI passed. `npm ci`, `check:repo`,
  `typecheck`, `build` passed. The HTTP smoke test was not run for this release.
- Artifact SHA-256 `d73fe5f9750c280048ad60e401cd9bbfcadde8d1702f7fc17bbc098f7d4e4eda` (62 files), uploaded as
  `releases/e98897d-20261223.tar.gz` (+ `.json`; built 23 December) and hash-verified on the host before unpacking.
- Preflight (read-only): live `70108dc`, 0 restarts; 15 of 15 migrations; S3 and local host configs identical.
- Host: `host-install.py` switched `current` to `e98897d`, restarted the API (17:05:47 UTC) and reloaded Nginx; `nginx -t` passed.
  Hashes of `nginx.conf`, the systemd unit and the app environment file identical before and after. Release ID updated in S3
  `config/host.json` (versioned), the local private host config and `/etc/hostelmate/staging-config.json` (differed only in `releaseId`);
  previous copies kept with a `70108dc` suffix.
- Public checks: `/api/health` and `/api/ready` 200 `{"ok":true}`; `/` 200; plain HTTP 403; IP probe 404; served `index.html`, both
  assets and `sw.js` byte-identical to the build. The web files did not change, so they do not show which API is running.
- Host check at 17:07:57 UTC: the API process runs from the `e98897d` directory and its `apps/api/src` matches the tested commit; active,
  0 restarts, 15 of 15 migrations (`015_push.sql`), 0 "Push worker failed" lines.
- Rollback target: `70108dc`. **Not verified:** the sign-out, outpass, gate and push changes by hand on staging, and a real push sent
  after the switch (so 0 failed lines does not prove delivery).
