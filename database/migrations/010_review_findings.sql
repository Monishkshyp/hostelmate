ALTER TABLE auth_failure_limits ADD COLUMN locked_until timestamptz;
ALTER TABLE security_counters DROP CONSTRAINT security_counters_event_check;
ALTER TABLE security_counters ADD CONSTRAINT security_counters_event_check
 CHECK(event IN ('login_failed','mfa_failed','auth_throttled','gate_throttled','access_denied','server_error','otp_failed'));
