-- Daily obligations are separate from physical-presence estimates and immutable gate events.
CREATE TABLE daily_declarations (
  student_id uuid NOT NULL REFERENCES students(id),
  day date NOT NULL,
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL,
  timely boolean NOT NULL,
  PRIMARY KEY(student_id, day)
);
CREATE TABLE approved_leaves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES students(id),
  starts_on date NOT NULL,
  ends_on date NOT NULL CHECK (ends_on >= starts_on),
  reference text NOT NULL,
  recorded_by uuid NOT NULL REFERENCES accounts(id),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz
);
CREATE INDEX approved_leaves_student_dates ON approved_leaves(student_id, starts_on, ends_on) WHERE cancelled_at IS NULL;
CREATE TABLE calendar_days (
  day date PRIMARY KEY,
  college_day boolean NOT NULL,
  reason text NOT NULL,
  updated_by uuid NOT NULL REFERENCES accounts(id)
);
CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  audience text NOT NULL CHECK (audience IN ('student','security','mess','admin')),
  student_id uuid REFERENCES students(id),
  hostel_id text REFERENCES hostels(id),
  dedupe_key text NOT NULL UNIQUE,
  kind text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL,
  due_at timestamptz,
  resolved_at timestamptz,
  CHECK ((audience='student') = (student_id IS NOT NULL))
);
CREATE INDEX notifications_student ON notifications(student_id, created_at DESC) WHERE resolved_at IS NULL;
CREATE INDEX notifications_hostel_role ON notifications(hostel_id, audience, created_at DESC) WHERE resolved_at IS NULL;
CREATE TABLE notification_receipts (
  notification_id uuid NOT NULL REFERENCES notifications(id),
  account_id uuid NOT NULL REFERENCES accounts(id),
  read_at timestamptz,
  snoozed_until timestamptz,
  PRIMARY KEY(notification_id, account_id)
);
CREATE TABLE followup_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES students(id),
  hostel_id text NOT NULL REFERENCES hostels(id),
  day date NOT NULL,
  note text NOT NULL CHECK(length(note) BETWEEN 1 AND 500),
  actor_account_id uuid NOT NULL REFERENCES accounts(id),
  created_at timestamptz NOT NULL
);
CREATE INDEX followup_notes_hostel_day ON followup_notes(hostel_id, day);
-- Demo clock is deliberately unavailable in production.
CREATE TABLE demo_clock (singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), instant timestamptz NOT NULL);
CREATE INDEX assignments_hostel_current ON student_assignments(hostel_id, student_id) WHERE effective_to IS NULL;
ALTER TABLE enrolment_codes ADD COLUMN kiosk_id text REFERENCES kiosks(id);
CREATE TABLE mess_announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), hostel_id text NOT NULL REFERENCES hostels(id),
  meal text NOT NULL CHECK(meal IN ('breakfast','lunch','dinner')), client_id text NOT NULL,
  created_at timestamptz NOT NULL, created_by uuid NOT NULL REFERENCES accounts(id), UNIQUE(hostel_id,client_id)
);
CREATE INDEX mess_announcements_hostel_time ON mess_announcements(hostel_id,created_at DESC);
