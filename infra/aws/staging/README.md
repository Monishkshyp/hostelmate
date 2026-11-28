# AWS Free-plan staging

This deployment is **staging only**, contains fictional student/hostel records, and must not upgrade the
AWS account. The owner explicitly approved reducing the proposed seven-day RDS backup window to the
longest automatic retention accepted by the Free plan. AWS accepted one day and explicitly rejected two days with `FreeTierRestrictionError` on 29 November
2026. One day is therefore the confirmed maximum for this project while it stays on the Free plan. Zero disables backups and is
not an acceptable silent fallback. Production must have a separately approved recovery policy.

Regional resources use ap-southeast-2. Budgets uses its global us-east-1 endpoint. No main merges.
See [the cost proposal](../../../docs/AWS-STAGING-PLAN.md) and
[the live verification checklist](../../../docs/STAGING-VERIFICATION.md).

## Files and boundaries

- `foundation.json`: private network/ALB, one EC2 host and one private, encrypted PostgreSQL instance.
  It reuses three Secrets Manager secrets, a versioned private S3 bucket and a log group retained by the
  original failed stack. Their IDs are supplied in a protected parameter file, never hardcoded here.
- `origin.json`: CloudFront's private VPC origin; wait for deployment before creating the edge stack.
- `edge.json`: AWS-provided HTTPS URL, no caching, complete session/CSRF forwarding, ingress restricted
  to the AWS-managed CloudFront VPC-origin security group.
- `security.guard` and `check-infra.py`: staging invariants plus twelve negative probes. The one-day
  exception requires explicit `Metadata.StagingOnly`; public DB, no backups, unencrypted storage,
  optional IMDSv2 and public host ingress are refused. The AWS managed rules registry is a useful
  additional reference: <https://github.com/aws-cloudformation/aws-guard-rules-registry>.
- `package-release.py`: explicit source/build allowlist. Output must be outside Git. Runtime data,
  environment files, dependency directories, private credentials and unrelated local files are excluded.
- `host-install.py`: runs as root on the app host after the database is migrated. Resolves runtime
  secret ARNs internally, writes a root-readable environment file and starts an unprivileged systemd API.
  Owner credentials are not accepted. Nginx requires the origin secret and CloudFront's HTTPS signal.
- `operator.mts`: runs locally through an SSM remote-host tunnel. Fetches the managed owner secret only
  inside the operator process, applies migrations, creates a restricted role, and checks TLS/permissions.
  Random demo passwords/pairing keys are saved only in a protected file outside source; they are not printed.
- `inventory.py`: read-only resource inventory, including retained resources and the RDS managed owner
  secret ARN. It does not fetch secret values and refuses to write its output inside the source tree.

The app host has one public IPv4 for outbound installation and SSM. Its web port accepts only the
private ALB security group. No inbound SSH and no public DB. No NAT gateway. CloudFront's default-domain
legacy TLS minimum and the private HTTP hops are documented staging limitations, not production claims.

## Alerts

Budget: `HostelMate-Staging-Monthly-Gross-Usage`.

Monthly COST budget, US$5 limit, actual-cost email notifications **above US$1 and above US$5** (absolute
thresholds). Credits and refunds are excluded, so credit consumption remains visible. The approved email
address stays out of Git. Verify the budget, both notifications and each email subscriber through the
Budgets API. API configuration/readback does not prove inbox delivery; complete any AWS email verification
request. Budget data can be delayed, alerts do not stop resources, and the thresholds are not a hard cap.
Normal staging usage also counts toward these small thresholds. No automatic budget actions were requested.

## Validation and deployment

1. Use the named `hostelmate` profile; check STS and `freetier get-account-plan-state`. Refuse any account
   upgrade. Read the existing template context before editing; keep stateful retain/deletion protection.
2. Run `check-infra.py --lint <cfn-lint> --guard <cfn-guard>` with the approved local versions 1.61.0 and
   3.4.0. Schema validation, policy validation and AWS account-aware validation are separate evidence.
