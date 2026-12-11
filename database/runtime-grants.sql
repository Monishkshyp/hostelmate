-- Run with psql as the migration/owner role against a DEDICATED application database.
-- Existing login role supplied with -v runtime_role=hostelmate_runtime. Never pass passwords here.
-- This deliberately does not create users or grant future tables automatically.
\set ON_ERROR_STOP on
SELECT format('REVOKE CREATE, TEMPORARY ON DATABASE %I FROM PUBLIC',current_database()) \gexec
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
SELECT format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', :'runtime_role') \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO %I',current_database(),:'runtime_role') \gexec
SELECT format('GRANT USAGE ON SCHEMA public TO %I',:'runtime_role') \gexec
SELECT format('GRANT SELECT,INSERT,UPDATE,DELETE ON hostels,students,student_assignments,approved_accounts,accounts,email_otps,sessions,duty_assignments,kiosks,enrolment_codes,enrolment_sessions,gate_pins,daily_declarations,approved_leaves,calendar_days,notifications,notification_receipts,followup_notes,demo_clock,mess_announcements,outpasses,complaints,bus_trips,bus_requests,push_subscriptions,push_outbox,auth_rate_limits,otp_subjects,admin_mfa,mfa_recovery_codes,auth_failure_limits,email_outbox,security_counters TO %I',:'runtime_role') \gexec
SELECT format('GRANT SELECT,INSERT ON gate_events,audit_log TO %I',:'runtime_role') \gexec
SELECT format('GRANT SELECT,DELETE ON dev_outbox TO %I',:'runtime_role') \gexec
SELECT format('GRANT SELECT ON schema_migrations TO %I',:'runtime_role') \gexec
SELECT format('GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO %I',:'runtime_role') \gexec
