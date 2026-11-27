-- 001_init: foundation + first vertical slice
-- (registration -> guard authorisation -> gate PIN -> departure -> dashboards)
-- Timestamps are stored as timestamptz (UTC). Rule evaluation uses Asia/Kolkata in application code.

CREATE TABLE hostels (
  id        text PRIMARY KEY,
  name      text NOT NULL,
  has_mess_scope boolean NOT NULL DEFAULT false
);

-- One permanent internal ID per student; official_id links the college's stable identifier.
CREATE TABLE students (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  official_id text NOT NULL UNIQUE,
  roll_no     text NOT NULL UNIQUE,
  name        text NOT NULL,
  email       text NOT NULL UNIQUE CHECK (email = lower(email)),
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active','checked_out')),
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Dated assignments, separate from the student and from any account.
CREATE TABLE student_assignments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id    uuid NOT NULL REFERENCES students(id),
  hostel_id     text NOT NULL REFERENCES hostels(id),
  room          text NOT NULL,
  effective_from timestamptz NOT NULL DEFAULT now(),
  effective_to   timestamptz
);
CREATE UNIQUE INDEX one_current_assignment ON student_assignments(student_id) WHERE effective_to IS NULL;

-- Server-side allow-list: only these emails can ever get access, and the role comes from here.
CREATE TABLE approved_accounts (
  email      text PRIMARY KEY CHECK (email = lower(email)),
  role       text NOT NULL CHECK (role IN ('student','security','mess','admin')),
  student_id uuid REFERENCES students(id),
  hostel_id  text REFERENCES hostels(id),
  CHECK ((role = 'student') = (student_id IS NOT NULL)),
  CHECK (role = 'admin' OR role = 'student' OR hostel_id IS NOT NULL)
);

CREATE TABLE accounts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email            text NOT NULL UNIQUE CHECK (email = lower(email)),
  role             text NOT NULL,
  student_id       uuid REFERENCES students(id),
  hostel_id        text REFERENCES hostels(id),
  password_hash    text,                       -- scrypt hash only; never a plaintext password
  email_verified_at timestamptz NOT NULL,
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE email_otps (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email       text NOT NULL,
  code_hash   text NOT NULL,                   -- HMAC of the code, never the code itself
  expires_at  timestamptz NOT NULL,
  attempts    int NOT NULL DEFAULT 0,
  consumed_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_otps_email ON email_otps(email, created_at DESC);

CREATE TABLE sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash   text NOT NULL UNIQUE,
  account_id   uuid NOT NULL REFERENCES accounts(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  password_reset_ok_until timestamptz,         -- set after a fresh email OTP; allows (re)setting the password
  user_agent   text,
  revoked_at   timestamptz
);

-- Shared security accounts: exactly one active duty session per hostel.
CREATE TABLE duty_assignments (
  hostel_id  text PRIMARY KEY REFERENCES hostels(id),
  session_id uuid NOT NULL REFERENCES sessions(id),
  account_id uuid NOT NULL REFERENCES accounts(id),
  started_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE kiosks (
  id         text PRIMARY KEY,
  hostel_id  text NOT NULL REFERENCES hostels(id),
  name       text NOT NULL,
  key_hash   text NOT NULL,                    -- HMAC of the kiosk pairing key
  last_seen_at timestamptz
);

-- First-time enrolment: short-lived student code -> guard redeems -> guard authorises -> kiosk completes.
CREATE TABLE enrolment_codes (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id   uuid NOT NULL REFERENCES students(id),
  code_hash    text NOT NULL,
  expires_at   timestamptz NOT NULL,           -- 5 minutes
  redeemed_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX enrolment_codes_hash ON enrolment_codes(code_hash);

CREATE TABLE enrolment_sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id   uuid NOT NULL REFERENCES students(id),
  hostel_id    text NOT NULL REFERENCES hostels(id),
  kiosk_id     text REFERENCES kiosks(id),     -- bound at authorisation
  status       text NOT NULL CHECK (status IN ('redeemed','authorised','completed','expired','cancelled')),
  redeemed_by_session uuid REFERENCES sessions(id),
  authorised_by_session uuid REFERENCES sessions(id),
  authorised_at timestamptz,
  expires_at   timestamptz NOT NULL,           -- separate controlled timeout, not the 5-minute code expiry
  completed_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_open_enrolment_per_student ON enrolment_sessions(student_id) WHERE status IN ('redeemed','authorised');

-- pin_hmac is HMAC(server secret, PIN). Unique among non-revoked PINs so a PIN identifies one student.
CREATE TABLE gate_pins (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id    uuid NOT NULL REFERENCES students(id),
  pin_hmac      text NOT NULL,
  status        text NOT NULL CHECK (status IN ('pending','active','revoked')),
  enrolment_session_id uuid REFERENCES enrolment_sessions(id),
  issued_at     timestamptz NOT NULL DEFAULT now(),
  activated_at  timestamptz,
  revoked_at    timestamptz
);
CREATE UNIQUE INDEX gate_pin_unique_live ON gate_pins(pin_hmac) WHERE status <> 'revoked';
CREATE UNIQUE INDEX one_pending_pin_per_student ON gate_pins(student_id) WHERE status = 'pending';
CREATE UNIQUE INDEX one_active_pin_per_student ON gate_pins(student_id) WHERE status = 'active';

-- Append-only gate events. occurred_at (kiosk clock) is kept apart from received_at (server clock).
CREATE TABLE gate_events (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_event_id text NOT NULL,
  kiosk_id     text NOT NULL REFERENCES kiosks(id),
  hostel_id    text NOT NULL REFERENCES hostels(id),       -- hostel of the gate
  student_id   uuid NOT NULL REFERENCES students(id),
  assigned_hostel_id text REFERENCES hostels(id),          -- student's assignment at event time
  action       text NOT NULL CHECK (action IN ('OUT_COLLEGE','IN_HOSTEL')),
  destination  text,
  occurred_at  timestamptz NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT now(),
  verification_method text NOT NULL DEFAULT 'Demo PIN verification',
  flags        jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (kiosk_id, client_event_id)                       -- retries/duplicates collapse to one event
);
CREATE INDEX gate_events_student ON gate_events(student_id, occurred_at DESC);
CREATE INDEX gate_events_hostel ON gate_events(hostel_id, occurred_at DESC);

CREATE FUNCTION gate_events_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'gate_events is append-only; record an attributed correction instead';
END $$ LANGUAGE plpgsql;
CREATE TRIGGER gate_events_no_update BEFORE UPDATE OR DELETE ON gate_events
  FOR EACH ROW EXECUTE FUNCTION gate_events_immutable();

-- Actions are logged against the shared hostel account + session; no individual guard identity is claimed.
CREATE TABLE audit_log (
  id          bigserial PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT now(),
  actor_account_id uuid REFERENCES accounts(id),
  actor_session_id uuid,
  hostel_id   text,
  student_id  uuid,
  action      text NOT NULL,
  details     jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- DEVELOPMENT email transport only. A real provider adapter replaces this (see docs/STATUS.md).
CREATE TABLE dev_outbox (
  id         bigserial PRIMARY KEY,
  to_email   text NOT NULL,
  subject    text NOT NULL,
  body       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
