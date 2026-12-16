# Client-IP attribution check (staging, temporary)

**Why:** every per-IP quota (300 logins, 60 OTP requests, 200 OTP verifications per 10 minutes, MFA) keys on
Fastify's `req.ip`. Behind CloudFront → internal ALB → Nginx the app trusts loopback plus the two ALB subnets. Nginx now replaces XFF with the CloudFront-generated viewer address.
If CloudFront's private-origin hop is *not* inside those subnets, `req.ip` is that hop and every visitor shares
one quota. If a forged `X-Forwarded-For` could win, quotas can be dodged. The original chain failed the live check; see the recorded result below.

The probe is `GET /api/_ip-probe`. It exists **only** when `STAGING_IP_PROBE_KEY` (32–128 random letters/digits)
is set, requires that key in an `X-Probe-Key` header, returns only `{"ip": "<req.ip>"}` with `no-store`, and
answers 404 for anything else. Automated tests cover this against simulated proxy chains.

## Steps (operator; do not paste real addresses or the key into Git or chat)

1. Build and deploy this branch to staging as a normal release. Do not run during a live demonstration.
2. Generate a key locally: `python3 -c "import secrets,string;print(''.join(secrets.choice(string.ascii_letters+string.digits) for _ in range(48)))"`
   Keep it in a protected file. Add `STAGING_IP_PROBE_KEY=<key>` to `/etc/hostelmate/app.env` over SSM
   (mode 0600, never on a command line that is logged), then `systemctl restart hostelmate`.
3. **Network A** (e.g. home Wi-Fi): `curl -sS https://checkip.amazonaws.com`, then
   `curl -sS -H "X-Probe-Key: $KEY" https://<staging-domain>.cloudfront.net/api/_ip-probe` and again with
   `-H "X-Forwarded-For: 198.51.100.77"` added.
4. **Network B** (e.g. phone on mobile data): repeat step 3.
5. **Pass only if:** each `ip` equals that network's `checkip` address; the forged `198.51.100.77` never appears;
   A and B give different values. Record only PASS/FAIL.
6. **Remove immediately:** delete the `STAGING_IP_PROBE_KEY` line, restart the service, confirm the endpoint now
   returns 404, and discard the key.

## If it fails
- A private address, the same address from both networks, or any mismatch means **fail**. Inspect the actual
  proxy chain and trust configuration before changing anything. The current inventory places the CloudFront
  origin ENIs in `10.42.10.0/24` and `10.42.11.0/24`, which are already trusted; a failed result is not by
  itself evidence that a subnet should be added. Do not widen `TRUSTED_PROXIES` blindly. Re-run after a reviewed
  proxy/config fix.
- Forged value appears: stop and review the proxy chain before the demo.

## Recorded result — 29 November 2026

**FAIL on both the Mac's original network and its iPhone hotspot.** On each network, the three independent
public-IP checks agreed with one another, but their address did not match the app's `req.ip`. Adding a forged
`X-Forwarded-For: 198.51.100.77` did not change the app's result and the forged value did not appear. No
addresses or probe key were retained. The temporary key and upload object were deleted, the service is healthy,
and an unkeyed request to the probe returns 404. Do not rely on per-IP quotas until the CloudFront → ALB → Nginx
→ app forwarding chain is diagnosed, corrected and rechecked.

## Correction under verification

The ALB appends a public CloudFront edge address to XFF, even with a private VPC origin. The original
private-subnet-only traversal stops there. The edge origin request policy now requests CloudFront-Viewer-Address;
Nginx realip parses its IP:port only from the ALB subnets, and overwrites XFF with that address after the
existing origin-key and HTTPS checks. Missing or malformed viewer addresses fall back to a private peer and
are refused. Public CloudFront ranges are not added to TRUSTED_PROXIES.

`sudo python3 infra/aws/staging/test-proxy.py` exercises the actual installer template on isolated loopback
ports with Nginx: IPv4/IPv6, forged XFF, absent/malformed/private address, origin-key and HTTPS controls.
These tests passed on the staging host without replacing its running configuration. Live verification passed from the Mac on iPhone hotspot and independently from the AWS host: each app IP
matched its public-IP check; spoofed XFF and CloudFront-Viewer-Address did not substitute an address. The
Mac hotspot check additionally forged X-Real-IP and Forwarded. The home Wi-Fi has not been rechecked after
this correction. The probe key and temporary S3 object were deleted, health and CSRF return 200, and the
disabled probe returns 404. AWS header reference:
https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/adding-cloudfront-headers.html

## IPv6 phone networks (6 December 2026)
Phones on mobile data were refused with a 403 while Wi-Fi worked. Cause found by reproduction on the isolated Nginx test:
the installer's Nginx only understood `[IPv6]:port`, and AWS does not document whether `CloudFront-Viewer-Address` brackets IPv6.
An unbracketed `2401:...:port` made the viewer address unreadable, so the request was treated as private and refused.
The installer now extracts the address itself (IPv4, `[IPv6]:port` and unbracketed `IPv6:port`), still requires the private ALB peer,
and `test-proxy.py` covers all three. **Staging must be redeployed (host install) and rechecked from a phone on mobile data.**

## Home Wi-Fi recheck — 16 December 2026

Release `70108dc` (includes the 6 December IPv6 parsing fix). The probe was enabled with a one-time 48-character key (delivered
through a temporary S3 object whose only version was deleted at once; never on a command line or in chat), checked from the
owner's Mac on home Wi-Fi, then removed.

- **Home Wi-Fi, IPv4: PASS.** Two independent public-IP services agreed, and the app's `req.ip` matched them.
- **Home Wi-Fi, IPv6: PASS.** The app's `req.ip` matched an independent IPv6 public-IP check, so CloudFront's unbracketed or
  bracketed IPv6 viewer address is parsed correctly on the live path.
- **Forged headers: PASS on both families.** Forged `X-Forwarded-For` (IPv4 and IPv6), `X-Real-IP`, `Forwarded` and
  `CloudFront-Viewer-Address` (IPv4 and IPv6) never replaced the real address: 12 of 12 attempts.
- **Second network: not run.** The owner chose to skip the iPhone-hotspot-on-mobile-data run, so this session did not compare two
  networks, and mobile-data access after the IPv6 fix is still unconfirmed. The 29 November hotspot and AWS-host runs passed before
  that fix.
- Removed: the key line deleted (environment file byte-identical to before, mode 600), API restarted (0 restarts since), keyed and
  unkeyed probe both 404; health, ready and CSRF 200; local key files deleted. No addresses or key were recorded.

Still open: a phone on mobile data, and behaviour with many students behind one shared campus IP (per-IP quotas would be shared).

