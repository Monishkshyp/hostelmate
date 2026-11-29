# Staging verification plan

The 29 November 2026 Free-plan deployment is online. See [recorded results](AWS-STAGING-RESULTS.md)
for the checks actually passed and remaining production/rollout limits. This checklist remains the
acceptance standard; an unchecked item is not implied complete by the public URL.

Deploy from the reviewed security stack plus the staging-readiness follow-up branch. Main remains
unchanged until the owner approves the ordered security merges. Use fictional records and a distinct
staging database, host secret and email setup; never copy the laptop's runtime database or pairing keys.

## Access and preparation — 29 November 2026

- The existing `hostelmate` CLI login now passes STS identity verification in ap-southeast-2.
  The separate AWS connector still needs reauthentication; CLI access is the working deployment path.
- Regional EC2, ALB, RDS and CloudFormation inventory checks found no active resources in those
  checked categories. App Runner access is denied by the project's service policy; do not switch
  plans or attempt to bypass it.
- The project reports an active Free plan with US$100 credits, expiring 27 May 2027. Credits are
  not a spending cap or proof that every proposed charge is covered.
- The owner's chosen SES email identity is verified. The address stays outside Git. SES remains
  in sandbox mode: recipients must be verified; live application OTP/notice delivery is still untested.
- The owner selected an AWS-provided URL and detailed AWS explanations. Review the concrete
  [AWS staging proposal](AWS-STAGING-PLAN.md), costs and TLS limitation before paid provisioning.
- The original seven-day RDS request failed and rolled back. The owner approved a Free-plan-only retry
  with fictional data and one-day staging backup retention (the maximum AWS accepted; two days was refused).
  A monthly gross-usage budget has verified US$1/US$5 thresholds and the approved email recipient.
- Provisioning is complete and the public app is online. See [recorded results](AWS-STAGING-RESULTS.md)
  for the checks that passed and the [deployment runbook](../infra/aws/staging/README.md).
- **Client-IP attribution through CloudFront, ALB and Nginx is not verified.** The two-network probe returned
  an address different from three public-IP services on both the Mac's original network and its iPhone hotspot;
  a forged forwarding header did not affect the result. The temporary key has been removed. Do not rely on
  per-IP quotas until the proxy chain is diagnosed and the two-network procedure in
  [CLIENT-IP-CHECK.md](CLIENT-IP-CHECK.md) passes.

## Deployment contract

- Pin Node 24.22.3 and run one Fastify API instance; the live event bus is in process.
- Set APP_ENV=production explicitly, PUBLIC_ORIGIN to the exact HTTPS staging origin and TRUSTED_PROXIES
  to the actual ALB subnet CIDRs. Restrict target ingress to the intended proxy path.
- Supply a separate stable APP_SECRET through protected host configuration. Keep it and database/email
  credentials out of source, command output, browser bundles, logs and PRs.
- Configure durable PostgreSQL with certificate-verified TLS. Use the owner/migration role to apply all
  required migrations, including 011, before starting the application. Run the API with its restricted
  runtime role; do not grant it migration privileges or leave owner credentials available to the app.
- Configure EMAIL_PROVIDER=ses, the verified sending identity and its actual region. Use a host IAM role
  scoped to sending from that identity. Keep development mailbox access unavailable.

## Evidence required from the real staging environment

1. Public HTTPS URL loads from a different network. Plain HTTP redirects/rejects as intended; session
   cookies have the expected __Host-, Secure, HttpOnly and SameSite attributes.
2. Through the actual ALB/CloudFront path, distinct known clients produce the expected client IP and
   HTTPS scheme; untrusted forwarding headers cannot substitute for the trusted proxy boundary.
3. Owner applies 011; restricted runtime startup passes, runtime DDL is refused, database TLS validates
   the real server identity/CA, and a deliberately wrong CA is refused in an isolated probe.
4. Deliver an OTP and a password-change notice through real SES to a verified test recipient; check inbox
   receipt and delivery failures/bounces. Queue acceptance alone is insufficient.
5. Repeat guard duty, identifier/gate lockout and unlock, SSE beyond 15 seconds, and reconnect/restart
   flows through the public origin. Verify session, database and queued action persistence.
6. Exercise realistic morning traffic with a shared campus IP. The current per-IP limits are 300 login
   attempts, 60 OTP requests and 200 OTP verifications per 10 minutes. Measure refusal rates and password
   work/DB capacity; do not raise quotas without reviewing their abuse limits and repeating tests.
7. Record deployment IDs, exact source commit, configured proxy CIDRs, Node version, test outcomes,
   encrypted backup/restore evidence and rollback/shutdown procedures. Exclude secrets and real identities.

## Known limits

PIN plus room/roll is two knowledge factors, not MFA. OTP caps can delay an individual's email-code
sign-in. A remembered-browser cookie is not device attestation, and shared-IP admission limits still
apply. A new browser can be refused during a targeted lock. Single API instance only. Real ALB/CloudFront,
SES inbox delivery and production database TLS are unverified until the above checks actually pass.

Mess announcement limits, approved-leave date caps, breached-password checks, HSTS/CSP tightening and
a Dockerfile pinned to Node 24 remain follow-ups after the 16 December demo.
