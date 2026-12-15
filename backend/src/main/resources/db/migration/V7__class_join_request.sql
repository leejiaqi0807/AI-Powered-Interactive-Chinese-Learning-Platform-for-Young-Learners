-- Correlate a join with its readback. Existing enrolments and clients without a request ID remain valid.
ALTER TABLE class_enrolments ADD COLUMN join_request_id BINARY(16) NULL;
