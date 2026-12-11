# Demo handoff — 29 November 2026 (Asia/Kolkata)

> **Updated 30 November 2026.** The parts below describing open PRs, heads and "pending review" were true on
> 29 November and are kept only as history. For the current state see [STATUS](STATUS.md) and the release list in
> [AWS-STAGING-RESULTS](AWS-STAGING-RESULTS.md). Current staging release: `a89b6cb`. Migrations: 13 of 13 applied.

## Goal and boundaries

Prepare a repeatable fictional-data showcase for 30 November. Original broader demo date was 16 December;
30 November is now the immediate target. Prioritize verified flows over adding features.

- Do not merge into main without new explicit owner approval. This restriction remains active.
- Keep AWS on the Free plan. No account upgrade or new paid service. One-day RDS retention is staging only.
- Do not print passwords, OTPs, secret values, cookies, pairing keys, real college records or private email addresses.
- Claude can prepare branches/PRs and run local tests. AWS changes, migrations and deployment were coordinated
  by Codex; this handoff does not grant Claude new AWS/deployment permission. If its sandbox cannot access AWS,
  prepare precise operator commands for the owner to run. Do not claim a live test passed from code inspection.
- Preserve local edits and existing worktrees. Do not reset, clean or force-push to reconcile shallow history.

## GitHub state on 29 November (historical; see STATUS for today)

Repository: https://github.com/Monishkshyp/hostelmate

- PR #18 `chore/staging-readiness` -> `security/review-findings`: OPEN, head
  `854a60e6c1fada73aeaa0103d1010c0241afd629`, CI SUCCESS.
- PR #20 `fix/staging-client-ip` was reviewed, CI passed and MERGED into #18 only; merge commit is 854a60e.
- PR #19 was merged into #18 earlier (5d3c667); PR #17 was merged into #16 earlier.
- PR #21 `feat/complaints-integration` -> `chore/staging-readiness`: OPEN, head
  `af5f6d7437505dc0ae185f900f54c93cd55ca8b8`, CI SUCCESS. It has been updated since Claude's original
  7cfb566 report. Codex has NOT reviewed its implementation or browser-tested it yet. Do not describe it as approved.
- PR #15 `feat/complaints-ui` -> main remains open; Claude says its prototype is included in #21.
  Review ancestry/diff before closing #15 as superseded; do not merge the prototype separately by accident.
- PR #14 `fix/outpass-form` -> `feat/outpass-flow`: head 79e7854, CI SUCCESS.
- PR #7 `feat/outpass-flow` -> main: head 0048995, CI SUCCESS; not integrated with security stack.
- Security stack is still open: #8 -> main; #9 -> #8 branch; #10 -> #9 branch; #11 -> #10 branch;
  #12 -> #11 branch; #13 -> #12 branch; #16 -> #13 branch; #18 -> #16 branch.
  All currently show CI success, but changing bases requires fresh checks.
- #16 head 4252de7; #13 acc7792; #12 5a50e40; #11 5a79796; #10 b1eb331; #9 3745225; #8 e117e38.

Preferred working base for integration: current remote `chore/staging-readiness`, not old main. Fetch and
verify heads first. Security merge order, only after owner approval: #8, #9, #10, #11, #12, #13, #16, #18.
Verify/retarget each next base as needed; preserve ancestry and don't squash a stacked parent blindly.
No need to merge into main merely to demonstrate the reviewed staging version.

## Local paths and preservation

Current source worktree:
`<local-folder>`

It was used to build staging and later to prepare #20. This handoff is on its own docs branch.
The desktop chat's declared cwd is `<local-folder>`; do not assume it is
on the same branch. Run `git worktree list`, `git status --short --branch`, `git remote -v` before edits.

Older security worktree `<local-folder>` has
preserved local edits/untracked docs from earlier work. Do not overwrite them. Its existing HANDOFF.md may be stale.

## Live AWS state and resources

URL: https://<staging-domain>.cloudfront.net
Region ap-southeast-2; account <aws-account-id>. CloudFront is global.

Active stacks:
- hostelmate-staging-free
- hostelmate-staging-origin
- hostelmate-staging-edge-v2

