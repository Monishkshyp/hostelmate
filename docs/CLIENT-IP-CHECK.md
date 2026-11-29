# Client-IP attribution check (staging, temporary)

**Why:** every per-IP quota (300 logins, 60 OTP requests, 200 OTP verifications per 10 minutes, MFA) keys on
Fastify's `req.ip`. Behind CloudFront → internal ALB → Nginx the app trusts loopback plus the two ALB subnets.
If CloudFront's private-origin hop is *not* inside those subnets, `req.ip` is that hop and every visitor shares
one quota. If a forged `X-Forwarded-For` could win, quotas can be dodged. Neither has been measured live.

The probe is `GET /api/_ip-probe`. It exists **only** when `STAGING_IP_PROBE_KEY` (32–128 random letters/digits)
is set, requires that key in an `X-Probe-Key` header, returns only `{"ip": "<req.ip>"}` with `no-store`, and
answers 404 for anything else. Automated tests cover this against simulated proxy chains.

## Steps (operator; do not paste real addresses or the key into Git or chat)

1. Build and deploy this branch to staging as a normal release. Do not run during a live demonstration.
2. Generate a key locally: `python3 -c "import secrets,string;print(''.join(secrets.choice(string.ascii_letters+string.digits) for _ in range(48)))"`
   Keep it in a protected file. Add `STAGING_IP_PROBE_KEY=<key>` to `/etc/hostelmate/app.env` over SSM
   (mode 0600, never on a command line that is logged), then `systemctl restart hostelmate`.
3. **Network A** (e.g. home Wi-Fi): `curl -sS https://checkip.amazonaws.com`, then
   `curl -sS -H "X-Probe-Key: $KEY" https://dsl442alyrkha.cloudfront.net/api/_ip-probe` and again with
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
