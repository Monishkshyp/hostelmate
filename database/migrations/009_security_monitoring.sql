-- Aggregate by UTC database hour and fixed event enum; never store attacker-controlled labels/PII.
CREATE TABLE security_counters (
 bucket timestamptz NOT NULL,
 event text NOT NULL CHECK(event IN ('login_failed','mfa_failed','auth_throttled','gate_throttled','access_denied','server_error')),
 hits bigint NOT NULL CHECK(hits>0),
 PRIMARY KEY(bucket,event)
);
