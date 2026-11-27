-- 004 is reserved by the separate outpass branch. This migration is independently additive.
CREATE TABLE auth_rate_limits (
  key_hash text PRIMARY KEY,
  hits integer NOT NULL CHECK(hits > 0),
  window_started timestamptz NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX auth_rate_limits_expiry ON auth_rate_limits(expires_at);
-- Serialize issuance and verification, including resends, for each email subject.
CREATE TABLE otp_subjects (key_hash text PRIMARY KEY);
CREATE INDEX email_otps_live_lookup ON email_otps(email,created_at DESC) WHERE consumed_at IS NULL;
