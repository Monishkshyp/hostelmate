# AWS Free-plan staging results — 29 November 2026

Public app: **https://dsl442alyrkha.cloudfront.net**.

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
