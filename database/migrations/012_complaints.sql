-- 012_complaints: persistent hostel complaints (student submission/history/reopen, guard status updates).
-- 004 stays reserved for the outpass migration (PR #7); this is the next free number after 011.
CREATE TABLE complaints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES students(id),
  hostel_id text NOT NULL REFERENCES hostels(id),
  room text NOT NULL,
  client_id text NOT NULL CHECK (client_id ~ '^[-A-Za-z0-9_]{8,64}$'),
  category text NOT NULL CHECK (category IN ('Plumbing','Electrical','Wi-Fi / Network','Furniture / Door','Cleanliness','Other')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 100),
  description text NOT NULL CHECK (char_length(description) BETWEEN 5 AND 500),
  status text NOT NULL DEFAULT 'Submitted' CHECK (status IN ('Submitted','Acknowledged','Work in progress','Resolved','Reopen requested')),
  student_update text CHECK (student_update IS NULL OR char_length(student_update) <= 500),
  private_security_note text CHECK (private_security_note IS NULL OR char_length(private_security_note) <= 1000),
  reopen_reason text CHECK (reopen_reason IS NULL OR char_length(reopen_reason) BETWEEN 1 AND 500),
  reopen_count integer NOT NULL DEFAULT 0 CHECK (reopen_count BETWEEN 0 AND 3),
  last_updated_by uuid REFERENCES accounts(id),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  resolved_at timestamptz,
  UNIQUE (student_id, client_id)
);
-- Backstop for the duplicate rule: one unresolved complaint per student, category and (case-insensitive) title.
CREATE UNIQUE INDEX complaints_one_open_per_issue ON complaints (student_id, category, lower(title)) WHERE status <> 'Resolved';
CREATE INDEX complaints_student_time ON complaints (student_id, created_at DESC);
CREATE INDEX complaints_hostel_status ON complaints (hostel_id, status, updated_at DESC);
