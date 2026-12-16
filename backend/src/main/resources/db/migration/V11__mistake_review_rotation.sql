-- A skip advances the review queue without pretending the learner gave another wrong answer.
ALTER TABLE learning_mistakes
    ADD COLUMN last_reviewed_at DATETIME(6) NULL,
    ADD INDEX idx_mistake_rotation (student_id, cleared_at, last_reviewed_at, sure_wrong DESC, last_wrong_at, id);
