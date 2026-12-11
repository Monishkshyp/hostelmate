ALTER TABLE sessions ADD COLUMN password_verified_at timestamptz;
ALTER TABLE sessions ADD COLUMN email_proved_at timestamptz;
ALTER TABLE sessions ADD COLUMN mfa_verified_at timestamptz;
ALTER TABLE sessions ADD COLUMN mfa_version integer;
CREATE TABLE admin_mfa (
 account_id uuid PRIMARY KEY REFERENCES accounts(id),
 secret_cipher text,
 pending_cipher text,
 pending_session uuid REFERENCES sessions(id),
 pending_expires_at timestamptz,
 version integer NOT NULL DEFAULT 0,
 last_counter bigint NOT NULL DEFAULT -1
);
CREATE TABLE mfa_recovery_codes (
 account_id uuid NOT NULL REFERENCES accounts(id),
 code_hash text NOT NULL,
 used_at timestamptz,
 PRIMARY KEY(account_id,code_hash)
);
ALTER TABLE kiosks ADD COLUMN key_epoch integer NOT NULL DEFAULT 1;
ALTER TABLE kiosks ADD COLUMN disabled boolean NOT NULL DEFAULT false;
