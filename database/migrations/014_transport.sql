-- 014_transport: college bus module (transport in-charge role, daily trips, student seat requests).
-- The transport in-charge is college-wide (no hostel), like an administrator.
DO $$
DECLARE c record;
BEGIN
  -- Replace the role/hostel rules on the allow-list so 'transport' is accepted. Looked up by table so the
  -- generated constraint names do not matter on any Postgres version.
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'approved_accounts'::regclass AND contype = 'c' LOOP
    EXECUTE format('ALTER TABLE approved_accounts DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE approved_accounts ADD CONSTRAINT approved_accounts_role_check CHECK (role IN ('student','security','mess','admin','transport'));
ALTER TABLE approved_accounts ADD CONSTRAINT approved_accounts_student_rule CHECK ((role = 'student') = (student_id IS NOT NULL));
ALTER TABLE approved_accounts ADD CONSTRAINT approved_accounts_hostel_rule CHECK (role IN ('admin','student','transport') OR hostel_id IS NOT NULL);

CREATE TABLE bus_trips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_date date NOT NULL,
  departs time NOT NULL,
  kind text NOT NULL CHECK (kind IN ('regular','extra')),
  status text NOT NULL CHECK (status IN ('open','confirmed','cancelled','departed','arrived')),
  capacity integer NOT NULL CHECK (capacity BETWEEN 1 AND 200),
  min_riders integer NOT NULL DEFAULT 0 CHECK (min_riders BETWEEN 0 AND 200),
  delay_minutes integer NOT NULL DEFAULT 0 CHECK (delay_minutes BETWEEN 0 AND 180),
  note text CHECK (note IS NULL OR char_length(note) <= 200),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  updated_by uuid REFERENCES accounts(id),
  UNIQUE (trip_date, departs)
);

CREATE TABLE bus_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id uuid NOT NULL REFERENCES bus_trips(id),
  student_id uuid NOT NULL REFERENCES students(id),
  trip_date date NOT NULL,
  destination text NOT NULL CHECK (char_length(destination) BETWEEN 2 AND 60),
  status text NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','cancelled')),
  cancelled_by text CHECK (cancelled_by IN ('student','in-charge','trip')),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  cancelled_at timestamptz,
  CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))
);
-- Backstop for the rule: one active seat per student per day.
CREATE UNIQUE INDEX bus_one_seat_per_day ON bus_requests (student_id, trip_date) WHERE status = 'booked';
CREATE INDEX bus_requests_trip ON bus_requests (trip_id, status);