EC2: <ec2-instance-id>; one t3.small API host, Node 24.22.3.
RDS: <rds-instance-id>; private/encrypted Single-AZ, retention one day,
deletion protection enabled. Migrations 001–013 are applied (updated 30 Nov).
CloudFront: <cloudfront-distribution-id>. VPC origin: <vpc-origin-id>.
Release bucket: hostelmate-staging-foundation-releases-bdpi6fdvlc78.
Old foundation/edge rollback records remain; first foundation retained some bucket/log/secret resources.
Refresh inventory before cleanup, and read infra/aws/staging/README.md for exact deletion order.
Stopping EC2 alone does not stop ALB/RDS/storage charges. Do not delete resources for this handoff.

Budget HostelMate-Staging-Monthly-Gross-Usage: USD5 monthly, actual-cost email alerts above USD1 and USD5.
API configuration verified; alert inbox delivery not verified. Alerts do not stop spending or guarantee no bill.

Live application source release remains `5d3c66736e41ce2e27630e36bad2c1476fb0d951`.
Archive SHA256: 7b32f6a48b519720eedc66faaf48bf36ff8ba117a0af81255ee6d366475f0d14.
The live edge/Nginx configuration additionally includes the fix from #20 (98e58e3, merged as 854a60e).
Thus the live application source hash alone does not describe its proxy configuration.

## Client IP blocker: corrected

Root cause: ALB appends a PUBLIC CloudFront edge IP to XFF even with private VPC origin. Private-subnet-only
Fastify traversal stopped at that address. Do NOT broaden TRUSTED_PROXIES or trust all XFF values.

Correction deployed and tracked in #20:
- Origin request policy includes CloudFront-Viewer-Address (AWS-generated IP:port).
- Nginx realip accepts this header only from ALB subnets 10.42.10.0/24 and 10.42.11.0/24.
- Existing private ingress, origin secret and HTTPS checks retained.
- Missing/malformed viewer header falls back to a private peer and is rejected; XFF is replaced with viewer IP.
- TRUSTED_PROXIES remains 127.0.0.1/32,10.42.10.0/24,10.42.11.0/24.

Verified: actual Nginx isolated tests for IPv4/IPv6, spoofed XFF, missing/malformed/private addresses,
origin key and HTTPS. AWS ValidateTemplate passed. Live Mac hotspot matched three independent IP services;
independent AWS-host client matched its own public IP. Forged XFF and CloudFront-Viewer-Address had no effect;
Mac also forged X-Real-IP and Forwarded. Original home Wi-Fi has NOT been rechecked after the fix.
Temporary STAGING_IP_PROBE_KEY, diagnostic logs/local key files and S3 object versions were removed.
Public health 200, auth/csrf 200, disabled probe 404. Full shared-campus capacity testing remains outstanding.

Runbook: docs/CLIENT-IP-CHECK.md. Regression script (requires root/nginx, isolated loopback ports):
`sudo python3 infra/aws/staging/test-proxy.py`
Don't run host-install.py casually: it writes environment, symlink and service configuration.

## Email: next deployment verification task

SES in ap-southeast-2, verified sender, still SANDBOX. Recipients must be verified too. Owner's selected email
is kept outside Git. Encrypted database outbox; worker sends and clears encrypted payload after success.
A staging OTP was accepted by SES and marked sent; INBOX RECEIPT WAS NOT CONFIRMED. Password-change notice
passed mocked-SES integration tests, not live inbox verification. Check both with the owner's approved test
recipient. Never return OTPs or private queue payloads in logs/chat. Queue acceptance isn't inbox delivery.

## Complaints (#21): Claude report, pending our review

Migration 012_complaints.sql; server-derived student/hostel/room, private-note filtering, owner/hostel scope,
active-duty guard writes, status transitions, idempotent clientId, duplicate/open/rate limits, SSE invalidation.
Claude reports 125 tests and real PostgreSQL checks passed; current GitHub CI is independently confirmed green.
Review the code rather than treating the report as approval. Especially concurrency, transfers/ownership,
private note leakage through responses/notices/audit, off-duty writes and idempotency conflicts.

Remaining: browser/phone walkthrough, apply 012 with migration/owner role BEFORE deploying new code,
restricted-runtime startup, persisted cross-role update after reload. Contacts fictional; latest note only;
no timeline/attachments. Coordinate migration numbering: 012 reserved for complaints. Outpass branch uses 004;
verify compatibility rather than renumbering applied migrations.

