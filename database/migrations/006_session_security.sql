-- Invalidate in-flight password sign-ins and pre-revocation OTPs without locking OTP rows after accounts.
ALTER TABLE accounts ADD COLUMN session_epoch integer NOT NULL DEFAULT 0;
ALTER TABLE email_otps ADD COLUMN session_epoch integer NOT NULL DEFAULT 0;
CREATE INDEX sessions_live_account ON sessions(account_id) WHERE revoked_at IS NULL;
-- Shorten existing staff sessions too; idle expiry is checked against last_seen_at on every authorization.
UPDATE sessions s SET expires_at=LEAST(s.expires_at,s.created_at+
 CASE a.role WHEN 'admin' THEN interval '8 hours' WHEN 'security' THEN interval '12 hours'
 WHEN 'mess' THEN interval '12 hours' ELSE interval '30 days' END)
 FROM accounts a WHERE a.id=s.account_id;
