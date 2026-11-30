# Demo runbook (30 November 2026, fictional data only)

Status legend: **Prepared** = written, not yet run. Nothing here has been deployed or applied to staging.
Never paste passwords, OTPs, cookies, access keys or database credentials into chat or Git.

## 1. Confirm real email arrives (owner, about 10 minutes)

Why: SES accepting a message is not proof it reached an inbox (`docs/AWS-STAGING-RESULTS.md`). The account is in
the SES sandbox, so mail only goes to **verified** recipients.

1. In the AWS console (region ap-southeast-2) open Amazon SES → Verified identities. Confirm the address you want
   to test with is listed as **Verified**. If not, choose Create identity → Email address, then click the link
   AWS emails you. (The sender address is already verified.)
2. In the staging app's admin approved-accounts list, make sure an account exists for that same address
   (OTP is only sent to approved accounts). Use a throwaway test account, not a real student.
3. Open https://<staging-domain>.cloudfront.net in a private window and choose Sign up / sign in with that address.
   Request the code. Success: an email with a 6-digit code reaches the inbox within about a minute.
   Also check the Spam/Junk folder. Do not send me the code.
4. Finish sign-up, then change the password in the profile. Success: a "password changed" notice email arrives.
5. Admin → Security summary: "Credential emails need delivery review" must not be showing.
6. Tell me only: "OTP arrived: yes/no (inbox or spam), password notice: yes/no, delay in seconds".
   If no, I will check the outbox status fields (`sent`/`failed`/`expired`), which hold no email text.

## 2. Staging deployment plan (EXECUTED 29 Nov 2026 evening; see `AWS-STAGING-RESULTS.md`; exact steps in `DEPLOY-STAGING-6308f02.md`)

Decision needed first: merge order into `chore/staging-readiness` (PR #18's branch): #23 (outpasses, migration 004),
then #21 (complaints, migration 012). Both edit the Security screen, so the second needs a small conflict fix
and a fresh test run. Merges are done. Candidate source commit to deploy = `0fc2cd9` (head of `chore/staging-readiness`, CI green on re-run).

Order of operations:
1. Freeze: record current live source `5d3c667` and take a manual RDS snapshot (Free-plan retention is 1 day).
2. Owner role, via your existing SSM tunnel with certificate verification: run the project migrate command
   (`operator.mts migrate`), which applies 004 then 012 and **re-applies the runtime grants** in one step.
   Success: it lists `004_outpasses.sql` and `012_complaints.sql`; no other migration.
3. Deploy the new release to the single API instance using the same method used for `5d3c667`, with
   APP_ENV=production, the same PUBLIC_ORIGIN, TRUSTED_PROXIES and Nginx settings unchanged. Keep one instance.
4. Checks: app starts under the restricted DB role (startup check passes); student/guard login; outpass form
   shows an inline error for a past time; complaint submit and guard status change; `/api/_ip-probe` still 404.
5. Rollback: redeploy `5d3c667`. The new tables are additive and unused by the old code, so no database rollback
   is needed for the demo. If data is corrupted, restore the step-1 snapshot (loses newer data).
Not done: this plan has not been executed or reviewed by anyone else.

## 3. Demo walkthrough (about 10 minutes)

Core (must work): student login → student dashboard → guard login and Start duty → gate PIN + room/roll →
Going to college → Return to hostel → student sees history and notification.
Add only if verified on staging: complaint from student, guard sets "In progress", then an outpass
(create, "Verify outpass & leave", "Outpass check-in").
Guard takeover: sign in on a second phone, Start duty there; the first phone loses duty. Unlock gate: Services →
Unlock gate after an identity check. Reconnect: turn Wi-Fi off for the gate, record an action (shows
"Saved on this gate"), turn it back on, the event syncs within about 15 seconds.

## 4. Local fallback (works without AWS or internet)

```sh
git clone https://github.com/Monishkshyp/hostelmate && cd hostelmate && git checkout chore/staging-readiness
npm ci
APP_ENV=development DEV_MAILBOX_ENABLED=true npm run db:seed
node --import tsx scripts/demo-accounts.mts      # fictional example.com accounts
npm run build && APP_ENV=development DEV_MAILBOX_ENABLED=true npm start   # http://127.0.0.1:3000
```
Accounts and the walkthrough: `docs/DEMO.md`. Fixture password: `Demo hostel mate 2026!` (public, demo only).
Use Node 24.22.3. Use the fallback if the staging check in section 2 step 4 fails on the day.

## 5. Progress checklist (update with evidence)

- [x] Complaints PR #21 merged into `chore/staging-readiness` (owner-approved) on 29 Nov 2026; not independently reviewed; not deployed; migration 012 not applied.
- [x] Outpasses PR #23 merged into `chore/staging-readiness` (owner-approved); not independently reviewed; not deployed; migration 004 not applied.
- [x] `chore/staging-readiness` head `0fc2cd9`: CI passed on re-run. The first run failed with a Node crash inside `hardening.test.ts` on the CI machine (same code passed before and after); treat as an intermittent flake to watch.
- [x] Email receipt confirmed by the owner on 29 Nov 2026 (owner-reported, via the public staging site, SES sandbox):
  SES console test email, app login code, admin authenticator setup and a forgot-password reset all worked, and the
  "Your password was changed" email arrived. SES test mail landed in **Spam** (Gmail sender sent via SES). Folder and delay
  for the app emails were not recorded. There is no in-app "change password" button; use sign-out → "First time or
  forgot password?" (the notice is sent only when an account that already has a password sets a new one).
- [ ] Home Wi-Fi client-IP recheck and campus load test.
- [ ] Phone test (iPhone) of gate, outpass form, complaints.
- [x] Release `6308f02` deployed to staging with migrations 004 and 012 (owner-approved; reported by the deployment assistant, not independently verified). Rollback target: `5d3c667`.
- [x] Owner phone check of the live site on 29 Nov 2026, 22:34 IST: owner reported "everything is working" (no per-screen detail recorded; gate/kiosk flow and valid future-date outpass not individually confirmed).
- [x] Release `2ff5936` (mess corrections) deployed to staging with migration 013 only; stale `97f07d1` host-config release ID fixed; live announce → correct → withdraw verified (see `AWS-STAGING-RESULTS.md`). Rollback target: `6308f02`.
- [ ] Rehearsal run twice; known-good commit recorded and frozen.


## Update after deployment
Live staging now runs `a89b6cb` (30 Nov 2026, ~06:10 IST), so complaints, outpasses (including the gate's "Outpass going out/coming in" buttons), the mess queue, mess corrections, the redesigned inbox and the reworked admin dashboard can be shown on the live site as well as on the laptop fallback. Use Wi-Fi or a phone hotspot rather than mobile data. The laptop copy stays as the backup if the live site misbehaves.
