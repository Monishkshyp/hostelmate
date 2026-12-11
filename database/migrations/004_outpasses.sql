-- One open pass per student. Creation is not a physical departure or an institutional approval.
CREATE TABLE outpasses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES students(id),
  hostel_id text NOT NULL REFERENCES hostels(id),
  room text NOT NULL,
  client_id text NOT NULL,
  contact_phone text NOT NULL,
  destination text NOT NULL,
  purpose text NOT NULL,
  companion_name text,
  companion_phone text,
  planned_out timestamptz NOT NULL,
  planned_in timestamptz NOT NULL CHECK(planned_in > planned_out),
  status text NOT NULL DEFAULT 'created' CHECK(status IN ('created','departed','returned','cancelled','expired')),
  created_at timestamptz NOT NULL,
  departed_at timestamptz,
  returned_at timestamptz,
  cancelled_at timestamptz,
  UNIQUE(student_id, client_id),
  CHECK((status IN ('departed','returned')) = (departed_at IS NOT NULL)),
  CHECK((status = 'returned') = (returned_at IS NOT NULL))
);
CREATE UNIQUE INDEX one_open_outpass ON outpasses(student_id) WHERE status IN ('created','departed');
CREATE INDEX outpasses_hostel_time ON outpasses(hostel_id,created_at DESC);

ALTER TABLE gate_events DROP CONSTRAINT gate_events_action_check;
ALTER TABLE gate_events ADD CONSTRAINT gate_events_action_check
  CHECK(action IN ('OUT_COLLEGE','IN_HOSTEL','OUTPASS_DEPARTURE','OUTPASS_RETURN'));
ALTER TABLE gate_events ADD COLUMN outpass_id uuid REFERENCES outpasses(id);
ALTER TABLE gate_events ADD CONSTRAINT outpass_event_reference
  CHECK((action IN ('OUTPASS_DEPARTURE','OUTPASS_RETURN')) = (outpass_id IS NOT NULL));
CREATE UNIQUE INDEX one_outpass_movement ON gate_events(outpass_id,action) WHERE outpass_id IS NOT NULL;
