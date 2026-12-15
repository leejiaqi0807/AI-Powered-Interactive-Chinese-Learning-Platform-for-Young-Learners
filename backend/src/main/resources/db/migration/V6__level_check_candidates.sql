-- The first question in each published level, difficulty and skill wins the selection tie.
ALTER TABLE level_check_questions
    DROP INDEX idx_level_check_questions_pick,
    ADD INDEX idx_level_check_questions_pick (publish_status, mandarin_level, difficulty, skill, id);
