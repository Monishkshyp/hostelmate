CREATE TABLE auth_failure_limits (
 key_hash text PRIMARY KEY,
 hits integer NOT NULL DEFAULT 0 CHECK(hits>=0),
 expires_at timestamptz NOT NULL
);
CREATE TABLE email_outbox (
 id uuid PRIMARY KEY,
 payload text,
 credential_kind text NOT NULL CHECK(credential_kind IN ('otp','pin')),
 credential_id uuid NOT NULL,
 expires_at timestamptz NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','sent','failed','expired')),
 attempts integer NOT NULL DEFAULT 0,
 available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 lease_token uuid,
 lease_until timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 completed_at timestamptz
);
CREATE INDEX email_outbox_pending ON email_outbox(available_at) WHERE status IN ('pending','sending');
CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log
 FOR EACH ROW EXECUTE FUNCTION gate_events_immutable();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log
 FOR EACH STATEMENT EXECUTE FUNCTION gate_events_immutable();
