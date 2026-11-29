# Staging deployment: commit 6308f02 (outpasses, complaints, mess queue)

Owner-authorized on 29 Nov 2026 for the Free-plan **staging** environment (fictional data) only. Claude's sandbox has no AWS access, so
this is run by an assistant or person that has the owner's local AWS profile (the one Codex used). Nothing here is executed yet.

- Source: `6308f025988fac891a47ba46af93c0df19f46ba2` on `chore/staging-readiness`, CI green. Currently live: `5d3c667` (full ID in `AWS-STAGING-RESULTS.md`).
- Migrations to apply: exactly `004_outpasses.sql` and `012_complaints.sql`, by the **owner role** through the SSM tunnel (`infra/aws/staging/operator.mts migrate`), which also re-applies `runtime-grants.sql`.
- Order: **database first, then the app.** The new code needs both tables.

## Rules (do not break)
No merge into `main`. No account upgrade or paid service. Do not enable the client-IP probe. Do not change CloudFront, Nginx or proxy settings.
Keep one API instance, `APP_ENV=production`, the same public origin and trusted proxies. Never print or paste secrets, passwords, OTPs or cookies. Stop at the first surprise and report it; do not improvise.

## Steps
1. **Preflight (read-only):** STS identity and Free-plan state with the `hostelmate` profile; record the live release and its SHA-256; confirm the public site loads.
2. **Safety copy:** create a manual RDS snapshot if the Free plan allows it. If AWS refuses, stop and ask the owner before continuing.
3. **Build the exact commit:** `git fetch`, check out the full SHA above, clean working tree, Node 24.22.3, `npm ci`, then `npm run check:repo`, `npm run typecheck`, `npm test`, `npm run build`.
4. **Package:** `python3 infra/aws/staging/package-release.py <path outside the repo>`; record the manifest commit and SHA-256 (the commit must equal the SHA above).
5. **Migrate (owner role, SSM tunnel, verified TLS):** `node --import tsx infra/aws/staging/operator.mts <local config.json> migrate`.
   Expect `Owner migrations applied: 004_outpasses.sql, 012_complaints.sql` and no others. Confirm existing students, accounts and passwords were not reset
   (the migrate action re-runs the fictional seed; it must only add missing rows).
6. **Verify the database:** restricted runtime role can read and write `outpasses` and `complaints`; runtime DDL is still refused.
7. **Install:** upload the artifact and its manifest to the private release bucket and run `host-install.py` on the host exactly as for the previous release. Confirm the service is active and listening only on 127.0.0.1:3000.
8. **Live checks (public URL):** student and guard sign-in; guard Start duty; Student → Services shows Complaints and Outpasses (no "implementation pending"); submit a complaint and update it as the guard; outpass form rejects a past time; mess announcement from a fictional mess account reaches a student; `/api/_ip-probe` still returns 404; `/api/dev/mailbox` still 404.
9. **Rollback (if 5–8 fail):** reinstall the previous release (kept in the versioned bucket) and restart. Do not drop the new tables.
10. **Report:** exact SHA, artifact SHA-256, migrations applied, each check pass/fail, anything unexpected. Then update `docs/AWS-STAGING-RESULTS.md` with evidence only.

## Owner checks afterwards (phone, about 15 minutes)
Student: Services → Complaints (submit), Services → Outpasses (try a past time, then a future date). Guard phone: Services → Complaints (set a status), Outpasses list. Mess: send an announcement.
