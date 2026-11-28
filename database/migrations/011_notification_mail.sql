-- Security notifications (for example, 'password changed') use the same encrypted, leased outbox as credentials.
ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_credential_kind_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_credential_kind_check CHECK(credential_kind IN ('otp','pin','notice'));
