-- A forgotten goal must remain identifiable even after a rename hides its title.
-- Existing notes are matched and upgraded under the learner's lock on the next memory write.
ALTER TABLE xiaomei_memory_notes ADD COLUMN goal_fingerprint varchar(64) NULL;
