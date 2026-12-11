-- Mess announcement corrections keep the original row untouched (history) and add a new row that points at it.
ALTER TABLE mess_announcements
  ADD COLUMN kind text NOT NULL DEFAULT 'announce' CHECK (kind IN ('announce','correct','withdraw')),
  ADD COLUMN corrects_id uuid REFERENCES mess_announcements(id);
ALTER TABLE mess_announcements
  ADD CONSTRAINT mess_correction_reference CHECK ((kind='announce') = (corrects_id IS NULL));
-- Each announcement or correction can be superseded at most once, even under concurrent requests.
CREATE UNIQUE INDEX mess_one_correction ON mess_announcements(corrects_id) WHERE corrects_id IS NOT NULL;
