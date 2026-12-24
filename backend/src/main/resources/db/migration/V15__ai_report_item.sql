-- Names the answer, check, plan or text a report is about: it stays marked as reported, and a second report of it finds
-- the first. This is no foreign key: a report keeps its own copy of the text and outlives an item the learner deletes.
-- Earlier reports name nothing.
ALTER TABLE ai_response_reports
    ADD COLUMN item_ref VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD INDEX idx_ai_response_reports_item (student_user_id, feature_key, item_ref, id);
