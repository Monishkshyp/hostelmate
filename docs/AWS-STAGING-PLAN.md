# AWS staging proposal — 29 November 2026

Status: the owner approved staging, then explicitly required keeping the AWS Free plan after AWS
refused seven-day backup retention. The Free-plan revision uses fictional test data only. Infrastructure
implementation and live verification progress are recorded in the staging runbook. Deploy the reviewed security stack on a staging branch; keep main
and the laptop demo unchanged. Use fictional records and a fresh database, never a copy of live data.

## Proposed resources and purpose

| Resource | Proposed configuration | Purpose |
| --- | --- | --- |
| CloudFront | Default AWS HTTPS domain, private VPC origin, caching disabled | Public URL reachable outside the local Wi-Fi |
| Application Load Balancer | Internal, two private subnets | Test the actual trusted-proxy path reviewed in the security PRs |
| EC2 | One Linux t3.small, Node 24.22.3, encrypted 20 GB gp3 | Run the existing frontend and Fastify API together |
| RDS PostgreSQL | One db.t4g.micro, Single-AZ, encrypted 20 GB gp3 | Durable database independent of the app host |
| Secrets Manager | Separate application, runtime DB, owner DB and origin credentials | Keep secret values outside source and release archives |
| S3 | Private encrypted versioned release bucket | Store the exact reviewed release artifact |
| CloudWatch | Short log retention, health alarms | Diagnose failures without recording credentials or request bodies |
| SES | Existing verified email identity, sandbox | Deliver staging OTPs and password-change notices to verified recipients |

Use ap-southeast-2 for regional resources. CloudFront is global. Select a supported current PostgreSQL
minor version and verify instance/storage availability before creating the change set. No automatic
plan upgrade, reservation, Savings Plan, NAT gateway, multi-instance scaling or paid Shield Advanced.
Any additional service requires a revised cost/resource proposal.

The lower-cost alternative is to omit the ALB and use a direct private EC2 VPC origin. That saves roughly
US$18–24/month at the assumptions below, but does not exercise the real ALB deployment requirement. The
proposed configuration retains the ALB for that reason. Single-AZ and one API host are staging limits,
not a highly available production architecture.

## Traffic and credential boundaries

The proposed path is phone → CloudFront HTTPS → internal ALB → Nginx → loopback Fastify. The default
AWS URL supplies the browser certificate. The private CloudFront VPC-origin path removes a public
origin listener; it does not automatically encrypt the HTTP hops inside the VPC. Those private HTTP
hops must be explicitly recorded and reviewed before implementation. Database connections separately
require verified TLS. Do not describe this proposal as TLS on every hop.

CloudFront's default certificate forces the `TLSv1` security policy, even if a stricter value is supplied
in a template. Current browsers can negotiate modern TLS, but old TLS clients are not excluded at the
handshake. This is an AWS-provided-domain limitation, not something an app setting fixes. A custom
domain/certificate and modern minimum policy are the preferred next step before official student data. Production backup retention must be reviewed separately and must not inherit
the reduced Free-plan staging setting.
Do not mark strict viewer TLS or an encrypted origin path verified without demonstrating them.

Security requirements for the eventual implementation:

- Disable caching for every application path, forward cookies/query strings and the viewer Host/Origin,
  and preserve CSRF headers. Ensure no user-specific response is stored at the edge.
- Keep SSE buffering/compression off along the streaming path; each idle timeout must exceed the
  25-second heartbeat. Run exactly one API process/instance because events use an in-process bus.
- Limit ALB ingress to the CloudFront VPC-origin service-managed security group. Limit the EC2 web
  port to the ALB security group. Limit DB ingress to the EC2 security group. No public SSH or DB ports.
- The EC2 host may have one public IPv4 for outbound installation/SSM without public inbound rules.
  This avoids a NAT gateway; it does not make the app listener public. Require IMDSv2 and a host IAM role.
- Preserve production HTTPS enforcement. Any proxy reconstruction of the original scheme must be
  tied to the verified CloudFront path and origin credential; never trust a client-supplied header alone.
  Verify the full X-Forwarded-For chain with spoofed headers before enabling sign-in.
- Set APP_ENV=production, an exact PUBLIC_ORIGIN and narrowly scoped TRUSTED_PROXIES, including loopback
  only if Nginx runs locally. Keep development mailbox access unavailable and existing cookie controls.
- The app role may read only runtime secrets and its release prefix, plus SES sending from the verified
  identity. It must not be able to read the owner/migration credential. Do not attach account-wide access.
- Apply all migrations, including 011, as the owner before app startup. Use an operator-controlled
  SSM tunnel with certificate-verified DB identity for migration; do not hand owner credentials to the host.
  Start the API with the restricted runtime role and verify that DDL is refused.
- Store APP_SECRET, database passwords and the origin credential outside Git, terminal output, user data,
  process arguments and browser bundles. Generate new staging values. Keep the real SES address private.
