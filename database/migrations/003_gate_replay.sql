ALTER TABLE gate_events ADD COLUMN identification_id text;
CREATE UNIQUE INDEX one_action_per_identification ON gate_events(kiosk_id,identification_id) WHERE identification_id IS NOT NULL;