3. Create/review a CloudFormation change set and inspect validation with `describe-events`. Execute only
   within the approved staging resource plan. The original `hostelmate-staging-foundation` rollback is
   preserved; the retry stack is `hostelmate-staging-free`. Reuse retained resources rather than duplicates.
4. Wait for RDS and EC2 readiness. Confirm encryption/private access and the longest permitted backup
   retention. The app host must not receive the owner secret. Build the web frontend with Node 24.22.3.
5. Package the exact committed release; retain its SHA-256 manifest outside Git. Upload only that artifact
   and the separate host configuration to the private bucket. Install dependencies as an unprivileged user,
   verify the artifact hash and use root-owned source after installation.
6. Create the private origin, discover its AWS-managed SG in this VPC, then create the edge stack (`hostelmate-staging-edge-v2` is the active retry). Supply
   only ARNs/IDs to the templates; CloudFront resolves its origin credential via a secret dynamic reference.
7. Use `AWS-StartPortForwardingSessionToRemoteHost` to tunnel to RDS from loopback, verify its real TLS
   hostname/CA, apply all migrations through 011 with the operator role and seed fictional fixtures only.
   Do not run the development seed/account CLI as a production shortcut or use its well-known password.
8. Install the host with the exact public origin, runtime credential, verified SES sender and narrow proxy
   CIDRs. Keep APP_ENV=production; Free-plan staging does not mean development-mode security.
9. Verify the public app, cookies, CSRF, forwarding-header spoofing, no caching, runtime DDL denial,
   incorrect TLS CA/hostname refusal, SSE/reconnect, guard scope/unlock and SES delivery. Document untested
   cases candidly. Collect the exact inventory after deployment; keep operational IDs outside source.

## Cleanup after the demo — instructions only, not executed automatically

Use the generated inventory to identify the exact resources. Verify the environment and that the database
contains fictional data before deleting anything. Main/source and the laptop demo are unrelated to cleanup.

1. Disable the staging CloudFront distribution and wait until deployed. Delete the active edge-v2 stack, then the
   origin stack. Wait for CloudFront's service ENIs to be released. Do not manually modify AWS-managed SGs.
2. For the staging RDS instance, disable deletion protection, then delete it. For disposable fictional data,
   explicitly choose whether to skip the final snapshot and delete retained automated backups. Snapshots
   and retained backups can continue consuming credits. Check for existing manual/final snapshots too.
3. Delete `hostelmate-staging-free` after the DB is gone. Verify EC2 termination and deletion of its encrypted
   EBS volume, ALB/target group/listener, host role/profile, alarm, VPC/subnets/routes/IGW and custom SGs.
   A database left behind can prevent deletion of its subnet group and network.
4. Explicitly delete the three retained application/runtime/origin secrets when no longer needed; check
   the separately managed RDS owner secret. Empty **all S3 object versions and delete markers** before
   deleting the retained release bucket. Delete the retained app log group after any needed evidence export.
5. Delete the old `hostelmate-staging-foundation` and first `hostelmate-staging-edge`
   `ROLLBACK_COMPLETE` stack records after reviewing their retained-resource lists. Deleting a
   stack record alone does not delete resources it previously retained. The first failed DB identifier may
   appear there even though RDS confirms no such database exists.
6. Keep the budget alerts until the final inventory/cost review is clean; optionally delete the budget later.
   The verified SES email identity has no app server attached and can remain for future work. List it as a
   pre-existing staging prerequisite, not an additional running compute resource.
7. Re-run the inventory and inspect EC2 volumes/public IPs, RDS/snapshots/backups, ALB, CloudFront, S3 and
   Secrets Manager. Billing data lags behind resource deletion. Do not assume stopping EC2 stopped all costs.

No cleanup commands run simply because a deployment test fails. Retained resources and any failed stack
must remain in the inventory until explicitly resolved.