- Keep EC2 CPU credit mode standard to avoid surplus credit charges. Disable unapproved RDS storage
  autoscaling. Require a fresh estimate before resizing either instance or storage.
- For this Free-plan staging environment only, use the longest automatic backup retention AWS accepts
  (initial retry: one day; verify the live setting and the next higher value), with encryption and deletion protection. Retain stateful resources
  on stack replacement/deletion; require an explicit cleanup decision for retained billable resources.

## Cost estimate

Prices checked against AWS's On-Demand Price List on 29 November 2026 for Sydney. Estimate assumes
730 hours/month, no discounts/credits applied, 20 GB on each disk, one public IPv4, four secrets and up
to one average ALB LCU. Actual LCU consumption is measured, not a fixed allowance or spend limit.

| Component | Unit price checked | Approx. US$/month |
| --- | --- | ---: |
| EC2 t3.small Linux | $0.0264/hour | 19.27 |
| EC2 gp3 disk | $0.096/GB-month × 20 | 1.92 |
| RDS db.t4g.micro PostgreSQL Single-AZ | $0.025/hour | 18.25 |
| RDS gp3 storage | $0.138/GB-month × 20 | 2.76 |
| Internal ALB | $0.0252/hour | 18.40 |
| ALB capacity, illustrative 1 average LCU | $0.008/LCU-hour | 5.84 |
| One public IPv4 | $0.005/hour | 3.65 |
| Four Secrets Manager secrets | $0.40/secret-month | 1.60 |
| Subtotal at these assumptions | | **71.69** |

Allow **US$75–85/month** for a lightly used staging installation, before tax, with additional variable
charges for CloudFront, cross-AZ traffic, requests, SES, storage, logs and backup overages as applicable.
This is a planning range, not a quote or guaranteed maximum. At the same usage, 17 days is roughly
US$42–48 before tax; keeping resources after the demo continues billing. Recheck prices before creation.

The project currently reports US$100 promotional credits and an active Free plan. Eligible charges can
consume these credits; no assumption is made that every charge is eligible. Do not silently upgrade the
plan. A monthly gross-usage AWS Budget is configured with separate actual-cost email alerts above US$1 and
US$5, excluding credits/refunds. Readback verified both thresholds and the approved recipient. This tracks
credit consumption as well as uncovered usage; it is not evidence that an email reached the inbox.
Alerts are not an automatic spending stop. Agree the review/cleanup date with the owner after deployment.

Stopping EC2 alone does not stop ALB, RDS storage, secrets or retained-resource charges. Stopping RDS
also does not eliminate its storage/backup charges. Deletion/cleanup needs a separate reviewed plan
that preserves the required backup and explicitly removes unwanted retained resources.

## Deployment sequence and acceptance

1. Confirm this resource/cost proposal and the RDS PostgreSQL service choice with the owner.
2. Prepare the CloudFormation templates, least-privilege roles and release/bootstrap tooling on the
   staging branch. Review the change set before execution. No auto-migration with runtime credentials.
   Install missing local validators only with consent. Report cfn-lint, cfn-guard and AWS account-aware
   validation separately; neither templates nor these validations have been completed yet.
3. Create the private network, credentials and database; migrate using the operator role. Create the
   app host, internal ALB and CloudFront distribution; publish only the reviewed release artifact.
4. Set the exact issued URL and proxy CIDRs in protected configuration, start one production API,
   and verify the origin cannot be reached outside the intended proxy path.
5. Run every check in [STAGING-VERIFICATION](STAGING-VERIFICATION.md): external-network access,
   cookie/CSRF/proxy spoofing, owner/runtime separation, valid and invalid DB CA, live SES inbox receipt,
   guard lock/unlock, SSE/reconnect/restart, shared-IP traffic and backup/restore.
6. Record the exact commit/resource IDs and outcomes without secrets. Only then reconsider the ordered
   security-stack merges into main. A public URL alone does not establish production readiness.

Before any failed migration rollback, restore into a fresh isolated database and verify it. Do not run
older application code against an incompatible new schema or automatically run destructive down-migrations.
The existing laptop demo remains the fallback until staging passes. Do not claim pending tests succeeded.

## Sources

- [CloudFront private VPC origins](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-vpc-origins.html)
- [Default certificate and TLS policy](https://docs.aws.amazon.com/cloudfront/latest/APIReference/API_ViewerCertificate.html)
- [EC2 On-Demand pricing](https://aws.amazon.com/ec2/pricing/on-demand/)
- [RDS PostgreSQL pricing](https://aws.amazon.com/rds/postgresql/pricing/)
- [Elastic Load Balancing pricing](https://aws.amazon.com/elasticloadbalancing/pricing/)
- [EBS pricing](https://aws.amazon.com/ebs/pricing/)
- [Public IPv4 pricing](https://aws.amazon.com/vpc/pricing/)
- [Secrets Manager pricing](https://aws.amazon.com/secrets-manager/pricing/)
- [CloudFront pricing](https://aws.amazon.com/cloudfront/pricing/)