## Division of labour and ordered demo work

Claude: prepare complaints review fixes and outpass fixes/tests on separate branches. Codex/operator: staging,
migrations/deploy, email verification and end-to-end rehearsal. Owner: physical iPhone and inbox confirmation.
If Codex quota expires, Claude should continue local review/testing and supply safe operator instructions;
ask owner before taking over AWS/deployment or merging a PR not previously authorized.

1. Verify OTP and password-change notice inbox delivery.
2. Review #21 at its updated head; browser-test student submit/history/reopen and guard duty/status/private notes.
3. Once approved, merge complaints into staging branch; migrate 012, deploy and smoke test (separate authorization).
4. Review #14 into #7, bring outpasses onto security branch, resolve conflicts and verify all timing/gate rules.
   Reported past-time bug was creation at 15:17 with planned 15:14; must be refused server-side and shown inline.
   Departure cutoff 19:30 IST; return deadline 21:00; late return flags staff but never blocks entry.
   Outpasses remain separate from routine college departure and paper-approved leave.
5. Consolidate security stack into main only when owner explicitly approves. Not necessary for staging showcase.
6. Rehearse hosted login -> student -> guard duty -> PIN/enrolment -> departure/return -> notifications,
   then complaints/outpasses only if verified. Test duty takeover, guard unlock, SSE/reconnect and queued retry.
7. Verify local fallback, fictional accounts, encrypted backup/restore path. Prepare before presentation.
8. Freeze a known-good release and a short walkthrough. No new features after final rehearsal.

Don't call demo-ready until one full repeatable rehearsal passes. A minimal core showcase may omit unverified
complaints/outpasses. Don't claim official rollout, full offline scanning or hardware biometrics.

## Useful commands (from a clean worktree/repo root)

```sh
git status --short --branch
git worktree list
git fetch origin
gh pr list --repo Monishkshyp/hostelmate --state open
gh pr checks 21 --repo Monishkshyp/hostelmate
gh pr diff 21 --repo Monishkshyp/hostelmate
npm ci
npm run check:repo
npm test
npm run typecheck
npm run build
npm run test:http
curl -sS -o /dev/null -w '%{http_code}\n' https://<staging-domain>.cloudfront.net/api/health
curl -sS -o /dev/null -w '%{http_code}\n' https://<staging-domain>.cloudfront.net/api/_ip-probe
```

Run persistence tests from the REPO ROOT; prior 'Crash fixture did not start' report was from running in apps/api.
For local startup/fictional accounts, follow docs/SETUP.md on the chosen branch with explicit development
configuration; default environment is production. Dev mailbox requires explicit enablement and loopback.
Never start a second process on an existing local PGlite directory. Localhost on an iPhone refers to the phone.
The public URL works off Wi-Fi; a LAN fallback needs correct host binding/network and isn't equivalent to HTTPS.

Detailed evidence/runbooks: docs/AWS-STAGING-RESULTS.md, STAGING-VERIFICATION.md, CLIENT-IP-CHECK.md,
SECURITY-OPERATIONS.md, SECURITY-PROGRESS.md, infra/aws/staging/README.md.

## Known limits / deferred work

- One API instance/in-process event bus. No high availability; single-AZ DB; 1-day staging backup only.
- PIN + room/roll are knowledge factors, not MFA. Offline queue covers previously identified signed actions,
  not cold offline identification. Device storage loss can lose an unsynced outbox.
- Shared campus NAT quotas/load; physical-device coverage; hosted restore drill; external alert delivery.
- Real fingerprint/card hardware (#6), roster/transfer/graduation (#4), OS push and durable mess sending (#3).
- Review follow-ups: mess rate limits, leave date caps, breached-password check, HSTS/CSP tightening,
  pinned Dockerfile, per-device trusted tokens, repeated-unlock alerts, secret key ring, audit retention.
- Prior intermittent Node/V8 jit_page.has_value CI crashes passed unchanged retries; exact Node is pinned.
- Some older STATUS sections/issue bodies describe historical state and are stale. Dated latest evidence above
  takes precedence; don't close issues just because parts have shipped.
